/**
 * The desk's merges (RELE-63): queued in the transaction that records ACCEPTED, read by the judge's
 * pass, and settled once with what the forge did. Never a merge of a submission that is not
 * ACCEPTED, and never an outcome over one already written.
 */

import type { DatabaseSync } from "node:sqlite";

import type { MergeOutcome } from "../ports.js";

/** An ACCEPTED submission whose merge the desk still has to try. */
export interface PendingMerge {
  id: string;
  prUrl: string;
  /** The head the judge accepted: the only commit the desk merges. */
  headSha: string;
  /** The unit's base: the diff the judge measured lands as measured only if it is on the default branch. */
  baseSha: string;
}

/** An `accepted` unit and the pull request of its ACCEPTED submission, at the head the judge accepted. */
export interface AcceptedUnit {
  unitId: string;
  prUrl: string;
  headSha: string;
}

/** At most this many merges per pass, oldest first: the rest wait for the next. */
const MERGES_PER_PASS = 20;

export function queueMergeOp(db: DatabaseSync, id: string, now: number): void {
  db.prepare("INSERT OR IGNORE INTO merges (submission_id, queued_at) VALUES (?, ?)").run(id, now);
}

export function pendingMergesOp(db: DatabaseSync): PendingMerge[] {
  const rows = db
    .prepare(
      `SELECT s.id AS id, s.pr_url AS prUrl, s.head_sha AS headSha,
              json_extract(u.body, '$.base_sha') AS baseSha FROM merges m
       JOIN submissions s ON s.id = m.submission_id
       JOIN leases l ON l.id = s.lease_id
       JOIN units u ON u.id = l.unit_id
       WHERE m.outcome IS NULL AND s.verdict = 'ACCEPTED'
       ORDER BY m.queued_at, s.id LIMIT ?`,
    )
    .all(MERGES_PER_PASS) as unknown as PendingMerge[];
  return rows.map((r) => ({ id: r.id, prUrl: r.prUrl, headSha: r.headSha, baseSha: r.baseSha }));
}

/** Writes the outcome of a queued merge, once: a settled merge, or one never queued, is left as it is. */
export function recordMergeOp(db: DatabaseSync, id: string, outcome: MergeOutcome, now: number, policySha?: string): void {
  const [result, sha] = outcome.merged ? ["merged", outcome.sha] : [outcome.reason, null];
  // RELE-73: the unit's kind and the policy the merge was tried under stay with it.
  const set = `UPDATE merges SET outcome = ?, merge_sha = ?, settled_at = ?, policy_sha = ?, kind = (SELECT u.kind FROM submissions s
     JOIN leases l ON l.id = s.lease_id JOIN units u ON u.id = l.unit_id WHERE s.id = merges.submission_id)`;
  db.prepare(set + " WHERE submission_id = ? AND outcome IS NULL").run(result, sha, now, policySha ?? null, id);
}

/** The `accepted` units, each with its ACCEPTED submission's pull request, oldest acceptance first. */
export function acceptedUnitsOp(db: DatabaseSync): AcceptedUnit[] {
  return db
    .prepare(
      `SELECT u.id AS unitId, s.pr_url AS prUrl, s.head_sha AS headSha FROM units u
       JOIN leases l ON l.unit_id = u.id
       JOIN submissions s ON s.lease_id = l.id AND s.verdict = 'ACCEPTED'
       WHERE u.state = 'accepted'
       ORDER BY s.rowid LIMIT ?`,
    )
    .all(MERGES_PER_PASS) as unknown as AcceptedUnit[];
}

/** `accepted → merged`, once: a unit in any other state is left as it is. */
export function recordUnitMergedOp(db: DatabaseSync, unitId: string): void {
  db.prepare("UPDATE units SET state = 'merged', body = json_set(body, '$.state', 'merged') WHERE id = ? AND state = 'accepted'").run(unitId);
}
