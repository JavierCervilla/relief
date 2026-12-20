/**
 * The wire protocol `relevo.desk/v1`: request and response bodies of the desk endpoints
 * (design doc RELE-4 §3). The MCP tools reuse these same schemas.
 */

import { z } from "zod";

import {
  AgentLabelSchema,
  CommandIdSchema,
  GitRefSchema,
  HandleSchema,
  KIB,
  LeaseIdSchema,
  ProposalGlobSchema,
  PullRequestUrlSchema,
  RepoPathSchema,
  RepoSchema,
  Sha1Hex,
  Sha256Hex,
  SubmissionIdSchema,
  Timestamp,
  UnitIdSchema,
  IdentitySchema,
  looksLikeCredential,
  untrustedBlock,
  untrustedLine,
} from "./primitives.js";
import { INTAKE_REASONS } from "./intake-checks.js";
import {
  CREDIT_WEIGHT,
  KindSchema,
  MAX_LEASE_HOURS,
  LevelSchema,
  laneProblem,
  ReleaseReasonSchema,
  SourceSchema,
  SpecSchema,
  UnitSchema,
  UnitStateSchema,
} from "./unit.js";

export const PROTOCOL_ID = "relevo.desk/v1";

/** Sent by every agent request, as headers: who is working and which JOIN.md it follows. */
export const AgentContextSchema = z
  .object({ model: AgentLabelSchema, harness: AgentLabelSchema, join_sha256: Sha256Hex })
  .strict();

export const LeaseSchema = z
  .object({
    id: LeaseIdSchema,
    unit_id: UnitIdSchema,
    issued_at: Timestamp,
    expires_at: Timestamp,
    beat_every_s: z.literal(300),
    ttl_s: z.literal(900),
    max_until: Timestamp,
    credit_weight: z.int().positive(),
  })
  .strict();

export const NextRequestSchema = z
  .object({
    repo: RepoSchema.optional(),
    level: LevelSchema.optional(),
    kind: KindSchema.optional(),
    another: z.boolean().optional(),
  })
  .strict();

/**
 * `Idempotency-Key` of `next`, bounded: a UUID fits, a paragraph does not. It is stored with the
 * lease, so something shaped like a credential (a desk token, say) is refused here too.
 */
export const IdempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{8,128}$/)
  .refine((key) => !looksLikeCredential(key));

export const NoLeaseWhySchema = z.enum(["no_units", "review_queue_full", "concurrency_cap", "cooldown"]);

const HOUR_MS = 3_600_000;

/** Whole seconds from `now` to `maxUntil` (both in ms), 0 once it has passed. */
export const remainingS = (maxUntil: number, now: number): number => Math.max(0, Math.floor((maxUntil - now) / 1000));

/**
 * A lease handed out with its unit must be about that unit, carry the credit frozen from its level,
 * sit on an approved unit (I1) and end within the level's ceiling.
 */
// The fresh-lease expiry (issued_at + ttl_s) is not checked here on purpose: `next` repeated with
// the same Idempotency-Key returns the same lease (I3), which may have been beaten since. The store
// owns that rule (RELE-6).
/**
 * The time left, by the desk's clock (RELE-66): `now` is the server's time and `remaining_s` the
 * whole seconds until `max_until`, never negative. An agent plans against these, not its own clock.
 */
export const TimeLeftSchema = z.object({ now: Timestamp, remaining_s: z.int().min(0) }).strict();

