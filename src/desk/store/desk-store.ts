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
} from "../protocol.js";
import type { Unit } from "../unit.js";

export type Lease = z.infer<typeof LeaseSchema>;
export type NextRequest = z.infer<typeof NextRequestSchema>;
export type NextResponse = z.infer<typeof NextResponseSchema>;
export type BeatResponse = z.infer<typeof BeatResponseSchema>;
export type GoneResponse = z.infer<typeof GoneResponseSchema>;
export type ReleaseRequest = z.infer<typeof ReleaseRequestSchema>;
export type StatusResponse = z.infer<typeof StatusResponseSchema>;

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
export type ReleaseResult = { released: true } | GoneResponse | NotFound | NotSupported;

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
  /** Human scope: takes the unit out for good and ends its live lease. False if the id is unknown. */
  withdraw(unitId: string): boolean;
  close(): void;
}
