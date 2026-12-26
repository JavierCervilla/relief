/**
 * The desk store: units and their leases, with the lease invariants of design doc RELE-4 §1–§3
 * (I3, I4, I5, I12, I14). Synchronous on purpose: every operation is one transaction with no
 * `await` inside, and the HTTP layer (RELE-9) wraps it.
 */

import type { z } from "zod";

import type {
  AdversarialPendingSchema,
  BeatResponseSchema,
  DecisionKindSchema,
  DecisionPageSchema,
  GoneResponseSchema,
  LeaseSchema,
  NextRequestSchema,
  NextResponseSchema,
  ReleaseRequestSchema,
  ReproClassSchema,
  RejectReasonSchema,
  ReproDeliverySchema,
  StatusResponseSchema,
  SubmissionResponseSchema,
  SubmitRequestSchema,
  WithdrawReasonSchema,
} from "../protocol.js";
import type { DisputePageSchema, ReproRunRecordSchema, ReproVerdictSchema } from "../dispute-protocol.js";
import type { FeatureRequest, FeatureRequestBody, FeatureRequestState, RequesterScope } from "../feature-request-protocol.js";
import type { MergeOutcome } from "../ports.js";
import type { InboxSchema, UnitPageSchema, UnitSubmissionsSchema } from "../readings.js";
import type { Unit } from "../unit.js";
import type { AcceptedUnit, PendingMerge } from "./merge-ops.js";

export type Lease = z.infer<typeof LeaseSchema>;
export type NextRequest = z.infer<typeof NextRequestSchema>;
export type NextResponse = z.infer<typeof NextResponseSchema>;
export type BeatResponse = z.infer<typeof BeatResponseSchema>;
export type GoneResponse = z.infer<typeof GoneResponseSchema>;
export type ReleaseRequest = z.infer<typeof ReleaseRequestSchema>;
export type StatusResponse = z.infer<typeof StatusResponseSchema>;
export type SubmitRequest = z.infer<typeof SubmitRequestSchema>;
export type SubmissionResponse = z.infer<typeof SubmissionResponseSchema>;
export type ReproDelivery = z.infer<typeof ReproDeliverySchema>;
export type AdversarialPending = z.infer<typeof AdversarialPendingSchema>;

/** The lease is unknown, or belongs to another handle: the caller learns nothing about it. */
export interface NotFound {
  error: "not_found";
}
/** `release` with `submitted`: ending a lease by submission is the judge's path (RELE-11). */
export interface NotSupported {
  error: "not_supported";
}

export type BeatResult = BeatResponse | GoneResponse | NotFound;

/** What intake hands the store: the store sets id, branch, state, approval, attempts and credit. */
export type UnitDraft = Omit<
  Unit,
  "id" | "unit_branch" | "state" | "approval" | "failed_attempts" | "credit_weight"
>;
export type ProposeResult =
  | { unit: Unit; approvedHash: string }
  | { error: "queue_full" }
  | { error: "invalid_unit"; detail: string };
/**
 * Who publishes a unit (RELE-17): the person's handle and `sub` from their session, the unit hash
 * they saw, and an optional note. The store writes the decision; nothing outside it names one.
 */
export interface Publisher {
  by: string;
  sub: string;
  approved_hash: string;
  note?: string | null;
}
/**
 * `hash_mismatch`: the person saw another version of the unit (I2). On any error nothing is
 * published and no decision is written.
 */
export type PublishResult =
  | { published: true; state: "open" | "approved" }
  | NotFound
  | { error: "not_proposed" | "hash_mismatch" };

/**
 * A person's decision on a unit (RELE-40), with who decides (handle and `sub` of their session).
 * `publish` and `reject` carry the hash the person saw; `reject` and `withdraw` a closed reason code.
 */
export type DecisionInput =
  | ({ kind: "publish" } & Publisher)
  | ({ kind: "reject"; reason: z.infer<typeof RejectReasonSchema> } & Publisher)
  | { kind: "withdraw"; by: string; sub: string; reason: z.infer<typeof WithdrawReasonSchema>; note?: string | null };
/**
 * What a decision did. On any error nothing changed and no decision was written: `stale_hash` carries
 * the unit's current hash; `already_decided` the latest decision of a unit a person already took out
 * of the state this decision needs; `wrong_state` the unit's state otherwise.
 */
export type DecideResult =
  | { decided: true; decision_id: string; state: Unit["state"] }
  | NotFound
  | { error: "stale_hash"; approval_hash: string }
  | { error: "already_decided"; decision_id: string }
  | { error: "wrong_state"; state: Unit["state"] };