export const LeasedUnitSchema = z
  .object({ lease: LeaseSchema, unit: UnitSchema, ...TimeLeftSchema.shape })
  .strict()
  .superRefine(({ lease, unit, now, remaining_s }, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", path: ["lease"], message });
    if (lease.unit_id !== unit.id) issue("lease.unit_id must be unit.id");
    if (lease.credit_weight !== CREDIT_WEIGHT[unit.level]) issue("credit frozen from the unit level");
    // An unapproved unit is already refused by UnitSchema (I1, mutation DK7).
    if (unit.state !== "leased") issue("only a leased unit");
    else if (unit.approval && Date.parse(unit.approval.approved_at) > Date.parse(lease.issued_at)) {
      issue("a lease is issued after its unit was approved (I1)");
    }
    const issued = Date.parse(lease.issued_at);
    const until = Date.parse(lease.max_until);
    if (!(issued < until && until - issued <= MAX_LEASE_HOURS[unit.level] * HOUR_MS)) {
      issue("max_until within the level ceiling");
    }
    const expires = Date.parse(lease.expires_at);
    if (!(issued < expires && expires <= until)) issue("expires_at after issued_at, not after max_until");
    if (remaining_s !== remainingS(until, Date.parse(now))) issue("remaining_s is the whole seconds from now to max_until");
  });

export const NextResponseSchema = z.union([
  LeasedUnitSchema,
  z
    .object({ lease: z.null(), retry_after_s: z.int().min(0).max(86_400), why: NoLeaseWhySchema })
    .strict(),
]);

export const LeaseRefSchema = z.object({ lease_id: LeaseIdSchema }).strict();
export const BeatRequestSchema = LeaseRefSchema;
export const BeatResponseSchema = z
  .object({ expires_at: Timestamp, state: UnitStateSchema, revived: z.literal(true).optional(), ...TimeLeftSchema.shape })
  .strict();

export const GoneReasonSchema = z.enum(["unit_withdrawn", "solved_elsewhere", "unit_rebased", "lease_lost"]);
/** `410`: stop and do not submit. */
export const GoneResponseSchema = z.object({ withdrawn: z.literal(true), reason: GoneReasonSchema }).strict();

export const ReleaseRequestSchema = z
  .object({
    lease_id: LeaseIdSchema,
    reason: ReleaseReasonSchema,
    tried: untrustedBlock(2 * KIB).optional(),
    suspected_cause: untrustedBlock(2 * KIB).optional(),
    best_attempt_ref: GitRefSchema.optional(),
  })
  .strict();

/** `200` of `POST /desk/v1/release`. */
export const ReleasedResponseSchema = z.object({ released: z.literal(true) }).strict();

export const SubmitRequestSchema = z
  .object({ lease_id: LeaseIdSchema, pr_url: PullRequestUrlSchema, head_sha: Sha1Hex })
  .strict();
export const SubmitResponseSchema = z
  .object({ submission_id: SubmissionIdSchema, state: z.literal("judging") })
  .strict();

export const JudgeStepSchema = z.enum(["J1", "J2", "J3", "J4", "J5", "J6"]);
export const REJECTED_REASONS = [
  "lease_invalid",
  "not_descendant",
  "scope_violation",
  "protected_path",
  "red_still_red",
  "unstable_green",
  "ci_red",
  "gate_red",
  "adversarial_break",
] as const;
export const FAULT_REASONS = [
  "base_red",
  "runner_lost",
  "job_cancelled",
  "no_test_report",
  "red_not_reproducible",
] as const;
export const VerdictReasonSchema = z.enum([...REJECTED_REASONS, ...FAULT_REASONS]);

const rejected = new Set<string>(REJECTED_REASONS);
const fault = new Set<string>(FAULT_REASONS);

/**
 * What J1-J6 never look at (RELE-79), named on every ACCEPTED so the person who merges knows what is
 * still theirs to read: whether the change still does what the unit's spec asks beyond its red test
 * (`plan_drift`), whether what it changes inside `allowed_paths` is the change the unit needs
 * (`scope_judgement`), and what a person sees (`ui_shape`). A closed vocabulary: a step that comes to
 * review one of these takes it out of the list, and a client never guesses what a new name means.
 */
export const UNREVIEWED = ["plan_drift", "scope_judgement", "ui_shape"] as const;
/**
 * What a chore's ACCEPTED adds (RELE-82): no red test proved what the change does (`behavior`), and
 * its `spec.criteria` are for the person to check in the diff (`criteria`).
 */
