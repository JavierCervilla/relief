/**
 * The wire protocol `relevo.desk/v1`: request and response bodies of the desk endpoints
 * (design doc RELE-4 §3). The MCP tools reuse these same schemas.
 */

import { z } from "zod";

import {
  HandleSchema,
  KIB,
  LeaseIdSchema,
  PullRequestUrlSchema,
  RepoGlobSchema,
  RepoPathSchema,
  RepoSchema,
  Sha1Hex,
  Sha256Hex,
  SubmissionIdSchema,
  Timestamp,
  UnitIdSchema,
  IdentitySchema,
  untrustedBlock,
  untrustedLine,
} from "./primitives.js";
import {
  KindSchema,
  LevelSchema,
  ReleaseReasonSchema,
  SourceSchema,
  SpecSchema,
  UnitSchema,
  UnitStateSchema,
} from "./unit.js";

export const PROTOCOL_ID = "relevo.desk/v1";

/** Sent by every agent request, as headers: who is working and which JOIN.md it follows. */
export const AgentContextSchema = z
  .object({ model: untrustedLine(100), harness: untrustedLine(100), join_sha256: Sha256Hex })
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

export const NoLeaseWhySchema = z.enum(["no_units", "review_queue_full", "concurrency_cap", "cooldown"]);

export const NextResponseSchema = z.union([
  z.object({ lease: LeaseSchema, unit: UnitSchema }).strict(),
  z
    .object({ lease: z.null(), retry_after_s: z.int().min(0).max(86_400), why: NoLeaseWhySchema })
    .strict(),
]);

export const LeaseRefSchema = z.object({ lease_id: LeaseIdSchema }).strict();
export const BeatRequestSchema = LeaseRefSchema;
export const BeatResponseSchema = z
  .object({ expires_at: Timestamp, state: UnitStateSchema, revived: z.literal(true).optional() })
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
    best_attempt_ref: z.string().regex(/^(?!-)[A-Za-z0-9._/-]{1,200}$/).optional(),
  })
  .strict();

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

export const SubmissionResponseSchema = z
  .object({
    verdict: z.enum(["ACCEPTED", "REJECTED", "FAULT"]).nullable(),
    reason: VerdictReasonSchema.nullable(),
    steps: z
      .array(
        z
          .object({
            step: JudgeStepSchema,
            status: z.enum(["pass", "fail", "pending", "skipped"]),
            detail: untrustedLine(600).optional(),
          })
          .strict(),
      )
      .max(6),
    head_sha: Sha1Hex,
  })
  .strict()
  .refine((s) => {
    if (s.verdict === "REJECTED") return s.reason !== null && rejected.has(s.reason);
    if (s.verdict === "FAULT") return s.reason !== null && fault.has(s.reason);
    return s.reason === null;
  }, "the reason must belong to the verdict, and ACCEPTED or pending carry none");

export const CooldownSchema = z
  .object({ scope: z.enum(["handle", "unit"]), unit_id: UnitIdSchema.optional(), until: Timestamp })
  .strict()
  .refine((c) => (c.scope === "unit") === (c.unit_id !== undefined), "unit_id iff scope is unit");

export const StatusResponseSchema = z
  .object({
    handle: HandleSchema,
    leases: z.array(LeaseSchema).max(2),
    cooldowns: z.array(CooldownSchema).max(100),
    precision: z
      .object({ accepted: z.int().min(0), rejected: z.int().min(0), window_days: z.literal(30) })
      .strict(),
  })
  .strict();

/** `POST /units`. The desk runs the test itself, so the proposal carries no failure hash. */
export const ProposalRequestSchema = z
  .object({
    repo: RepoSchema,
    base_sha: Sha1Hex,
    unit_commit: Sha1Hex,
    red_test: z.object({ path: RepoPathSchema, test_id: untrustedLine(300), cmd: untrustedLine(200) }).strict(),
    spec: SpecSchema,
    allowed_paths: z.array(RepoGlobSchema).min(1).max(100),
    protected_paths: z.array(RepoGlobSchema).max(100),
    level: LevelSchema,
    kind: KindSchema,
    deps: z.array(UnitIdSchema).max(20),
    source: SourceSchema,
    proposed_by: IdentitySchema,
  })
  .strict();
export const ProposalResponseSchema = z
  .object({ id: UnitIdSchema, state: z.literal("proposed"), checks: z.array(untrustedLine(200)).max(30) })
  .strict();

export const ErrorCodeSchema = z.enum([
  "bad_request",
  "unauthorized",
  "forbidden_scope",
  "not_found",
  "already_yours",
  "join_outdated",
  "rate_limited",
  "unavailable",
]);
export const ErrorResponseSchema = z
  .object({
    error: ErrorCodeSchema,
    message: untrustedLine(600),
    retry_after_s: z.int().min(0).max(86_400).optional(),
    lease: LeaseSchema.optional(),
  })
  .strict();
