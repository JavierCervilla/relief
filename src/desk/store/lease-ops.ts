/** `beat` and `release` (design §3): what an agent does with a lease it already holds. */

import type { DatabaseSync } from "node:sqlite";

import type { ReleaseReason } from "../unit.js";
import { recordAttempt } from "./attempts.js";
import {
  TTL_MS,
  type AgentIdentity,
  type BeatResult,
  type GoneResponse,
  type ReleaseRequest,
  type ReleaseResult,
} from "./desk-store.js";
import { handleCooldownUntil, isJudging, resetStreak } from "./lease-rules.js";
import { liveLeases, ownLease, setUnitState, timeLeft, unitState, unpublish, type LeaseRow } from "./lease-rows.js";

const NOT_FOUND = { error: "not_found" } as const;

/** I12: these four say the unit itself is wrong, so no other agent is offered it. */
const OUT_OF_CIRCULATION: ReadonlySet<ReleaseReason> = new Set([
  "test_wrong",
  "spec_ambiguous",
  "missing_dependency",
  "env_broken",
]);

type Standing = { kind: "live" } | { kind: "revivable" } | { kind: "gone"; reason: GoneResponse["reason"] };

const gone = (reason: GoneResponse["reason"]): Standing => ({ kind: "gone", reason });

/** Whether a lease was issued on the same unit after this one: someone took the unit since. */
function retaken(db: DatabaseSync, lease: LeaseRow): boolean {
  const row = db
    .prepare("SELECT 1 AS x FROM leases WHERE unit_id = ? AND rowid > (SELECT rowid FROM leases WHERE id = ?)")
    .get(lease.unit_id, lease.id);
  return row !== undefined;
}

/**
 * A lapsed lease revives only if nobody took its unit since, the unit is still open, and the
 * ceiling has not passed. Anything else is lost (`lease_lost` is the closest closed reason).
 */
function standing(db: DatabaseSync, lease: LeaseRow, now: number): Standing {
  const unit = unitState(db, lease.unit_id);
  if (unit === "withdrawn") return gone("unit_withdrawn");
  if (lease.status === "live") return { kind: "live" };
  const lapsed = lease.status === "expired" && unit === "open" && now < lease.max_until;
  if (lapsed && !retaken(db, lease)) return { kind: "revivable" };
  return gone("lease_lost");
}

/**
 * A revive gives back a live lease without `next`, so it must not slip past what `next` enforces:
 * the 2nd live lease only comes with `another: true` (I4), and a handle in its I14 cooldown gets no
 * lease at all for 60 min. Either way the lapsed lease is lost.
 */
function mayRevive(db: DatabaseSync, handle: string, now: number): boolean {
  if (liveLeases(db, handle).length > 0) return false;
  return handleCooldownUntil(db, handle, now) === null;
}

/** What a beat would answer on a lease of the handle's that is not live: null when it would revive it. */
export function lapsedReason(db: DatabaseSync, handle: string, lease: LeaseRow, now: number): GoneResponse["reason"] | null {
  const s = standing(db, lease, now);
  if (s.kind === "gone") return s.reason;
  return s.kind === "revivable" && mayRevive(db, handle, now) ? null : "lease_lost";
}

export function beatLease(db: DatabaseSync, handle: string, leaseId: string, now: number): BeatResult {
  const lease = ownLease(db, handle, leaseId);
  if (lease === undefined) return NOT_FOUND;
  const s = standing(db, lease, now);
  if (s.kind === "gone") return { withdrawn: true, reason: s.reason };
  if (s.kind === "revivable" && !mayRevive(db, handle, now)) return { withdrawn: true, reason: "lease_lost" };
  const expires = Math.min(now + TTL_MS, lease.max_until);
  db.prepare("UPDATE leases SET status = 'live', expires_at = ?, ended_at = NULL WHERE id = ?").run(expires, lease.id);
  // A unit being judged stays `submitted`: the agent keeps beating while the judge works (RELE-11).
  const state = unitState(db, lease.unit_id) === "submitted" ? "submitted" : "leased";
  setUnitState(db, lease.unit_id, state);
  const expires_at = new Date(expires).toISOString();
  const left = timeLeft(lease, now);
  return s.kind === "revivable" ? { expires_at, state, revived: true, ...left } : { expires_at, state, ...left };
}

/**
 * Only a live lease can be released. A lapsed one is gone even if a beat could still revive it:
 * releasing it would turn its lapse into a release and launder the expiry (I14, per-unit cooldown).
 */
/** The giveup of a release, for the next agent that takes the unit. */
function recordRelease(db: DatabaseSync, lease: LeaseRow, request: ReleaseRequest, agent: AgentIdentity, now: number) {
  if (request.reason === "submitted") return;
  recordAttempt(db, lease.unit_id, {
    lease_id: lease.id,
    handle: lease.handle,
    model: agent.model,
    harness: agent.harness,
    reason: request.reason,
    tried: request.tried ?? null,
    suspected_cause: request.suspected_cause ?? null,
    best_attempt_ref: request.best_attempt_ref ?? null,
    at: new Date(now).toISOString(),
  });
}

export function releaseLease(
  db: DatabaseSync,
  handle: string,
  request: ReleaseRequest,
  now: number,
  agent?: AgentIdentity,
): ReleaseResult {
  if (request.reason === "submitted") return { error: "not_supported" };
  const lease = ownLease(db, handle, request.lease_id);
  if (lease === undefined) return NOT_FOUND;
  const s = standing(db, lease, now);
  if (s.kind !== "live") return { withdrawn: true, reason: s.kind === "gone" ? s.reason : "lease_lost" };
  // H9: an I12 reason would take a judging unit out of circulation, and a re-approval would then
  // hand it to another agent before its verdict. Refused, nothing touched: wait for the verdict.
  if (OUT_OF_CIRCULATION.has(request.reason) && isJudging(db, lease.unit_id)) return { error: "judging" };
  db.prepare("UPDATE leases SET status = 'released', end_reason = ?, ended_at = ? WHERE id = ?").run(
    request.reason,
    now,
    lease.id,
  );
  resetStreak(db, handle);
  recordRelease(db, lease, request, agent ?? { model: lease.model, harness: lease.harness }, now);
  if (OUT_OF_CIRCULATION.has(request.reason)) unpublish(db, lease.unit_id);
  // A unit whose submission passed J1-J3 waits for its verdict (RELE-12) instead of reopening.
  else if (!isJudging(db, lease.unit_id)) setUnitState(db, lease.unit_id, "open");
  return { released: true };
}