export type DecisionKind = z.infer<typeof DecisionKindSchema>;
export type DecisionPage = z.infer<typeof DecisionPageSchema>;
/** Where a page starts: strictly after this decision in the record's order (newest first). */
export interface DecisionCursor {
  /** Epoch ms. */
  at: number;
  id: string;
}
export interface DecisionQuery {
  kind?: DecisionKind | undefined;
  unit?: string | undefined;
  cursor?: DecisionCursor | undefined;
}
export type UnitPage = z.infer<typeof UnitPageSchema>;
export type Inbox = z.infer<typeof InboxSchema>;
export type UnitSubmissions = z.infer<typeof UnitSubmissionsSchema>;
/** `GET /desk/v1/units` (RELE-39): the cursor's `at` is the last unit's `state_since`. */
export interface UnitQuery {
  state?: Unit["state"] | undefined;
  repo?: string | undefined;
  cursor?: DecisionCursor | undefined;
}
/** `judging`: an I12 release while a submission of the unit waits for its verdict (H9). */
export type ReleaseResult = { released: true } | GoneResponse | NotFound | NotSupported | { error: "judging" };

/**
 * The model and harness an agent declares (headers of its request, design §6): counted, never
 * verified. They go into the unit's `failed_attempts` when the attempt ends without a submission.
 */
export interface AgentIdentity {
  model: string;
  harness: string;
}

export interface NextInput {
  /** The agent's Relevo name, from its token (not a GitHub account, RELE-54). */
  handle: string;
  idempotencyKey: string;
  request: NextRequest;
  /** Kept on the lease: a lapse is recorded with it. */
  agent: AgentIdentity;
}

/** Design §3: beat every 5 min, a lease with no beat for 15 min lapses. */
export const BEAT_EVERY_S = 300 as const;
export const TTL_S = 900 as const;
export const TTL_MS = TTL_S * 1000;
/** I4: live leases per handle. */
export const MAX_LIVE_LEASES = 2;
/** I14: consecutive expiries of one handle that put it in cooldown. */
export const EXPIRY_STREAK = 3;
/** Per-unit cooldown (out_of_time, other, expiry) and the I14 handle cooldown. */
export const COOLDOWN_MS = 60 * 60_000;
export const HOUR_MS = 3_600_000;

export interface SubmitInput {
  /** The agent's Relevo name, from its token (not a GitHub account, RELE-54). */
  handle: string;
  idempotencyKey: string;
  request: SubmitRequest;
}

/** A stored submission, with what the judge's J1 needs from the store. */
export interface SubmissionCase {
  id: string;
  /** The sender, lower case. */
  handle: string;
  lease_id: string;
  pr_url: string;
  head_sha: string;
  /** The lease's unit when the lease is the sender's and live; null otherwise (J1: lease_invalid). */
  unit: Unit | null;
  /** The lease is bound to another pull request, or this pull request to another lease. */
  prConflict: boolean;
}

/**
 * A new submission, or the one this Idempotency-Key already made (`judged` says whether J1-J3 are
 * recorded on it). `too_many`: the sender's 3 submissions on this lease are spent. `head_taken`: the
 * sender already submitted this head on this lease (`submissionId` is that one). `key_reused`: the
 * key made a submission with another body. `lease_gone`: the lease is the sender's and no longer
 * live (nothing stored; the wire answers it as a beat would, `410`). `too_many_strays`: the sender
 * spent `MAX_STRAY_SUBMISSIONS` on leases that are not theirs.
 */
export type SubmitResult =
  | { submission: SubmissionCase; judged: boolean }
  | { error: "lease_gone"; reason: GoneResponse["reason"] }
  | { error: "too_many" }
  | { error: "too_many_strays" }
  | { error: "key_reused" }
  | { error: "head_taken"; submissionId: string };

/**
 * What the judge decided: ACCEPTED, REJECTED or FAULT with its reason, or still judging (null, null).
 * ACCEPTED is only built by `accepted` (judge.ts), with J1-J6 all `pass`, and only `recordAdversarial`
 * stores it: `recordJudgement` and `recordVerdict` throw on it (RELE-13).
 */
export interface Judgement {
  verdict: "ACCEPTED" | "REJECTED" | "FAULT" | null;
  reason: SubmissionResponse["reason"];
  steps: SubmissionResponse["steps"];
}

/** Submissions per lease and sender (design §2). A FAULT does not count: it was not the agent's. */
export const MAX_SUBMISSIONS = 3;

/** Submissions per sender in 24 h on leases that are not theirs: made-up ids have no lease to count on (L2). */
export const MAX_STRAY_SUBMISSIONS = 10;

