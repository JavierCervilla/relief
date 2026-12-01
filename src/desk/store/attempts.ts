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

export function recordAttempt(db: DatabaseSync, unitId: string, attempt: FailedAttempt): void {
  const unit = readUnit(db, unitId);
  if (unit === null) throw new Error(`attempt on a missing unit ${unitId}`);
  const attempts = [...unit.failed_attempts, FailedAttemptSchema.parse(attempt)].slice(-MAX_ATTEMPTS);
  db.prepare("UPDATE units SET body = json_set(body, '$.failed_attempts', json(?)) WHERE id = ?").run(
    JSON.stringify(attempts),
    unitId,
  );
}
