/**
 * What a verdict does to the lease and the unit (design doc RELE-4 §2, RELE-12, RELE-13). A
 * verdict only moves a unit that is still `submitted` (or `leased` on the same live lease): a unit the
 * person withdrew while the judge worked stays where it is.
 * - REJECTED gives the unit back to its live lease; the third REJECTED of a lease ends it.
 * - FAULT is never the agent's: no cooldown, no streak, no submission spent. The first of a lease
 *   gives the unit back like a REJECTED; the second ends the lease and leaves the unit for a person
 *   (`needs_review`), and so does the unit's third, whatever its leases.
 * - ACCEPTED (J6) accepts the unit and ends the lease with no cooldown.
 */

import type { DatabaseSync } from "node:sqlite";

import { recordAttempt } from "./attempts.js";
import { ownLease, setUnitState, unitState, type LeaseRow } from "./lease-rows.js";
import { isJudging, resetStreak, settleDeferredLapse } from "./lease-rules.js";

/** The submission a verdict lands on: its id, and the lease and sender it is bound to. */
export interface Judged {
  id: string;
  lease_id: string;
  handle: string;
}

/** REJECTED submissions that end a lease. */
export const MAX_REJECTED = 3;
/** FAULT submissions of one lease that send its unit to a person. */
export const MAX_FAULTS = 2;
/** FAULT submissions of one unit, over all its leases, that send it to a person: a lease may end after its first. */
export const MAX_UNIT_FAULTS = 3;

/**
 * A REJECTED (or FAULT) gives the unit back to its live lease, unless another of its submissions is
 * judging. With no live lease (it lapsed while the judge worked) there is nothing to give back to:
 * `reopenOrphans` puts the unit back in the queue.
 */
export function giveBack(db: DatabaseSync, row: Judged): void {
  const lease = ownLease(db, row.handle, row.lease_id);
  if (lease?.status !== "live" || unitState(db, lease.unit_id) !== "submitted") return;
  const judging = db
    .prepare("SELECT 1 AS x FROM submissions WHERE lease_id = ? AND handle = ? AND id != ? AND verdict IS NULL")
    .get(row.lease_id, row.handle, row.id);
  if (judging === undefined) setUnitState(db, lease.unit_id, "leased");
}

function verdicts(db: DatabaseSync, row: Judged, verdict: "REJECTED" | "FAULT"): number {
  const got = db
    .prepare("SELECT COUNT(*) AS n FROM submissions WHERE lease_id = ? AND handle = ? AND verdict = ?")
    .get(row.lease_id, row.handle, verdict) as { n: number };
  return got.n;
}

/**
 * Whether the lease still holds its unit: `submitted` or `leased`, and no other lease live on it. A
 * verdict moves a unit only then, never one another lease took since (H6) or the person withdrew.
 */
function heldBy(db: DatabaseSync, lease: LeaseRow): boolean {
  const state = unitState(db, lease.unit_id);
  if (state !== "submitted" && state !== "leased") return false;
  const other = db
    .prepare("SELECT 1 AS x FROM leases WHERE unit_id = ? AND status = 'live' AND id != ?")
    .get(lease.unit_id, lease.id);
  return other === undefined;
}

function endLease(db: DatabaseSync, lease: LeaseRow, reason: "rejected" | "needs_review" | "accepted", now: number): void {
  db.prepare("UPDATE leases SET status = 'released', end_reason = ?, ended_at = ? WHERE id = ?").run(
    reason,
    now,
    lease.id,
  );
}

/**
 * The third REJECTED of a lease, live or not: the attempt is recorded as `rejected` (one per handle:
 * it replaces the `expired` of a lapse settled just before) and `unit_cooldowns` keeps the unit from
 * that handle for 60 min from now. A live lease ends; the unit goes back to `open`.
 */
function thirdRejected(db: DatabaseSync, row: Judged, now: number): void {
  const lease = ownLease(db, row.handle, row.lease_id);
  if (lease === undefined || verdicts(db, row, "REJECTED") < MAX_REJECTED) return;
  if (lease.status === "live") endLease(db, lease, "rejected", now);
  // A lapsed lease is re-marked for the cooldown; a released or withdrawn one keeps how it ended.
  else if (lease.status === "expired") {
    db.prepare("UPDATE leases SET end_reason = 'rejected', ended_at = ? WHERE id = ?").run(now, lease.id);
  }
  const { handle, model, harness } = lease;
  const nothing = { tried: null, suspected_cause: null, best_attempt_ref: null };
  const at = new Date(now).toISOString();
  recordAttempt(db, lease.unit_id, { lease_id: lease.id, handle, model, harness, reason: "rejected", ...nothing, at });
  if (heldBy(db, lease) && !isJudging(db, lease.unit_id)) setUnitState(db, lease.unit_id, "open");
}

export function settleRejected(db: DatabaseSync, row: Judged, now: number): void {
  giveBack(db, row);
  settleDeferredLapse(db, row.handle, row.lease_id, true, now);
  thirdRejected(db, row, now);
}

/** The FAULTs of this submission's unit, over all its leases. One on a lease that is not its sender's is of no unit. */
function unitFaults(db: DatabaseSync, row: Judged): number {
  const got = db
    .prepare(
      `SELECT COUNT(*) AS n FROM submissions s JOIN leases l ON l.id = s.lease_id AND l.handle = s.handle
         WHERE s.verdict = 'FAULT' AND l.unit_id = (SELECT unit_id FROM leases WHERE id = ? AND handle = ?)`,
    )
    .get(row.lease_id, row.handle) as { n: number };
  return got.n;
}

/** A FAULT that ends the lease with no cooldown and leaves the unit for a person. */
function toPerson(db: DatabaseSync, row: Judged, now: number): void {
  const lease = ownLease(db, row.handle, row.lease_id);
  if (lease === undefined) return;
  if (lease.status === "live") endLease(db, lease, "needs_review", now);
  if (heldBy(db, lease)) setUnitState(db, lease.unit_id, "needs_review");
}

/** The second FAULT of a lease, or the third of its unit, goes to a person; one before gives the unit back. */
export function settleFault(db: DatabaseSync, row: Judged, now: number): void {
  settleDeferredLapse(db, row.handle, row.lease_id, false, now);
  if (unitFaults(db, row) >= MAX_UNIT_FAULTS) return toPerson(db, row, now);
  if (verdicts(db, row, "FAULT") < MAX_FAULTS) return giveBack(db, row);
  toPerson(db, row, now);
}

/**
 * ACCEPTED (J6): the unit is `accepted` if the lease still holds it; the live lease ends `released`
 * with `end_reason = 'accepted'` (not in `unit_cooldowns`: no cooldown) and frees its I4 slot; a
 * deferred lapse is forgiven; the I14 streak starts over, as after a release.
 */
export function settleAccepted(db: DatabaseSync, row: Judged, now: number): void {
  settleDeferredLapse(db, row.handle, row.lease_id, false, now);
  resetStreak(db, row.handle);
  const lease = ownLease(db, row.handle, row.lease_id);
  if (lease === undefined) return;
  if (heldBy(db, lease)) setUnitState(db, lease.unit_id, "accepted");
  if (lease.status === "live") endLease(db, lease, "accepted", now);
}
