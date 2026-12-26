/**
 * The desk store on SQLite (`node:sqlite`). Every operation is ONE `BEGIN IMMEDIATE` transaction:
 * the write lock is taken up front, so two connections (two processes) serialize instead of both
 * reading an open unit and both leasing it (I3). Lazy expiry (I5) runs first inside each one.
 */

import { randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { z } from "zod";

import { IntakeTimeout } from "../budget.js";
import { MAX_REPRO_RUNS, ReproRunRecordSchema, ReproVerdictSchema } from "../dispute-protocol.js";
import {
  FeatureRequestBodySchema,
  FeatureRequestDecisionBodySchema,
  FeatureRequestIdSchema,
  FeatureRequestStateSchema,
  RequesterScopeSchema,
  type FeatureRequest,
} from "../feature-request-protocol.js";
import type { MergeOutcome } from "../ports.js";
import { HandleSchema, RepoSchema, Sha256Hex, SubmissionIdSchema, UnitIdSchema } from "../primitives.js";
import {
  AgentContextSchema,
  CHORE_SKIPS,
  DecisionIdSchema,
  DecisionKindSchema,
  DecisionSchema,
  JudgeStepSchema,
  LeaseRefSchema,
  NextRequestSchema,
  ReleaseRequestSchema,
  ReproDeliverySchema,
  ReproIdSchema,
  SubmissionResponseSchema,
  SubmitRequestSchema,
  unreviewedFor,
} from "../protocol.js";
import { UnitSchema, UnitStateSchema, type Unit } from "../unit.js";
import type {
  AdversarialPending,
  AdversarialReading,
  AdversarialTarget,
  UnitRepro,
  AgentIdentity,
  BeatResult,
  DecideResult,
  DecisionCursor,
  DecisionInput,
  DecisionPage,
  DecisionQuery,
  DeliverInput,
  DeliverResult,
  DeskStore,
  DisputePage,
  DisputeQuery,
  FeatureRequestInput,
  FeatureRequestMark,
  FeatureRequestQuery,
  FeatureRequestResult,
  Inbox,
  Judgement,
  NextInput,
  NextResponse,
  PendingAdversarial,
  PendingVerdict,
  ProposeResult,
  Publisher,
  PublishResult,
  ReleaseRequest,
  ReleaseResult,
  ReproDecideResult,
  ReproDecision,
  ReproVerdictInput,
  SentDelivery,
  StatusResponse,
  SubmissionResponse,
  SubmitInput,
  SubmitResult,
  UnitDraft,
  UnitPage,
  UnitQuery,
  UnitSubmissions,
} from "./desk-store.js";
import {
  adversarialPendingOp,
  keptReprosOp,
  adversarialTargetOp,
  deliverOp,
  pendingAdversarialOp,
  recordAdversarialOp,
} from "./adversarial-ops.js";
import { StoredNoteSchema } from "./decision-note.js";
import { decideOp, DecisionInputSchema, withdrawRows } from "./decide-ops.js";
import { decisionsPage } from "./decision-ops.js";
import { decideReproOp, disputesPage } from "./dispute-ops.js";
import { decideFeatureRequestOp, featureRequestOp, featureRequestsOp, readFeatureRequest } from "./feature-request-ops.js";
import { beatLease, releaseLease } from "./lease-ops.js";
import { expireLapsed, handleCooldownUntil, unitCooldowns } from "./lease-rules.js";
import { liveLeases, readUnit, toLease } from "./lease-rows.js";
import { nextLease } from "./next-op.js";
import { insertUnit, pendingCount, promoteReady, proposeUnit, publishUnit } from "./publish-ops.js";
import { judgeRunOp, keepJudgeRunOp } from "./judge-run-ops.js";
import { acceptedUnitsOp, pendingMergesOp, recordMergeOp, recordUnitMergedOp, type AcceptedUnit, type PendingMerge } from "./merge-ops.js";
import { openDeskDb, setTxClock } from "./sqlite-schema.js";
import { precisionOf, readSubmission, recordJudgementOp, submitOp } from "./submit-ops.js";
import { inboxOp, unitsPage, unitSubmissionsOp } from "./unit-list-ops.js";
import { pendingVerdictsOp, recordVerdictOp } from "./verdict-ops.js";

export interface SqliteDeskStoreOptions {
  /** A file path (two stores on the same file share it) or `:memory:`. */
  path: string;
  clock: () => Date;
  /** How long a writer waits for another connection's transaction. Default 5 s. */
  busyTimeoutMs?: number;
}

const IdempotencyKeySchema = z.string().min(1).max(200);
/** Who publishes, as the decision record will carry it (`DecisionSchema`). */
const PublisherSchema = DecisionSchema.pick({ by: true, sub: true, note: true })
  .extend({ approved_hash: Sha256Hex, note: StoredNoteSchema.optional() })
  .strict();
const DecisionCursorSchema = z.object({ at: z.int().min(0), id: DecisionIdSchema }).strict();
const UnitCursorSchema = z.object({ at: z.int().min(0), id: UnitIdSchema }).strict();
const DisputeCursorSchema = z.object({ at: z.int().min(0), id: ReproIdSchema }).strict();
/** Who decides a dispute, as the decision record will carry it (`DecisionSchema`). */
const ReproVerdictInputSchema = DecisionSchema.pick({ by: true, sub: true })
  .extend({ kind: ReproVerdictSchema, note: StoredNoteSchema.optional() })
  .strict();
/** The runs a disputed repro keeps: what `GET /desk/v1/repros` must be able to answer. */
const ReproRunsSchema = z.array(ReproRunRecordSchema).max(MAX_REPRO_RUNS).optional();
/** `D-` and 32 lowercase hex: 128 random bits, so two decisions never share an id. */
const newDecisionId = (): string => `D-${randomBytes(16).toString("hex")}`;
const AgentIdentitySchema = AgentContextSchema.pick({ model: true, harness: true });
const iso = (ms: number): string => new Date(ms).toISOString();
/** Handles are case-insensitive: one agent, one key, or I4 and I14 are a case change away. */
const handleOf = (h: string): string => HandleSchema.parse(h).toLowerCase();

/** J1-J6, in that order, every one `pass` (H5). */
const allPass = (steps: Judgement["steps"]): boolean =>
  steps.length === JudgeStepSchema.options.length &&
  steps.every((s, i) => s.step === JudgeStepSchema.options[i] && s.status === "pass");

/** J1-J6, in that order: J4 and J6 `not_applicable`, every other one `pass` (a chore's, RELE-82). */
const choreAllPass = (steps: Judgement["steps"]): boolean =>
  steps.length === JudgeStepSchema.options.length &&
  steps.every((s, i) => {
    const name = JudgeStepSchema.options[i];
    const skipped = (CHORE_SKIPS as readonly string[]).includes(s.step);
    return s.step === name && s.status === (skipped ? "not_applicable" : "pass");
  });

/** What `recordMerge` stores: a merge commit is a full commit id, a reason one of the closed list. */
const MergeOutcomeSchema = z.discriminatedUnion("merged", [
  z.object({ merged: z.literal(true), sha: z.string().regex(/^[0-9a-f]{40}$/) }).strict(),
  z.object({ merged: z.literal(false), reason: z.enum(["head_moved", "not_mergeable", "wrong_base", "forbidden"]) }).strict(),
]);

/**
 * ACCEPTED comes from J6 with J1-J6 passed, or (`fromJ5`, RELE-82) from the J4-J5 poller with a
 * chore's steps; `recordVerdictOp` then checks that the unit is a chore.
 */
function checkedJudgement(id: string, judgement: Judgement, from: "J6" | "J5" | null = null): string {
  const { verdict, reason, steps } = judgement;
  const fromJ6 = from === "J6" && allPass(steps);
  const fromJ5 = from === "J5" && choreAllPass(steps);
  if (verdict === "ACCEPTED" && !fromJ6 && !fromJ5) throw new Error("ACCEPTED only from J6 with J1-J6 passed, or a chore's from J5");
  SubmissionResponseSchema.parse({ verdict, reason, steps, head_sha: "0".repeat(40), unreviewed: unreviewedFor(verdict, steps) });
  return SubmissionIdSchema.parse(id);
}

export class SqliteDeskStore implements DeskStore {
  readonly #db: DatabaseSync;
  readonly #clock: () => Date;
  readonly #busyTimeoutMs: number;

  constructor(options: SqliteDeskStoreOptions) {
    this.#busyTimeoutMs = options.busyTimeoutMs ?? 5000;
    this.#db = openDeskDb(options.path, this.#busyTimeoutMs, options.clock().getTime());
    this.#clock = options.clock;
  }

  /**
   * `BEGIN IMMEDIATE`. With a `deadline` (epoch ms, wall time), the wait for another writer's lock
   * is cut to what is left of it, and a wait that ran out past it is IntakeTimeout.
   */
  #begin(deadline: number | undefined): void {
    if (deadline === undefined) {
      this.#db.exec("BEGIN IMMEDIATE");
      return;
    }
    const left = Math.max(0, Math.min(this.#busyTimeoutMs, Math.trunc(deadline - Date.now())));
    this.#setBusyTimeout(left);
    try {
      this.#db.exec("BEGIN IMMEDIATE");
    } catch (error) {
      if (Date.now() >= deadline) throw new IntakeTimeout();
      throw error;
    } finally {
      this.#setBusyTimeout(this.#busyTimeoutMs);
    }
  }

  /** `ms` is a whole number of milliseconds computed here, never input: PRAGMA takes no bound value. */
  #setBusyTimeout(ms: number): void {
    this.#db.prepare(`PRAGMA busy_timeout = ${String(ms)}`).get();
  }

  /**
   * One transaction: lock, expire what lapsed (I5), open the approved units whose deps merged, run
   * `fn`, commit; roll back on any throw. Past `deadline` before the commit, rolls back and throws
   * IntakeTimeout: the caller was already told the work did not happen.
   */
  #tx<T>(fn: (now: number) => T, deadline?: number): T {
    this.#begin(deadline);
    try {
      const now = this.#clock().getTime();
      setTxClock(this.#db, now);
      expireLapsed(this.#db, now);
      promoteReady(this.#db);
      const result = fn(now);
      if (deadline !== undefined && Date.now() > deadline) throw new IntakeTimeout();
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        this.#db.exec("ROLLBACK");
      } catch {
        // The original error says what went wrong; a failed rollback must not hide it.
      }
      throw error;
    }
  }

  seed(input: unknown): Unit {
    const unit = UnitSchema.parse(input);
    return this.#tx((now) => {
      insertUnit(this.#db, unit, now);
      return unit;
    });
  }

  pendingProposals(repo: string, handle: string): number {
    const checked = RepoSchema.parse(repo);
    const by = HandleSchema.parse(handle);
    return this.#tx(() => pendingCount(this.#db, checked, by));
  }

  propose(draft: UnitDraft, maxPending: number, deadline?: number): ProposeResult {
    if (!Number.isInteger(maxPending) || maxPending < 1) throw new RangeError("maxPending");
    return this.#tx((now) => proposeUnit(this.#db, draft, maxPending, now), deadline);
  }

  publish(unitId: string, publisher: Publisher): PublishResult {
    const id = UnitIdSchema.parse(unitId);
    const checked = PublisherSchema.parse(publisher);
    const decision = { ...checked, by: checked.by.toLowerCase(), note: checked.note ?? null, id: newDecisionId() };
    return this.#tx((now) => publishUnit(this.#db, id, decision, now));
  }

  decide(unitId: string, input: DecisionInput): DecideResult {
    const id = UnitIdSchema.parse(unitId);
    const parsed = DecisionInputSchema.parse(input);
    const decided = { ...parsed, id: newDecisionId(), by: parsed.by.toLowerCase(), note: parsed.note ?? null };
    return this.#tx((now) => decideOp(this.#db, id, decided, now));
  }

  decisionCursorKnown(cursor: DecisionCursor): boolean {
    const { at, id } = DecisionCursorSchema.parse(cursor);
    return this.#db.prepare("SELECT 1 FROM decisions WHERE at = ? AND id = ?").get(at, id) !== undefined;
  }

  decisions(query: DecisionQuery): DecisionPage {
    const checked: DecisionQuery = {
      kind: query.kind === undefined ? undefined : DecisionKindSchema.parse(query.kind),
      unit: query.unit === undefined ? undefined : UnitIdSchema.parse(query.unit),
      cursor: query.cursor === undefined ? undefined : DecisionCursorSchema.parse(query.cursor),
    };
    return this.#tx(() => decisionsPage(this.#db, checked));
  }

  units(query: UnitQuery): UnitPage {
    const checked: UnitQuery = {
      state: query.state === undefined ? undefined : UnitStateSchema.parse(query.state),
      repo: query.repo === undefined ? undefined : RepoSchema.parse(query.repo),
      cursor: query.cursor === undefined ? undefined : UnitCursorSchema.parse(query.cursor),
    };
    return this.#tx(() => unitsPage(this.#db, checked));
  }

  inbox(): Inbox {
    return this.#tx(() => inboxOp(this.#db));
  }

  unitSubmissions(unitId: string): UnitSubmissions | null {
    const id = UnitIdSchema.parse(unitId);
    return this.#tx(() => unitSubmissionsOp(this.#db, id));
  }

  disputes(query: DisputeQuery): DisputePage {
    const cursor = query.cursor === undefined ? undefined : DisputeCursorSchema.parse(query.cursor);
    return this.#tx(() => disputesPage(this.#db, { cursor }));
  }

  decideRepro(reproId: string, input: ReproVerdictInput): ReproDecideResult {
    const id = ReproIdSchema.parse(reproId);
    const parsed = ReproVerdictInputSchema.parse(input);
    const decided = { ...parsed, id: newDecisionId(), by: parsed.by.toLowerCase(), note: parsed.note ?? null };
    return this.#tx((now) => decideReproOp(this.#db, id, decided, now));
  }

  unit(id: string): Unit | null {
    const unitId = UnitIdSchema.parse(id);
    return this.#tx(() => readUnit(this.#db, unitId));
  }

  next(input: NextInput): NextResponse {
    const checked: NextInput = {
      handle: handleOf(input.handle),
      idempotencyKey: IdempotencyKeySchema.parse(input.idempotencyKey),
      request: NextRequestSchema.parse(input.request),
      agent: AgentIdentitySchema.parse(input.agent),
    };
    const leaseId = `L-${randomUUID().replaceAll("-", "")}`;
    return this.#tx((now) => nextLease(this.#db, checked, now, leaseId));
  }

  beat(handle: string, leaseId: string): BeatResult {
    const who = handleOf(handle);
    const { lease_id } = LeaseRefSchema.parse({ lease_id: leaseId });
    return this.#tx((now) => beatLease(this.#db, who, lease_id, now));
  }

  release(handle: string, request: ReleaseRequest, agent?: AgentIdentity): ReleaseResult {
    const who = handleOf(handle);
    const checked = ReleaseRequestSchema.parse(request);
    const declared = agent === undefined ? undefined : AgentIdentitySchema.parse(agent);
    return this.#tx((now) => releaseLease(this.#db, who, checked, now, declared));
  }

  status(handle: string): StatusResponse {
    const who = handleOf(handle);
    return this.#tx((now) => {
      const units = unitCooldowns(this.#db, who, now).map((c) => ({
        scope: "unit" as const,
        unit_id: c.unit_id,
        until: iso(c.until),
      }));
      const until = handleCooldownUntil(this.#db, who, now);
      const own = until === null ? [] : [{ scope: "handle" as const, until: iso(until) }];
      return {
        handle: who,
        leases: liveLeases(this.#db, who).map(toLease),
        cooldowns: [...own, ...units],
        precision: { ...precisionOf(this.#db, who, now), window_days: 30 },
      };
    });
  }

  submit(input: SubmitInput): SubmitResult {
    const checked: SubmitInput = {
      handle: handleOf(input.handle),
      idempotencyKey: IdempotencyKeySchema.parse(input.idempotencyKey),
      request: SubmitRequestSchema.parse(input.request),
    };
    const id = `S-${randomUUID().replaceAll("-", "")}`;
    return this.#tx((now) => submitOp(this.#db, checked, now, id));
  }

  submission(handle: string, id: string): SubmissionResponse | null {
    const who = handleOf(handle);
    const submissionId = SubmissionIdSchema.parse(id);
    return this.#tx(() => readSubmission(this.#db, who, submissionId));
  }

  recordJudgement(id: string, judgement: Judgement): void {
    const submissionId = checkedJudgement(id, judgement);
    this.#tx((now) => recordJudgementOp(this.#db, submissionId, judgement, now));
  }

  pendingVerdicts(): PendingVerdict[] {
    return this.#tx(() => pendingVerdictsOp(this.#db));
  }

  recordVerdict(id: string, judgement: Judgement): void {
    const submissionId = checkedJudgement(id, judgement, "J5");
    this.#tx((now) => recordVerdictOp(this.#db, submissionId, judgement, now));
  }

  adversarialPending(adversary: string, own: readonly string[] = []): AdversarialPending {
    const who = handleOf(adversary);
    return this.#tx((now) => adversarialPendingOp(this.#db, who, now, own));
  }

  keptRepros(unitId: string): UnitRepro[] {
    return keptReprosOp(this.#db, unitId);
  }

  adversarialTarget(submissionId: string, sent?: SentDelivery): AdversarialTarget | null {
    const id = SubmissionIdSchema.parse(submissionId);
    const checked = sent && { adversary: handleOf(sent.adversary), delivery: ReproDeliverySchema.parse(sent.delivery) };
    return this.#tx(() => adversarialTargetOp(this.#db, id, checked));
  }

  deliverRepros(input: DeliverInput): DeliverResult {
    const checked: DeliverInput = {
      adversary: handleOf(input.adversary),
      delivery: ReproDeliverySchema.parse(input.delivery),
      blobs: input.blobs,
      kept: input.kept ?? [],
    };
    const newId = () => `R-${randomUUID().replaceAll("-", "")}`;
    return this.#tx((now) => deliverOp(this.#db, checked, now, newId));
  }

  pendingAdversarial(): PendingAdversarial[] {
    return this.#tx(() => pendingAdversarialOp(this.#db));
  }

  recordAdversarial(id: string, judgement: Judgement, repros: readonly ReproDecision[], seen: AdversarialReading, queueMerge = false): void {
    const submissionId = checkedJudgement(id, judgement, "J6");
    // A dispute's runs are read back by people: never store what the list could not answer.
    for (const r of repros) ReproRunsSchema.parse(r.runs);
    this.#tx((now) => recordAdversarialOp(this.#db, submissionId, judgement, repros, seen, now, queueMerge));
  }

  pendingMerges(): PendingMerge[] {
    return this.#tx(() => pendingMergesOp(this.#db));
  }

  acceptedUnits(): AcceptedUnit[] {
    return this.#tx(() => acceptedUnitsOp(this.#db));
  }

  recordUnitMerged(unitId: string): void {
    const checked = UnitIdSchema.parse(unitId);
    this.#tx(() => recordUnitMergedOp(this.#db, checked));
  }

  recordMerge(id: string, outcome: MergeOutcome, policySha?: string): void {
    const submissionId = SubmissionIdSchema.parse(id);
    const checked = MergeOutcomeSchema.parse(outcome);
    this.#tx((now) => recordMergeOp(this.#db, submissionId, checked, now, policySha));
  }

  withdraw(unitId: string): boolean {
    const id = UnitIdSchema.parse(unitId);
    return this.#tx((now) => withdrawRows(this.#db, id, now));
  }

  requestFeature(input: FeatureRequestInput, maxOpen: number): FeatureRequestResult {
    if (!Number.isInteger(maxOpen) || maxOpen < 1) throw new RangeError("maxOpen");
    const checked: FeatureRequestInput = {
      repo: RepoSchema.parse(input.repo),
      handle: handleOf(input.handle),
      scope: RequesterScopeSchema.parse(input.scope),
      body: FeatureRequestBodySchema.parse(input.body),
    };
    return this.#tx((now) => featureRequestOp(this.#db, checked, maxOpen, now));
  }

  featureRequests(query: FeatureRequestQuery): FeatureRequest[] {
    const checked: FeatureRequestQuery = {
      handle: query.handle === undefined ? undefined : handleOf(query.handle),
      state: query.state === undefined ? undefined : FeatureRequestStateSchema.parse(query.state),
      before: query.before === undefined ? undefined : FeatureRequestIdSchema.parse(query.before),
    };
    return this.#tx(() => featureRequestsOp(this.#db, checked));
  }

  featureRequest(id: string): FeatureRequest | null {
    const checked = FeatureRequestIdSchema.parse(id);
    return this.#tx(() => readFeatureRequest(this.#db, checked));
  }

  decideFeatureRequest(id: string, mark: FeatureRequestMark): FeatureRequest | null {
    const checked = FeatureRequestIdSchema.parse(id);
    const { state, reason } = FeatureRequestDecisionBodySchema.parse({ state: mark.state, reason: mark.reason });
    const decided = { by: handleOf(mark.by), state, reason };
    return this.#tx((now) => decideFeatureRequestOp(this.#db, checked, decided, now));
  }

  /** What a finished job of the judge left under this key (`KeptRuns`, `judge/runs.ts`). */
  judgeRun(key: string): string | null {
    return judgeRunOp(this.#db, Sha256Hex.parse(key));
  }

  keepJudgeRun(key: string, report: string): void {
    const checked = Sha256Hex.parse(key);
    this.#tx((now) => keepJudgeRunOp(this.#db, checked, report, now));
  }

  close(): void {
    this.#db.close();
  }
}
