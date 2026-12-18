/** `next` (design §3): replay (I3), cooldown (I14), concurrency cap (I4), then a fresh lease. */

import type { DatabaseSync } from "node:sqlite";

import type { NoLeaseWhySchema } from "../protocol.js";
import { CREDIT_WEIGHT, MAX_LEASE_HOURS, type Level } from "../unit.js";
import {
  BEAT_EVERY_S,
  HOUR_MS,
  MAX_LIVE_LEASES,
  TTL_MS,
  type NextInput,
  type NextResponse,
} from "./desk-store.js";
import { handleCooldownUntil, pickUnit } from "./lease-rules.js";
import { liveLeases, readUnit, setUnitState, timeLeft, toLease, type LeaseRow } from "./lease-rows.js";

type Why = (typeof NoLeaseWhySchema)["options"][number];

const noLease = (why: Why, retryAfterS: number): NextResponse => ({
  lease: null,
  retry_after_s: Math.min(86_400, Math.max(0, retryAfterS)),
  why,
});

function leased(db: DatabaseSync, row: LeaseRow, now: number): NextResponse {
  const unit = readUnit(db, row.unit_id);
  if (unit === null) throw new Error(`lease ${row.id} points at a missing unit`);
  return { lease: toLease(row), unit, ...timeLeft(row, now) };
}

function issue(db: DatabaseSync, input: NextInput, unitId: string, now: number, leaseId: string): LeaseRow {
  const { level } = db.prepare("SELECT level FROM units WHERE id = ?").get(unitId) as { level: Level };
  const maxUntil = now + MAX_LEASE_HOURS[level] * HOUR_MS;
  const row: LeaseRow = {
    id: leaseId,
    unit_id: unitId,
    handle: input.handle,
    issued_at: now,
    expires_at: Math.min(now + TTL_MS, maxUntil),
    max_until: maxUntil,
    credit_weight: CREDIT_WEIGHT[level],
    model: input.agent.model,
    harness: input.agent.harness,
    status: "live",
  };
  db.prepare(
    `INSERT INTO leases (id, unit_id, handle, idem_key, issued_at, expires_at, max_until, credit_weight,
       model, harness, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'live')`,
  ).run(
    row.id,
    unitId,
    input.handle,
    input.idempotencyKey,
    now,
    row.expires_at,
    maxUntil,
    row.credit_weight,
    row.model,
    row.harness,
  );
  setUnitState(db, unitId, "leased");
  return row;
}

export function nextLease(db: DatabaseSync, input: NextInput, now: number, leaseId: string): NextResponse {
  const { handle, idempotencyKey, request } = input;
  const replay = db
    .prepare("SELECT * FROM leases WHERE handle = ? AND idem_key = ? AND status = 'live'")
    .get(handle, idempotencyKey) as LeaseRow | undefined;
  if (replay !== undefined) return leased(db, replay, now);
  const until = handleCooldownUntil(db, handle, now);
  if (until !== null) return noLease("cooldown", Math.ceil((until - now) / 1000));
  const live = liveLeases(db, handle).length;
  if (live >= MAX_LIVE_LEASES) return noLease("concurrency_cap", BEAT_EVERY_S);
  if (live === 1 && request.another !== true) return noLease("concurrency_cap", BEAT_EVERY_S);
  const unitId = pickUnit(db, handle, now, request);
  if (unitId === null) return noLease("no_units", BEAT_EVERY_S);
  return leased(db, issue(db, input, unitId, now, leaseId), now);
}
