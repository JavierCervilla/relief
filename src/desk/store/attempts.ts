/**
 * `failed_attempts` (design §3, f4decomp): every attempt that ends without a submission leaves its
 * trace on the unit, so the next agent that takes it reads what was tried. A release carries the
 * agent's structured giveup; a lapse is recorded as `expired` with nothing to say.
 */

import type { DatabaseSync } from "node:sqlite";

import type { z } from "zod";

import { FailedAttemptSchema } from "../unit.js";
import { readUnit } from "./lease-rows.js";

export type FailedAttempt = z.infer<typeof FailedAttemptSchema>;

/** The unit schema's cap. Past it the oldest attempts go: the recent ones say most about today. */
export const MAX_ATTEMPTS = 50;

/**
 * Appends `attempt`, replacing any earlier one of the same handle: one handle holds one entry, its
 * latest, so it cannot push everyone else out of the 50 by releasing over and over (seguridad).
 * Appending keeps time order with no sort: a lapse is dated at its expiry, but every operation on
 * the unit runs the lazy expiry first, so nothing on that unit is recorded between the two.
 */
export function recordAttempt(db: DatabaseSync, unitId: string, attempt: FailedAttempt): void {
  const unit = readUnit(db, unitId);
  if (unit === null) throw new Error(`attempt on a missing unit ${unitId}`);
  const checked = FailedAttemptSchema.parse(attempt);
  const others = unit.failed_attempts.filter((t) => t.handle !== checked.handle);
  const attempts = [...others, checked].slice(-MAX_ATTEMPTS);
  db.prepare("UPDATE units SET body = json_set(body, '$.failed_attempts', json(?)) WHERE id = ?").run(
    JSON.stringify(attempts),
    unitId,
  );
}
