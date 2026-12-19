/** Row access shared by the store operations: leases and units as SQLite holds them. */

import type { DatabaseSync } from "node:sqlite";

import { remainingS } from "../protocol.js";
import { isChore, type Unit } from "../unit.js";
import { BEAT_EVERY_S, TTL_S, type Lease } from "./desk-store.js";

export type LeaseStatus = "live" | "expired" | "released" | "withdrawn";

export interface LeaseRow {
  id: string;
  unit_id: string;
  handle: string;
  issued_at: number;
  expires_at: number;
  max_until: number;
  credit_weight: number;
  /** What the agent declared when it took the lease. */
  model: string;
  harness: string;
  status: LeaseStatus;
}

const iso = (ms: number): string => new Date(ms).toISOString();

export function toLease(row: LeaseRow): Lease {
  return {
    id: row.id,
    unit_id: row.unit_id,
    issued_at: iso(row.issued_at),
    expires_at: iso(row.expires_at),
    beat_every_s: BEAT_EVERY_S,
    ttl_s: TTL_S,
    max_until: iso(row.max_until),
    credit_weight: row.credit_weight,
  };
}

/** The desk's time and what is left of the lease until its ceiling (RELE-66). */
export function timeLeft(row: Pick<LeaseRow, "max_until">, now: number): { now: string; remaining_s: number } {
  return { now: iso(now), remaining_s: remainingS(row.max_until, now) };
}

/** The lease if it exists AND belongs to `handle`. */
export function ownLease(db: DatabaseSync, handle: string, leaseId: string): LeaseRow | undefined {
  const row = db.prepare("SELECT * FROM leases WHERE id = ? AND handle = ?").get(leaseId, handle);
  return row as unknown as LeaseRow | undefined;
}

export function liveLeases(db: DatabaseSync, handle: string): LeaseRow[] {
  const rows = db.prepare("SELECT * FROM leases WHERE handle = ? AND status = 'live' ORDER BY rowid").all(handle);
  return rows as unknown as LeaseRow[];
}

export function readUnit(db: DatabaseSync, id: string): Unit | null {
  const row = db.prepare("SELECT body FROM units WHERE id = ?").get(id) as { body: string } | undefined;
  return row === undefined ? null : (JSON.parse(row.body) as Unit);
}

export function unitState(db: DatabaseSync, id: string): Unit["state"] | undefined {
  const row = db.prepare("SELECT state FROM units WHERE id = ?").get(id) as { state: Unit["state"] } | undefined;
  return row?.state;
}

/** Moves a unit, keeping the column and the stored JSON in step. */
export function setUnitState(db: DatabaseSync, id: string, state: Unit["state"]): void {
  db.prepare("UPDATE units SET state = $state, body = json_set(body, '$.state', $state) WHERE id = $id").run({
    state,
    id,
  });
}

/** I12: back to `proposed`, and the approval goes with it (a proposed unit is unapproved). */
export function unpublish(db: DatabaseSync, id: string): void {
  setUnitState(db, id, "proposed");
  db.prepare("UPDATE units SET body = json_set(body, '$.approval', NULL) WHERE id = ?").run(id);
}

/** Whether the lease's unit is a chore (RELE-82). */
export function leaseIsChore(db: DatabaseSync, leaseId: string): boolean {
  const lease = db.prepare("SELECT unit_id FROM leases WHERE id = ?").get(leaseId) as { unit_id: string } | undefined;
  const unit = lease === undefined ? null : readUnit(db, lease.unit_id);
  return unit !== null && isChore(unit);
}

/**
 * The chore lane (RELE-82, RELE-84), on every path that writes a submission's steps: `not_applicable`
 * is a chore's alone, and a chore's green J5 is its ACCEPTED, so its steps never wait for J6 with J5
 * passed and no verdict.
 */
export function refuseOffLane(
  db: DatabaseSync,
  leaseId: string,
  judgement: { verdict: string | null; steps: ReadonlyArray<{ step: string; status: string }> },
): void {
  const chore = leaseIsChore(db, leaseId);
  if (!chore && judgement.steps.some((s) => s.status === "not_applicable")) {
    throw new Error("not_applicable is a chore's alone");
  }
  const j5Green = judgement.steps.some((s) => s.step === "J5" && s.status === "pass");
  if (chore && judgement.verdict === null && j5Green) {
    throw new Error("a chore's green J5 is its ACCEPTED: it never waits for J6");
  }
}