/** A submission whose J1-J3 passed and whose J4-J5 have not decided yet: the poller's work. */
export interface PendingVerdict {
  id: string;
  handle: string;
  pr_url: string;
  head_sha: string;
  /** The unit of the submission's lease, whatever became of the lease since. */
  unit: Unit;
  /** When J1-J3 were recorded (epoch ms, the store's clock): the judge's deadline counts from here. */
  judgedAt: number;
}

/** Design §4, J6: how long the adversarial pass has to deliver, from J4-J5 green (30 min + margin). */
export const ADVERSARY_DELIVERY_MS = 45 * 60_000;
/**
 * The head branch of a lease's pull request (RELE-54): J1 attributes a pull request to the lease its
 * branch names, so every agent can open pull requests from one shared GitHub account.
 */
export const leaseBranch = (leaseId: string): string => `relevo/leases/${leaseId}`;
/** The branch the adversary pushes a submission's repros to. */
export const reproBranch = (submissionId: string): string => `relevo/repros/${submissionId}`;

export type ReproStatus = "pending" | "dropped" | "kept" | "disputed" | "dismissed";

/** A repro of a delivery, as J6 reads it. */
export interface StoredRepro {
  id: string;
  path: string;
  test_id: string;
  class: z.infer<typeof ReproClassSchema>;
  status: ReproStatus;
}

/** A repro of the unit's ratchet: it broke an earlier submission and runs on every later one. */
export interface KeptRepro {
  id: string;
  path: string;
  test_id: string;
  blob_id: string;
  /** The submission whose delivery brought it (its branch is `relevo/repros/<submission_id>`). */
  submission_id: string;
}

/** A kept repro as the unit's next agent reads it: with what the adversary says it breaks. */
export type UnitRepro = Pick<KeptRepro, "path" | "test_id" | "blob_id" | "submission_id"> & { class: string; claim: string };

/** A submission waiting for J6 (J5 passed, no verdict): the second round of the poller. */
export interface PendingAdversarial {
  id: string;
  handle: string;
  pr_url: string;
  head_sha: string;
  unit: Unit;
  /** When J4-J5 were recorded green (epoch ms): J6's deadlines count from here. */
  j6Since: number;
  /** null until the adversary delivers. */
  delivery: { adversary: string; repro_commit: string | null; repros: StoredRepro[] } | null;
  /** The unit's ratchet; once delivered, the one the delivery was checked against (RELE-30). */
  kept: KeptRepro[];
}

/**
 * What a J6 pass read before it judged (RELE-30): J6's clock and the status of each repro of the
 * delivery. The forge, CI and git are awaited between that read and the record, and a person may
 * decide a dispute in between; the store writes the judgement only while both still hold.
 */
export interface AdversarialReading {
  j6Since: number;
  repros: ReadonlyArray<{ id: string; status: ReproStatus }>;
}

export const readingOf = (p: PendingAdversarial): AdversarialReading => ({
  j6Since: p.j6Since,
  repros: (p.delivery?.repros ?? []).map(({ id, status }) => ({ id, status })),
});

/** What the delivery handler checks a delivery against. */
export interface AdversarialTarget {
  id: string;
  /** The sender, lower case. */
  handle: string;
  head_sha: string;
  /** The unit's ratchet while the submission waits for J6 (J5 passed, no verdict); empty otherwise. */
  kept: KeptRepro[];
  /** Present when the delivery asked about is the one the submission already has, also after its verdict. */
  repeated?: true;
}

export interface DeliverInput {
  /** The adversary's Relevo name, lower case, from its token. */
  adversary: string;
  delivery: ReproDelivery;
  /** The blob id of each new repro's path in `repro_commit`. */
  blobs: Readonly<Record<string, string>>;
  /** The ratchet the handler checked `repro_commit` against; none when absent. */
  kept?: ReadonlyArray<{ path: string; blob_id: string }>;
}

/** A delivery and the adversary that sends it, before git is asked anything. */
export type SentDelivery = Pick<DeliverInput, "adversary" | "delivery">;

/**
 * `recorded` the first time, `repeated` for the same delivery again (same adversary, commit and
 * repros). Nothing is stored otherwise: `different` (another delivery already won), `late` (past
 * `deliver_by`), `not_waiting` (the submission does not wait for J6), `ratchet_changed` (the unit's
 * ratchet is not the one the delivery was checked against). Whether the adversary sent the
 * submission itself is the handler's check, before git is asked.
 */
export type DeliverResult = "recorded" | "repeated" | { error: "different" | "late" | "not_waiting" | "ratchet_changed" };

