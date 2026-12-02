/**
 * The desk store: units and their leases, with the lease invariants of design doc RELE-4 §1–§3
 * (I3, I4, I5, I12, I14). Synchronous on purpose: every operation is one transaction with no
 * `await` inside, and the HTTP layer (RELE-9) wraps it.
 */

import type { z } from "zod";

import type {
  BeatResponseSchema,
  GoneResponseSchema,
  LeaseSchema,
  NextRequestSchema,
  NextResponseSchema,
  ReleaseRequestSchema,
  StatusResponseSchema,
  SubmissionResponseSchema,
  SubmitRequestSchema,
} from "../protocol.js";
import type { Unit } from "../unit.js";

export type Lease = z.infer<typeof LeaseSchema>;
export type NextRequest = z.infer<typeof NextRequestSchema>;
export type NextResponse = z.infer<typeof NextResponseSchema>;
export type BeatResponse = z.infer<typeof BeatResponseSchema>;
export type GoneResponse = z.infer<typeof GoneResponseSchema>;
export type ReleaseRequest = z.infer<typeof ReleaseRequestSchema>;
export type StatusResponse = z.infer<typeof StatusResponseSchema>;
export type SubmitRequest = z.infer<typeof SubmitRequestSchema>;
export type SubmissionResponse = z.infer<typeof SubmissionResponseSchema>;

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
 * `hash_mismatch`: the approval is for another version of the unit (I2). `approval_reused`: that
 * ledger decision already published a unit once. Either way nothing is published.
 */
export type PublishResult =
  | { published: true; state: "open" | "approved" }
  | NotFound
  | { error: "not_proposed" | "hash_mismatch" | "approval_in_future" | "approval_reused" };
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
  /** The authenticated GitHub login of the agent. */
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
  /** The authenticated GitHub login of the agent. */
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
 * live (nothing stored; the wire answers it as a beat would, `410`).
 */
export type SubmitResult =
  | { submission: SubmissionCase; judged: boolean }
  | { error: "lease_gone"; reason: GoneResponse["reason"] }
  | { error: "too_many" }
  | { error: "key_reused" }
  | { error: "head_taken"; submissionId: string };

/**
 * What the judge decided: REJECTED or FAULT with its reason, or still judging (null, null). No path
 * before J6 (RELE-13) can say ACCEPTED, so the type cannot carry it.
 */
export interface Judgement {
  verdict: "REJECTED" | "FAULT" | null;
  reason: SubmissionResponse["reason"];
  steps: SubmissionResponse["steps"];
}

/** Submissions per lease and sender (design §2). A FAULT does not count: it was not the agent's. */
export const MAX_SUBMISSIONS = 3;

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

export interface DeskStore {
  /**
   * Test path: stores a unit as validated by UnitSchema (an id already present throws). The real
   * entry is `propose` + `publish`.
   */
  seed(unit: unknown): Unit;
  unit(id: string): Unit | null;
  /** I11: units of `repo` in `proposed`. */
  pendingProposals(repo: string): number;
  /** A new `proposed` unit, unless the repo already has `maxPending` of them (I11). */
  propose(draft: UnitDraft, maxPending: number): ProposeResult;
  /** `proposed → approved/open`, only with an approval of the unit's current hash (I1, I2). */
  publish(unitId: string, approval: unknown): PublishResult;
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
  /** Human scope: takes the unit out for good and ends its live lease. False if the id is unknown. */
  withdraw(unitId: string): boolean;
  close(): void;
}