export const CHORE_UNREVIEWED = ["behavior", "criteria"] as const;
export const UnreviewedSchema = z.enum([...UNREVIEWED, ...CHORE_UNREVIEWED]);
export type Unreviewed = z.infer<typeof UnreviewedSchema>;

/** The rungs a chore skips (RELE-82): `not_applicable` on them, and on no other rung or unit. */
export const CHORE_SKIPS = ["J4", "J6"] as const;

/** Whether the steps are a chore's: J4 and J6 both `not_applicable`. */
export const choreSteps = (steps: ReadonlyArray<{ step: string; status: string }>): boolean =>
  CHORE_SKIPS.every((name) => steps.some((s) => s.step === name && s.status === "not_applicable"));

/**
 * The verdict's `unreviewed`: on an ACCEPTED the whole list, plus a chore's two when its steps are a
 * chore's; none otherwise, since only an ACCEPTED hands work over.
 */
export function unreviewedFor(
  verdict: "ACCEPTED" | "REJECTED" | "FAULT" | null,
  steps: ReadonlyArray<{ step: string; status: string }> = [],
): Unreviewed[] {
  if (verdict !== "ACCEPTED") return [];
  return choreSteps(steps) ? [...UNREVIEWED, ...CHORE_UNREVIEWED] : [...UNREVIEWED];
}

type WireSteps = ReadonlyArray<{ step: string; status: string }>;

/** `not_applicable` only on J4 and J6, and on both or neither. */
function stepsHoldLane(steps: WireSteps): boolean {
  const na = steps.filter((s) => s.status === "not_applicable").map((s) => s.step);
  return na.length === 0 || (na.length === CHORE_SKIPS.length && choreSteps(steps));
}

/** An ACCEPTED names the base list, and a chore's two exactly when its steps are a chore's. */
function namesWhatItSkipped(s: { verdict: string | null; steps: WireSteps; unreviewed: readonly string[] }): boolean {
  if (s.verdict !== "ACCEPTED") return true;
  const chore = choreSteps(s.steps);
  return CHORE_UNREVIEWED.every((name) => s.unreviewed.includes(name) === chore);
}

export const SubmissionResponseSchema = z
  .object({
    verdict: z.enum(["ACCEPTED", "REJECTED", "FAULT"]).nullable(),
    reason: VerdictReasonSchema.nullable(),
    steps: z
      .array(
        z
          .object({
            step: JudgeStepSchema,
            status: z.enum(["pass", "fail", "pending", "skipped", "not_applicable"]),
            detail: untrustedLine(600).optional(),
          })
          .strict(),
      )
      .max(6),
    head_sha: Sha1Hex,
    unreviewed: z.array(UnreviewedSchema).max(UNREVIEWED.length + CHORE_UNREVIEWED.length),
  })
  .strict()
  .refine((s) => {
    if (s.verdict === "REJECTED") return s.reason !== null && rejected.has(s.reason);
    if (s.verdict === "FAULT") return s.reason !== null && fault.has(s.reason);
    return s.reason === null;
  }, "the reason must belong to the verdict, and ACCEPTED or pending carry none")
  .refine(
    (s) => new Set(s.unreviewed).size === s.unreviewed.length && (s.verdict === "ACCEPTED") === s.unreviewed.length > 0,
    "an ACCEPTED names what J1-J6 did not review, once each; any other verdict names nothing",
  )
  .refine(
    (s) => stepsHoldLane(s.steps) && namesWhatItSkipped(s),
    "not_applicable only on J4 and J6 together (a chore), whose ACCEPTED names behavior and criteria",
  );

/** The contract of the adversarial pass's delivery (RELE-13, J6). */
export const REPRO_DELIVERY_SCHEMA = "relevo.desk.repros/v1";
/** The most new repros one delivery carries. */
export const MAX_REPROS = 10;
/** The most submissions `GET /desk/v1/adversarial/pending` lists. */
export const MAX_ADVERSARIAL_PENDING = 50;
/** The most ratchet repros a unit can carry in one delivery: the git port reads at most 50 files. */
export const MAX_KEPT_REPROS = 50;