/** What J6 decided about one new repro of a delivery; a disputed one carries the runs J6 read (RELE-30). */
export interface ReproDecision {
  id: string;
  status: "kept" | "disputed" | "dropped";
  runs?: Array<z.infer<typeof ReproRunRecordSchema>>;
}

export type DisputePage = z.infer<typeof DisputePageSchema>;
/** `GET /desk/v1/repros?status=disputed` (RELE-30): the cursor's `at` is the last dispute's `disputed_at`. */
export interface DisputeQuery {
  cursor?: DecisionCursor | undefined;
}
/** A person's decision on a disputed repro (RELE-30), with who decides (their session's handle and `sub`). */
export interface ReproVerdictInput {
  kind: z.infer<typeof ReproVerdictSchema>;
  by: string;
  sub: string;
  note?: string | null;
}
/**
 * What a decision on a dispute did: `sustain` keeps the repro (the unit's ratchet), `dismiss` takes
 * it out. On any error nothing changed and no decision was written: `not_found` for an unknown repro
 * or one no person can decide (J6 never disputed it), `already_decided` with the decision that
 * already took it out of `disputed`.
 */
export type ReproDecideResult =
  | { decided: true; decision_id: string; status: "kept" | "dismissed" }
  | NotFound
  | { error: "already_decided"; decision_id: string };

/** A feature request as the store takes it (RELE-71): who asks comes from the token, never the body. */
export interface FeatureRequestInput {
  repo: string;
  handle: string;
  scope: RequesterScope;
  body: FeatureRequestBody;
}
/** `queue_full`: the handle has its limit of open requests; `invalid_unit`: `unit_id` names no unit. */
export type FeatureRequestResult = { request: FeatureRequest } | { error: "queue_full" } | { error: "invalid_unit" };
export interface FeatureRequestQuery {
  handle?: string | undefined;
  state?: FeatureRequestState | undefined;
  /** Only the requests older than this one, whatever its state is by now. */
  before?: string | undefined;
}
/** A person's mark on a feature request: never back to `open`. */
export interface FeatureRequestMark {
  by: string;
  state: "accepted" | "dismissed";
  reason: string;
}

