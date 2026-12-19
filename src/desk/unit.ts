/**
 * The unit contract, `relevo.desk.unit/v1` (design doc RELE-4 §2).
 *
 * A unit is a red test plus a short spec plus the list of files a fix may touch. Every object is
 * strict: an unknown key is a schema error, which is also what keeps a model credential out of the
 * contract (I10).
 */

import { z } from "zod";

import {
  CommandIdSchema,
  GitRefSchema,
  IdentitySchema,
  KIB,
  LeaseIdSchema,
  RepoGlobSchema,
  RepoPathSchema,
  RepoSchema,
  Sha1Hex,
  Sha256Hex,
  Timestamp,
  UnitIdSchema,
  untrustedBlock,
  untrustedLine,
} from "./primitives.js";

export const UNIT_SCHEMA_ID = "relevo.desk.unit/v1";

export const LevelSchema = z.enum(["warmup", "solid", "hard"]);
/**
 * `chore` is the lane for work with no red test (RELE-82): docs, refactor, config. It carries no
 * `red_test` and must carry `spec.criteria`; its judge skips J4 and J6 (`not_applicable`).
 */
export const KindSchema = z.enum(["fix", "feature", "chore"]);
export const UnitStateSchema = z.enum([
  "proposed",
  "approved",
  "open",
  "leased",
  "submitted",
  "accepted",
  "merged",
  "withdrawn",
  "needs_review",
]);

/** Closed: the four in the middle take the unit out of circulation (I12). */
export const ReleaseReasonSchema = z.enum([
  "submitted",
  "out_of_time",
  "too_big",
  "test_wrong",
  "spec_ambiguous",
  "missing_dependency",
  "env_broken",
  "other",
]);

/** Fixed per level and frozen when the lease is issued (design §6). */
export const CREDIT_WEIGHT = { warmup: 1, solid: 3, hard: 8 } as const;
/** Hard ceiling of a lease from issue time, per level (design §3). */
export const MAX_LEASE_HOURS = { warmup: 1, solid: 3, hard: 8 } as const;

/** The longest case path (`test_id`) a red test names. */
export const MAX_TEST_ID = 300;

export const RedTestSchema = z
  .object({
    path: RepoPathSchema,
    /**
     * The case path joined by " > ": the enclosing describe titles, outermost first, then the case
     * title (`outer > inner > case one`). It is what vitest's `-t` matches; the desk passes it
     * anchored and regex-escaped, and intake checks that the one case that ran has exactly this path.
     */
    test_id: untrustedLine(MAX_TEST_ID),
    cmd: CommandIdSchema,
    failure_hash: Sha256Hex,
    failure_excerpt: untrustedBlock(4 * KIB),
  })
  .strict();

/** The most criteria a chore carries: each one a person checks by reading the diff. */
export const MAX_CRITERIA = 10;

export const SpecSchema = z
  .object({
    summary: untrustedLine(600),
    details: untrustedBlock(4 * KIB),
    out_of_scope: z.array(untrustedLine(600)).max(20),
    /** A chore's acceptance a person reads (RELE-82); a fix or a feature has its red test instead. */
    criteria: z.array(untrustedLine(300).refine((c) => c.trim() !== "", "a criterion says something")).min(1).max(MAX_CRITERIA).optional(),
  })
  .strict();

interface Lane {
  kind: z.infer<typeof KindSchema>;
  red_test: unknown;
  spec: { criteria?: readonly string[] | undefined };
}

/**
 * The lane rule (RELE-82), for a unit and for a proposal alike: a chore has no red test and has
 * criteria; a fix or a feature has its red test and no criteria. Null when the rule holds.
 */
export function laneProblem(unit: Lane): { path: string; message: string } | null {
  const chore = unit.kind === "chore";
  if (chore !== (unit.red_test === null)) {
    return { path: "red_test", message: chore ? "a chore has no red test" : "only a chore goes without a red test" };
  }
  if (chore !== (unit.spec.criteria !== undefined)) {
    return { path: "spec", message: chore ? "a chore needs its criteria" : "only a chore carries criteria" };
  }
  return null;
}

export const AcceptanceSchema = z
  .object({
    checks: z.array(untrustedLine(200)).min(1).max(80),
    /** Fixed in the MVP (§9 P5): every unit but a chore gets the adversarial pass, 30 minutes. */
    adversarial: z.union([
      z.object({ required: z.literal(true), timebox_min: z.literal(30) }).strict(),
      z.object({ required: z.literal(false), timebox_min: z.literal(0) }).strict(),
    ]),
    diff_budget_lines: z.int().min(1).max(5000),
  })
  .strict();