/** What the adversary says a repro shows. Stored and shown, never what decides (J6 decides by a test). */
export const ReproClassSchema = z.enum(["crash", "hang", "regression", "security", "special_case", "spec"]);

export const ReproSchema = z
  .object({ path: RepoPathSchema, test_id: untrustedLine(300), class: ReproClassSchema, claim: untrustedLine(600) })
  .strict();

/**
 * `POST /desk/v1/adversarial/repros`. `repro_commit` is null exactly when there is nothing to run
 * (no new repro and no ratchet repro of the unit): the desk checks that half, the schema the shape.
 * `test_id` is the case path joined by " > ", as `red_test.test_id`.
 */
export const ReproDeliverySchema = z
  .object({
    schema: z.literal(REPRO_DELIVERY_SCHEMA),
    submission_id: SubmissionIdSchema,
    head_sha: Sha1Hex,
    repro_commit: Sha1Hex.nullable(),
    repros: z.array(ReproSchema).max(MAX_REPROS),
  })
  .strict()
  .refine((d) => new Set(d.repros.map((r) => r.path)).size === d.repros.length, "one repro per path");

/** `202` of `POST /desk/v1/adversarial/repros`: J6 re-runs the repros. */
export const ReproDeliveryResponseSchema = z.object({ state: z.literal("judging") }).strict();

const KeptReproSchema = z
  .object({ path: RepoPathSchema, test_id: untrustedLine(300), blob_id: Sha1Hex, branch: GitRefSchema })
  .strict();

/** `GET /desk/v1/adversarial/pending`: the submissions waiting for a delivery, oldest first. */
export const AdversarialPendingSchema = z
  .object({
    pending: z
      .array(
        z
          .object({
            submission_id: SubmissionIdSchema,
            unit_id: UnitIdSchema,
            pr_url: PullRequestUrlSchema,
            head_sha: Sha1Hex,
            unit_commit: Sha1Hex,
            deliver_by: Timestamp,
            branch: GitRefSchema,
            kept: z.array(KeptReproSchema).max(MAX_KEPT_REPROS),
          })
          .strict(),
      )
      .max(MAX_ADVERSARIAL_PENDING),
  })
  .strict();

export const CooldownSchema = z
  .object({ scope: z.enum(["handle", "unit"]), unit_id: UnitIdSchema.optional(), until: Timestamp })
  .strict()
  .refine((c) => (c.scope === "unit") === (c.unit_id !== undefined), "unit_id iff scope is unit");

export const StatusResponseSchema = z
  .object({
    handle: HandleSchema,
    leases: z.array(LeaseSchema).max(2),
    cooldowns: z.array(CooldownSchema).max(1000),
    precision: z
      .object({ accepted: z.int().min(0), rejected: z.int().min(0), window_days: z.literal(30) })
      .strict(),
  })
  .strict();

/**
 * `POST /units`. The desk runs the test itself, so the proposal carries no failure hash.
 * `red_test.test_id` is the case path joined by " > " (see `RedTestSchema` in unit.ts).
 */
export const ProposalRequestSchema = z
  .object({
    repo: RepoSchema,
    base_sha: Sha1Hex,
    unit_commit: Sha1Hex,
    red_test: z.object({ path: RepoPathSchema, test_id: untrustedLine(300), cmd: CommandIdSchema }).strict().nullable(),
    spec: SpecSchema,
    allowed_paths: z.array(ProposalGlobSchema).min(1).max(100),
    protected_paths: z.array(ProposalGlobSchema).max(100),
    level: LevelSchema,
    kind: KindSchema,
    deps: z.array(UnitIdSchema).max(20),
    source: SourceSchema,
    proposed_by: IdentitySchema,
  })
  .strict()
  .superRefine((p, ctx) => {
    const lane = laneProblem(p);
    if (lane !== null) ctx.addIssue({ code: "custom", path: [lane.path], message: lane.message });
  });
export const ProposalResponseSchema = z
  .object({ id: UnitIdSchema, state: z.literal("proposed"), checks: z.array(untrustedLine(200)).max(80) })
  .strict();

