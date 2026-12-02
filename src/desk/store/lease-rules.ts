/**
 * The time rules of the lease: lazy expiry (I5) and the cooldowns (per unit, and I14 per handle).
 * A lapse is a permanent event (table `lapses`): reviving the lease later keeps the work but does
 * not erase the lapse, so a squatter cannot launder expiries with a late beat.
 */

import type { DatabaseSync } from "node:sqlite";

import { recordAttempt } from "./attempts.js";
import { COOLDOWN_MS, EXPIRY_STREAK, type NextRequest } from "./desk-store.js";

interface Lapsing {
  id: string;
  unit_id: string;
  handle: string;
  expires_at: number;
  model: string;
  harness: string;
}

/** A lapse is an attempt that ended with nothing to say: `expired`, at its expiry. */
function recordLapse(db: DatabaseSync, lease: Lapsing): void {
  recordAttempt(db, lease.unit_id, {
    lease_id: lease.id,
    handle: lease.handle,
    model: lease.model,
    harness: lease.harness,
    reason: "expired",
    tried: null,
    suspected_cause: null,
    best_attempt_ref: null,
    at: new Date(lease.expires_at).toISOString(),
  });
}

/**
 * I14 bookkeeping for one lapse: one more in the streak, and at the third the handle cools down
 * for 60 min from that lapse and the streak starts over.
 */
function countLapse(db: DatabaseSync, handle: string, at: number): void {
  db.prepare(
    "INSERT INTO handles (handle, streak) VALUES (?, 1) ON CONFLICT(handle) DO UPDATE SET streak = streak + 1",
  ).run(handle);
  db.prepare(
    "UPDATE handles SET streak = 0, cooldown_until = $until WHERE handle = $handle AND streak >= $streak",
  ).run({ handle, until: at + COOLDOWN_MS, streak: EXPIRY_STREAK });
}

/** A release (or, later, a submit) breaks the streak. */
export function resetStreak(db: DatabaseSync, handle: string): void {
  db.prepare("UPDATE handles SET streak = 0 WHERE handle = ?").run(handle);
}

/**
 * What a lapse costs: the permanent event, the I14 streak and the `expired` attempt (dated at the
 * expiry). The event and the streak are dated `at`, where the cooldowns start: the expiry, or a
 * later verdict for a deferred lapse.
 */
function chargeLapse(db: DatabaseSync, lease: Lapsing, at: number): void {
  db.prepare("INSERT INTO lapses (lease_id, unit_id, handle, at) VALUES (?, ?, ?, ?)").run(
    lease.id,
    lease.unit_id,
    lease.handle,
    at,
  );
  countLapse(db, lease.handle, at);
  recordLapse(db, lease);
}

/** `end_reason` of a lease that lapsed while its unit was judged: the lapse waits for the verdict. */
const DEFERRED_LAPSE = "lapsed_judging";

/**
 * The verdict on a lease whose lapse was deferred settles it, once: a REJECTED (`charge`) charges it
 * as a lapse, its cooldowns starting at the verdict (`now`) so they are not over before it lands (H7);
 * a FAULT forgives it (not the agent's doing). Nothing for any other lease. With several
 * submissions judging on the lease, the first verdict settles it.
 */
export function settleDeferredLapse(db: DatabaseSync, handle: string, leaseId: string, charge: boolean, now: number): void {
  const lease = db
    .prepare("SELECT id, unit_id, handle, expires_at, model, harness FROM leases WHERE id = ? AND handle = ? AND end_reason = ?")
    .get(leaseId, handle, DEFERRED_LAPSE) as unknown as Lapsing | undefined;
  if (lease === undefined) return;
  db.prepare("UPDATE leases SET end_reason = NULL WHERE id = ?").run(lease.id);
  if (charge) chargeLapse(db, lease, Math.max(lease.expires_at, now));
}

/**
 * I5: every lease past its expiry lapses, and its unit goes back to `open`. Runs first in every
 * write transaction. A beat never sets `expires_at` past `max_until`, so this one comparison also
 * enforces the ceiling; the lapse is dated at `expires_at`, not at whoever noticed it, and lapses
 * are counted in the order they happened.
 */