export interface DeskStore {
  /**
   * Test path: stores a unit as validated by UnitSchema (an id already present throws). The real
   * entry is `propose` + `publish`.
   */
  seed(unit: unknown): Unit;
  unit(id: string): Unit | null;
  /** I11: units of `repo` in `proposed` that `handle` proposed (RELE-52). */
  pendingProposals(repo: string, handle: string): number;
  /**
   * A new `proposed` unit, unless its proposer already has `maxPending` of
   * them in the repo (I11). `deadline` (epoch ms, RELE-22): past it before
   * the commit nothing is stored and it throws IntakeTimeout.
   */
  propose(draft: UnitDraft, maxPending: number, deadline?: number): ProposeResult;
  /**
   * `proposed → approved/open`, only when the person saw the unit's current hash (I1, I2). Writes the
   * `publish` decision and the unit's approval, which points at it, in one transaction.
   */
  publish(unitId: string, publisher: Publisher): PublishResult;
  /**
   * A person's decision (RELE-40): `publish` as `publish` does, `reject` takes a `proposed` unit out
   * (`withdrawn`), `withdraw` takes out one in circulation and ends its live lease. The decision and
   * the change go in one transaction; a refusal writes nothing.
   */
  decide(unitId: string, input: DecisionInput): DecideResult;
  /** The decision record, newest first, 50 a page (RELE-17). */
  decisions(query: DecisionQuery): DecisionPage;
  /**
   * Whether a decision is at this cursor: only then could this desk have given it. Optional so a
   * store without it stays a store; the handler then refuses every cursor (fails closed).
   */
  decisionCursorKnown?(cursor: DecisionCursor): boolean;
  /** Unit summaries, newest `state_since` first, 50 a page (RELE-39). */
  units(query: UnitQuery): UnitPage;
  /** The four queues people work through, with their counts and five oldest each (RELE-39). */
  inbox(): Inbox;
  /** The unit's submissions, newest first; null if the unit is unknown (RELE-39). */
  unitSubmissions(unitId: string): UnitSubmissions | null;
  /** The disputed repros, longest disputed first, 50 a page (RELE-30). */
  disputes(query: DisputeQuery): DisputePage;
  /**
   * A person's decision on a disputed repro (RELE-30): the repro's new status and the decision go in
   * one transaction, and when the submission has no other dispute left J6's deadlines count again
   * from now. A refusal writes nothing.
   */
  decideRepro(reproId: string, input: ReproVerdictInput): ReproDecideResult;
  next(input: NextInput): NextResponse;
  beat(handle: string, leaseId: string): BeatResult;
  /**
   * Ends a live lease and appends the giveup to the unit's `failed_attempts` (the next agent reads
   * it). `agent` is the releasing request's context; without one, the lease's own is used.
   */
  release(handle: string, request: ReleaseRequest, agent?: AgentIdentity): ReleaseResult;
  status(handle: string): StatusResponse;
  /**
   * Stores a submission bound to its lease (3 per lease and sender, one per head_sha). When the lease
   * is the sender's and live, its unit goes to `submitted`.
   */
  submit(input: SubmitInput): SubmitResult;
  /** A submission as `GET /submissions/:id` answers it, only to its sender; null otherwise. */
  submission(handle: string, id: string): SubmissionResponse | null;
  /**
   * Records J1-J3 on a submission not judged yet (a second call changes nothing). A REJECTED gives
   * the unit back to its live lease, unless another submission of the lease is still judging.
   */
  recordJudgement(id: string, judgement: Judgement): void;
  /** Submissions with J1-J3 recorded, no verdict, and J4-J5 not green yet; oldest first. */
  pendingVerdicts(): PendingVerdict[];
  /**
   * Records what a pass of J4-J5 decided, only while the submission has no verdict (two passes that
   * race record once). REJECTED and FAULT release the unit (`submit-ops.ts`); J4-J5 green keeps it.
   */
  recordVerdict(id: string, judgement: Judgement): void;
  /**
   * Adversary scope: the submissions waiting for a delivery and inside `deliver_by`, oldest first, at
   * most 50, never the adversary's own nor those of the `own` handles (its account's, J6).
   */
  adversarialPending(adversary: string, own?: readonly string[]): AdversarialPending;
  /** The submission a delivery names, as the delivery handler checks it; null if unknown. */
  adversarialTarget(submissionId: string, sent?: SentDelivery): AdversarialTarget | null;
  /**
   * The unit's kept repros, oldest first, for its next agent (RELE-30). Optional so a store without
   * it stays a store; the handler then answers `503`, never an empty list.
   */
  keptRepros?(unitId: string): UnitRepro[];
  /** Records a delivery the handler checked against git, re-checking the submission's state. */
  deliverRepros(input: DeliverInput): DeliverResult;
  /** Submissions with J5 passed and no verdict: J6's work, oldest first. */
  pendingAdversarial(): PendingAdversarial[];
  /**
   * Records what a pass of J6 decided, only while the submission waits for J6 (two passes that race
   * record once). ACCEPTED, `adversarial_break` and a dispute (no verdict) need a delivery; ACCEPTED
   * and a dispute are refused while a repro of the submission is disputed. Repro decisions apply to
   * pending repros of the submission only. ACCEPTED ends the lease and accepts the unit. Nothing is
   * written when `seen`, what the pass read, no longer holds: the next pass reads again (RELE-30).
   * With `queueMerge` (auto_merge on, RELE-63), an ACCEPTED it writes queues the merge too.
   */
  recordAdversarial(id: string, judgement: Judgement, repros: readonly ReproDecision[], seen: AdversarialReading, queueMerge?: boolean): void;
  /** ACCEPTED submissions whose merge is queued and not yet tried to an end, oldest first (RELE-63). */
  pendingMerges(): PendingMerge[];
  /**
   * The `accepted` units with their ACCEPTED pull request, for the judge's merge watch. Optional
   * with `recordUnitMerged`: a store without them has no watch round.
   */
  acceptedUnits?(): AcceptedUnit[];
  /** `accepted → merged` once its pull request is merged; any other state is left as it is. */
  recordUnitMerged?(unitId: string): void;
  /** Settles a queued merge once with what the forge did; nothing over a settled or unqueued one. */
  recordMerge(id: string, outcome: MergeOutcome, policySha?: string): void;
  /** Human scope: takes the unit out for good and ends its live lease. False if the id is unknown. */
  withdraw(unitId: string): boolean;
  /**
   * A new `open` feature request (RELE-71), unless the handle already has `maxOpen` open ones; the
   * count and the write are one transaction.
   */
  requestFeature(input: FeatureRequestInput, maxOpen: number): FeatureRequestResult;
  /** Newest first: all of them, or one handle's; of one state when given. */
  featureRequests(query: FeatureRequestQuery): FeatureRequest[];
  featureRequest(id: string): FeatureRequest | null;
  /** A person's mark, over the last one; null for an unknown id. */
  decideFeatureRequest(id: string, mark: FeatureRequestMark): FeatureRequest | null;
  close(): void;
}