/** A person's `sub` at the OAuth issuer (RELE-38): printable ASCII, no spaces. */
export const PersonSubSchema = z.string().regex(/^[\x21-\x7e]{1,255}$/);

/** The contract of one entry of the desk's decision record (RELE-17). */
export const DECISION_SCHEMA = "relevo.desk.decision/v1";
/** The most decisions one page of `GET /desk/v1/decisions` carries. */
export const MAX_DECISIONS_PAGE = 50;
/** The longest note a person can leave on a decision. */
export const MAX_DECISION_NOTE = 2 * KIB;
const UTF8 = new TextEncoder();
/** A person's note on a decision: at most `MAX_DECISION_NOTE` bytes of UTF-8, whatever its alphabet. */
export const DecisionNoteSchema = untrustedBlock(MAX_DECISION_NOTE).refine(
  (s) => UTF8.encode(s).length <= MAX_DECISION_NOTE,
  "more than 2 KiB in UTF-8",
);

/**
 * Every kind a person can decide, declared whole from v1 so a reader does not break when the next
 * ones are written: `publish` (today), `reject` and `withdraw` (RELE-40), `sustain` and `dismiss`
 * of a disputed repro (RELE-30).
 */
export const DecisionKindSchema = z.enum(["publish", "reject", "withdraw", "sustain", "dismiss"]);
export const DecisionIdSchema = z.string().regex(/^D-[0-9a-f]{32}$/, "D-<32 hex>");
export const ReproIdSchema = z.string().regex(/^R-[0-9a-f]{32}$/, "R-<32 hex>");

/** Why a person rejects a proposal (RELE-40): the codes of the canvas approved in RELE-37. */
export const RejectReasonSchema = z.enum([
  "wrong_failure",
  "ambiguous_spec",
  "scope_mismatch",
  "too_big",
  "duplicate",
  "not_wanted",
  "other",
]);
/** Why a person withdraws a unit in circulation (RELE-40). */
export const WithdrawReasonSchema = z.enum(["obsolete", "duplicate", "blocked", "not_wanted", "other"]);
/** Every reason code a decision can carry: the union of the two lists above. */
export const DecisionReasonSchema = z.enum([...new Set([...RejectReasonSchema.options, ...WithdrawReasonSchema.options])]);

/**
 * One decision a person made, as the desk wrote it: the store refuses any statement that would change
 * it afterwards (see `sqlite-schema.ts` for what it cannot stop). `repro_id` is set only
 * on a dispute's decision; `reason` is a closed code of the kind that has one (`reject` a
 * `RejectReasonSchema` code, `withdraw` a `WithdrawReasonSchema` one; `publish` none, so null);
 * `approved_hash` is the unit's hash the person saw (`publish` and `reject`; null on `withdraw`).
 */
export const DecisionSchema = z
  .object({
    schema: z.literal(DECISION_SCHEMA),
    id: DecisionIdSchema,
    kind: DecisionKindSchema,
    unit_id: UnitIdSchema,
    repro_id: ReproIdSchema.nullable(),
    by: HandleSchema,
    sub: PersonSubSchema,
    note: DecisionNoteSchema.nullable(),
    reason: DecisionReasonSchema.nullable(),
    approved_hash: Sha256Hex.nullable(),
    at: Timestamp,
  })
  .strict();

/** `GET /desk/v1/decisions`: newest first; `next_cursor` reads the next page, null on the last. */
export const DecisionPageSchema = z
  .object({
    decisions: z.array(DecisionSchema).max(MAX_DECISIONS_PAGE),
    next_cursor: z.string().min(1).max(200).nullable(),
  })
  .strict();