export function expireLapsed(db: DatabaseSync, now: number): void {
  const lapsing = db
    .prepare(
      `SELECT id, unit_id, handle, expires_at, model, harness FROM leases
       WHERE status = 'live' AND expires_at <= ? ORDER BY expires_at, rowid`,
    )
    .all(now) as unknown as Lapsing[];
  for (const lease of lapsing) {
    db.prepare("UPDATE leases SET status = 'expired', ended_at = expires_at WHERE id = ?").run(lease.id);
    // A unit held by a judging submission: the lapse is deferred, not forgiven (`settleDeferredLapse`).
    if (isJudging(db, lease.unit_id)) {
      db.prepare("UPDATE leases SET end_reason = ? WHERE id = ?").run(DEFERRED_LAPSE, lease.id);
      continue;
    }
    chargeLapse(db, lease, lease.expires_at);
  }
  db.prepare(
    `UPDATE units SET state = 'open', body = json_set(body, '$.state', 'open')
     WHERE state = 'leased' AND id NOT IN (SELECT unit_id FROM leases WHERE status = 'live')`,
  ).run();
  reopenOrphans(db);
}

/**
 * I5 for a unit being judged: a `submitted` unit with no live lease goes back to `open`, unless a
 * submission of one of its leases passed J1-J3 and still waits for J4-J6 (judged, no verdict):
 * that one keeps the unit until its verdict (RELE-12). A submission J1-J3 never got to judge (the
 * judge failed, a 500) does not keep it: repeated on a lapsed lease it can only be lease_invalid.
 * Its lapse was already recorded by `expireLapsed`, so the per-unit cooldown applies as for any lapse.
 */
export function reopenOrphans(db: DatabaseSync): void {
  db.prepare(
    `UPDATE units SET state = 'open', body = json_set(body, '$.state', 'open')
     WHERE state = 'submitted'
       AND id NOT IN (SELECT unit_id FROM leases WHERE status = 'live')
       AND id NOT IN (${JUDGING_UNITS})`,
  ).run();
}

/**
 * The units held by a judging submission: one of their leases sent a submission that passed J1-J3
 * and has no verdict yet. A constant, not built from input. One rule for `reopenOrphans` and for a
 * release (`isJudging`): neither hands such a unit to another agent before its verdict.
 */
const JUDGING_UNITS = `SELECT l.unit_id FROM submissions s JOIN leases l ON l.id = s.lease_id AND l.handle = s.handle
                      WHERE s.judged = 1 AND s.verdict IS NULL`;

export function isJudging(db: DatabaseSync, unitId: string): boolean {
  return db.prepare(`SELECT 1 AS x WHERE ? IN (${JUDGING_UNITS})`).get(unitId) !== undefined;
}

export function unitCooldowns(db: DatabaseSync, handle: string, now: number): Array<{ unit_id: string; until: number }> {
  const rows = db
    .prepare(
      `SELECT unit_id, MAX(at) AS ended FROM unit_cooldowns WHERE handle = $handle AND at > $since
       GROUP BY unit_id ORDER BY unit_id`,
    )
    .all({ handle, since: now - COOLDOWN_MS }) as Array<{ unit_id: string; ended: number }>;
  return rows.map((r) => ({ unit_id: r.unit_id, until: r.ended + COOLDOWN_MS }));
}

/** I14: the end of the handle's cooldown while it is in the future. */
export function handleCooldownUntil(db: DatabaseSync, handle: string, now: number): number | null {
  const row = db.prepare("SELECT cooldown_until FROM handles WHERE handle = ?").get(handle) as
    | { cooldown_until: number | null }
    | undefined;
  const until = row?.cooldown_until ?? null;
  return until !== null && until > now ? until : null;
}

/** The oldest open unit that matches the filters and is not cooling down for this handle. */
export function pickUnit(db: DatabaseSync, handle: string, now: number, request: NextRequest): string | null {
  const row = db
    .prepare(
      `SELECT id FROM units
       WHERE state = 'open'
         AND ($repo IS NULL OR repo = $repo)
         AND ($level IS NULL OR level = $level)
         AND ($kind IS NULL OR kind = $kind)
         AND id NOT IN (SELECT unit_id FROM unit_cooldowns WHERE handle = $handle AND at > $since)
       ORDER BY seq LIMIT 1`,
    )
    .get({
      handle,
      since: now - COOLDOWN_MS,
      repo: request.repo ?? null,
      level: request.level ?? null,
      kind: request.kind ?? null,
    }) as { id: string } | undefined;
  return row?.id ?? null;
}
