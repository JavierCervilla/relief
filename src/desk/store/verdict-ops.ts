/**
 * The poller's side of the store (RELE-12): which submissions wait for J4-J5, and recording what a
 * pass decided. The forge and CI are awaited outside the store; each record is its own transaction,
 * and a submission that already has its verdict (another pass won the race) is left alone.
 */

import type { DatabaseSync } from "node:sqlite";

import type { Judgement, PendingVerdict } from "./desk-store.js";
import { readUnit } from "./lease-rows.js";
import { reopenOrphans } from "./lease-rules.js";
import { rowById, type SubmissionRow } from "./submit-ops.js";
import { isChore } from "../unit.js";
import { settleAccepted, settleFault, settleRejected } from "./verdict-rules.js";

const j5Passed = (j: Judgement): boolean => j.steps.some((s) => s.step === "J5" && s.status === "pass");

/** J4-J5 green: J5 passed and the submission waits for J6 (RELE-13), not for this poller. */
export const J5_PASSED = `EXISTS (SELECT 1 FROM json_each(s.steps)
  WHERE json_extract(value, '$.step') = 'J5' AND json_extract(value, '$.status') = 'pass')`;

interface PendingRow {
  id: string;
  handle: string;
  pr_url: string;
  head_sha: string;
  judged_at: number;
  unit_id: string;
}

export function pendingVerdictsOp(db: DatabaseSync): PendingVerdict[] {
  const rows = db
    .prepare(
      `SELECT s.id, s.handle, s.pr_url, s.head_sha, s.judged_at, l.unit_id
       FROM submissions s JOIN leases l ON l.id = s.lease_id AND l.handle = s.handle
       WHERE s.judged = 1 AND s.verdict IS NULL AND NOT ${J5_PASSED}
       ORDER BY s.judged_at, s.rowid`,
    )
    .all() as unknown as PendingRow[];
  return rows.flatMap((r) => {
    const unit = readUnit(db, r.unit_id);
    if (unit === null) return [];
    return [{ id: r.id, handle: r.handle, pr_url: r.pr_url, head_sha: r.head_sha, unit, judgedAt: r.judged_at }];
  });
}

/** Whether the lease's unit is a chore. */
function choreOf(db: DatabaseSync, leaseId: string): boolean {
  const lease = db.prepare("SELECT unit_id FROM leases WHERE id = ?").get(leaseId) as { unit_id: string } | undefined;
  const unit = lease === undefined ? null : readUnit(db, lease.unit_id);
  return unit !== null && isChore(unit);
}

function stillPending(db: DatabaseSync, row: SubmissionRow): boolean {
  if (row.judged !== 1 || row.verdict !== null) return false;
  return db.prepare(`SELECT 1 AS x FROM submissions s WHERE s.id = ? AND ${J5_PASSED}`).get(row.id) === undefined;
}

/**
 * Writes the pass's judgement on a submission that still waits for J4-J5, then lets the verdict
 * release the unit: back to its live lease or, with no live lease, to `open` (`reopenOrphans`), in
 * this same transaction. J4-J5 green writes the steps, keeps the unit `submitted` and starts J6's
 * clock (`j6_since`). A chore's ACCEPTED (RELE-82) is written here, as J6 never runs on it: it
 * accepts the unit like J6's would, and queues no merge (a person reads the criteria first). It
 * throws on any other unit's submission.
 */
export function recordVerdictOp(db: DatabaseSync, id: string, judgement: Judgement, now: number): void {
  const row = rowById(db, id);
  if (row === undefined || !stillPending(db, row)) return;
  if (judgement.verdict === "ACCEPTED" && !choreOf(db, row.lease_id)) throw new Error("only a chore is ACCEPTED without J6");
  db.prepare("UPDATE submissions SET verdict = ?, reason = ?, steps = ? WHERE id = ?").run(
    judgement.verdict,
    judgement.reason,
    JSON.stringify(judgement.steps),
    id,
  );
  if (judgement.verdict === null && j5Passed(judgement)) db.prepare("UPDATE submissions SET j6_since = ? WHERE id = ?").run(now, id);
  if (judgement.verdict === "ACCEPTED") settleAccepted(db, row, now);
  else if (judgement.verdict === "REJECTED") settleRejected(db, row, now);
  else if (judgement.verdict === "FAULT") settleFault(db, row, now);
  reopenOrphans(db);
}