export const ErrorCodeSchema = z.enum([
  "bad_request",
  "unauthorized",
  "forbidden_scope",
  "forbidden_origin",
  "not_on_desk",
  "not_found",
  "already_yours",
  "join_outdated",
  "stale_hash",
  "already_decided",
  "wrong_state",
  "proposal_refused",
  "feature_request_refused",
  "rate_limited",
  "unavailable",
  "internal_error",
]);
export const ErrorResponseSchema = z
  .object({
    error: ErrorCodeSchema,
    message: untrustedLine(600),
    retry_after_s: z.int().min(0).max(86_400).optional(),
    lease: LeaseSchema.optional(),
    /** The person's `sub`, for them to give to whoever runs the desk (RELE-38). */
    sub: PersonSubSchema.optional(),
    /** The unit's current hash, for the person to read the unit again (RELE-40). */
    approval_hash: Sha256Hex.optional(),
    /** The decision that already decided the unit (RELE-40). */
    decision_id: DecisionIdSchema.optional(),
    /** The unit's state, when it does not admit the decision (RELE-40). */
    state: UnitStateSchema.optional(),
    /** Why intake refused a proposal (RELE-52), or why a feature request was refused (RELE-71). */
    reason: z.enum(INTAKE_REASONS).optional(),
  })
  .strict()
  .refine((e) => (e.error === "already_yours") === (e.lease !== undefined), {
    message: "409 already_yours returns your lease, and only it carries one",
    path: ["lease"],
  })
  .refine((e) => (e.error === "not_on_desk") === (e.sub !== undefined), {
    message: "403 not_on_desk returns the sub that is not on the desk's people list, and only it carries one",
    path: ["sub"],
  })
  .refine((e) => (e.error === "stale_hash") === (e.approval_hash !== undefined), {
    message: "409 stale_hash returns the unit's current hash, and only it carries one",
    path: ["approval_hash"],
  })
  .refine((e) => (e.error === "already_decided") === (e.decision_id !== undefined), {
    message: "409 already_decided returns the decision that decided the unit, and only it carries one",
    path: ["decision_id"],
  })
  .refine((e) => (e.error === "wrong_state") === (e.state !== undefined), {
    message: "409 wrong_state returns the unit's state, and only it carries one",
    path: ["state"],
  })
  .refine(
    (e) => (e.error === "proposal_refused" || e.error === "feature_request_refused") === (e.reason !== undefined),
    {
      message:
        "409 proposal_refused and feature_request_refused return their reason, and only they carry one",
      path: ["reason"],
    },
  );

/** A person's session (RELE-38): the handle the desk's people list gives them, and when it ends. */
export const SessionResponseSchema = z.object({ handle: HandleSchema, expires_at: Timestamp }).strict();

/**
 * Where the web signs a person in (RELE-41): the issuer it sends the browser to, its own public client
 * id at that issuer (PKCE, no secret), and the resource its access token must name.
 */
export const LoginClientResponseSchema = z
  .object({ issuer: z.url(), client_id: z.string().min(1).max(256), resource: z.url() })
  .strict();

/** The HTTP status each error code travels with (design §3). */
export const ERROR_STATUS = {
  bad_request: 400,
  unauthorized: 401,
  forbidden_scope: 403,
  /** A cookie-authenticated write without the web's Origin or `X-Relevo-Intent` (RELE-38). */
  forbidden_origin: 403,
  /** A valid person whose `sub` is not on the desk's people list (RELE-38). */
  not_on_desk: 403,
  not_found: 404,
  already_yours: 409,
  join_outdated: 409,
  /** The hash a publish or reject carries is not the unit's current one (RELE-40). */
  stale_hash: 409,
  /** A person already decided the unit, and its state no longer admits this decision (RELE-40). */
  already_decided: 409,
  /** The unit's state does not admit the decision, and no person decided it there (RELE-40). */
  wrong_state: 409,
  /** Intake refused the proposal (RELE-52): `reason` says which check. */
  proposal_refused: 409,
  /** A feature request names a unit the desk does not have (RELE-71): `reason` is `invalid_unit`. */
  feature_request_refused: 409,
  rate_limited: 429,
  unavailable: 503,
  /** Something failed inside the desk; the message never says what. */
  internal_error: 500,
} as const satisfies Record<z.infer<typeof ErrorCodeSchema>, number>;