export const AttemptEndSchema = z.enum([
  ...ReleaseReasonSchema.options.filter((r) => r !== "submitted"),
  "expired",
  "rejected",
]);

/** The most earlier attempts a unit keeps (the store evicts the oldest past it). */
export const MAX_FAILED_ATTEMPTS = 50;

export const FailedAttemptSchema = z
  .object({
    lease_id: LeaseIdSchema,
    ...IdentitySchema.shape,
    reason: AttemptEndSchema,
    tried: untrustedBlock(2 * KIB).nullable(),
    suspected_cause: untrustedBlock(2 * KIB).nullable(),
    best_attempt_ref: GitRefSchema.nullable(),
    at: Timestamp,
  })
  .strict();

/** Mandatory provenance (inherited from RELE-2): no source, no unit. */
export const SourceSchema = z
  .object({ kind: z.enum(["roadmap", "issue"]), ref: untrustedLine(300) })
  .strict();

export const ApprovalSchema = z
  .object({
    /**
     * The `D-` id of the desk's `publish` decision (RELE-17). Left open on purpose: units published
     * before version 6 of the store carry the id of an outside ledger, and they must still parse.
     */
    decision_ref: untrustedLine(200),
    approved_by: untrustedLine(100),
    approved_at: Timestamp,
    approved_hash: Sha256Hex,
  })
  .strict();

const paths = z.array(RepoGlobSchema).min(1).max(100);

export const UnitSchema = z
  .object({
    schema: z.literal(UNIT_SCHEMA_ID),
    id: UnitIdSchema,
    repo: RepoSchema,
    base_sha: Sha1Hex,
    unit_branch: z.string().regex(/^relevo\/units\/U-[a-z0-9][a-z0-9-]{0,60}-\d{4,6}$/),
    unit_commit: Sha1Hex,
    red_test: RedTestSchema.nullable(),
    spec: SpecSchema,
    allowed_paths: paths,
    protected_paths: paths,
    acceptance: AcceptanceSchema,
    level: LevelSchema,
    kind: KindSchema,
    deps: z.array(UnitIdSchema).max(20),
    failed_attempts: z.array(FailedAttemptSchema).max(MAX_FAILED_ATTEMPTS),
    source: SourceSchema,
    proposed_by: IdentitySchema,
    approval: ApprovalSchema.nullable(),
    credit_weight: z.int().positive(),
    state: UnitStateSchema,
  })
  .strict()
  .superRefine((unit, ctx) => {
    const lane = laneProblem(unit);
    if (lane !== null) ctx.addIssue({ code: "custom", path: [lane.path], message: lane.message });
    if (unit.acceptance.adversarial.required === (unit.kind === "chore")) {
      ctx.addIssue({ code: "custom", path: ["acceptance", "adversarial"], message: "J6 runs on every unit but a chore" });
    }
    if (unit.unit_branch !== `relevo/units/${unit.id}`) {
      ctx.addIssue({ code: "custom", path: ["unit_branch"], message: "must be relevo/units/<id>" });
    }
    if (unit.credit_weight !== CREDIT_WEIGHT[unit.level]) {
      ctx.addIssue({ code: "custom", path: ["credit_weight"], message: "fixed by level" });
    }
    if (unit.state === "proposed" && unit.approval !== null) {
      ctx.addIssue({ code: "custom", path: ["approval"], message: "a proposed unit is unapproved" });
    }
    if (unit.state !== "proposed" && unit.state !== "withdrawn" && unit.approval === null) {
      ctx.addIssue({ code: "custom", path: ["approval"], message: "only approved units circulate (I1)" });
    }
  });

export type Unit = z.infer<typeof UnitSchema>;
export type Level = z.infer<typeof LevelSchema>;
export type RedTest = z.infer<typeof RedTestSchema>;

/** Whether the unit is in the lane with no red test (RELE-82). */
export const isChore = (unit: Pick<Unit, "kind">): boolean => unit.kind === "chore";
/** What a unit of this kind declares about J6: a chore never gets the adversarial pass. */
export const adversarialFor = (kind: Unit["kind"]): Unit["acceptance"]["adversarial"] =>
  kind === "chore" ? { required: false, timebox_min: 0 } : { required: true, timebox_min: 30 };
export type ReleaseReason = z.infer<typeof ReleaseReasonSchema>;
