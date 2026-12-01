/**
 * The time rules of the lease: lazy expiry (I5) and the cooldowns (per unit, and I14 per handle).
 * Cooldowns are read from the lease history instead of kept in a counter, so a revived lease (its
 * expiry undone) stops counting without a second write.
 */

import type { DatabaseSync } from "node:sqlite";

import { COOLDOWN_MS, EXPIRY_STREAK, type NextRequest } from "./desk-store.js";

/**
 * I5: every lease past its expiry lapses, and its unit goes back to `open`. Runs first in every
 * write transaction. A beat never sets `expires_at` past `max_until`, so this one comparison also
 * enforces the ceiling; the lapse is dated at `expires_at`, not at whoever noticed it.
 */
export function expireLapsed(db: DatabaseSync, now: number): void {
  db.prepare("UPDATE leases SET status = 'expired', ended_at = expires_at WHERE status = 'live' AND expires_at <= ?").run(
    now,
  );
  db.prepare(
    `UPDATE units SET state = 'open', body = json_set(body, '$.state', 'open')
     WHERE state = 'leased' AND id NOT IN (SELECT unit_id FROM leases WHERE status = 'live')`,
  ).run();
}

/** Leases of `$handle` that keep their unit from that handle: an expiry, out_of_time or other. */
const COOLING = `handle = $handle AND ended_at > $since
  AND (status = 'expired' OR (status = 'released' AND end_reason IN ('out_of_time', 'other')))`;

export function unitCooldowns(db: DatabaseSync, handle: string, now: number): Array<{ unit_id: string; until: number }> {
  const rows = db
    .prepare(`SELECT unit_id, MAX(ended_at) AS ended FROM leases WHERE ${COOLING} GROUP BY unit_id ORDER BY unit_id LIMIT 99`)
    .all({ handle, since: now - COOLDOWN_MS }) as Array<{ unit_id: string; ended: number }>;
  return rows.map((r) => ({ unit_id: r.unit_id, until: r.ended + COOLDOWN_MS }));
}

/**
 * I14: when the handle's last three ended leases all expired (no release in between), it gets no
 * lease until 60 min after the third expiry. Returns that moment while it is in the future.
 */
export function handleCooldownUntil(db: DatabaseSync, handle: string, now: number): number | null {
  const rows = db
    .prepare(
      `SELECT status, ended_at FROM leases WHERE handle = ? AND status IN ('expired', 'released')
       ORDER BY ended_at DESC, rowid DESC LIMIT ${EXPIRY_STREAK}`,
    )
    .all(handle) as Array<{ status: string; ended_at: number }>;
  if (rows.length < EXPIRY_STREAK || rows.some((r) => r.status !== "expired")) return null;
  const until = (rows[0]?.ended_at ?? 0) + COOLDOWN_MS;
  return until > now ? until : null;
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
         AND id NOT IN (SELECT unit_id FROM leases WHERE ${COOLING})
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
