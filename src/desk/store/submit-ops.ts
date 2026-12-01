/**
 * Submissions (design doc RELE-4 §2, §3): `submit` stores one bound to its lease, the judge records
 * J1-J3 on it, and its sender reads it back. The lease rules stay in `lease-ops.ts`: a submission
 * only reads whether its lease is the sender's and live.
 */

import type { DatabaseSync } from "node:sqlite";

import { JudgeStepSchema } from "../protocol.js";
import type { Unit } from "../unit.js";
import {
  MAX_SUBMISSIONS,
  type Judgement,
  type SubmissionCase,
  type SubmissionResponse,
  type SubmitInput,
  type SubmitResult,
} from "./desk-store.js";
import { ownLease, readUnit, setUnitState, unitState } from "./lease-rows.js";
import { resetStreak } from "./lease-rules.js";

interface SubmissionRow {
  id: string;
  lease_id: string;
  handle: string;
  pr_url: string;
  head_sha: string;
  judged: number;
  verdict: SubmissionResponse["verdict"];
  reason: SubmissionResponse["reason"];
  steps: string;
}

/** A new submission: every step pending. */
const PENDING_STEPS = JSON.stringify(JudgeStepSchema.options.map((step) => ({ step, status: "pending" })));
const DAY_MS = 86_400_000;
/** The window of `status.precision` (design §6). */
export const PRECISION_WINDOW_DAYS = 30;

function rowById(db: DatabaseSync, id: string): SubmissionRow | undefined {
  return db.prepare("SELECT * FROM submissions WHERE id = ?").get(id) as SubmissionRow | undefined;
}

/**
 * Only a submission that passed J1 ties its pull request to its lease (`bound` = 1). J1 checked the
 * forge's author against the sender first, so nobody binds a pull request they did not open: no
 * one can lock someone else's pull request or lease by naming it.
 */
function prConflict(db: DatabaseSync, row: SubmissionRow): boolean {
  const hit = db
    .prepare(
      `SELECT 1 AS x FROM submissions WHERE id != $id AND bound = 1
         AND ((lease_id = $lease AND lower(pr_url) != lower($pr)) OR (lower(pr_url) = lower($pr) AND lease_id != $lease))`,
    )
    .get({ id: row.id, lease: row.lease_id, pr: row.pr_url });
  return hit !== undefined;
}

/**
 * The lease's unit when the lease is the sender's and live, moved to `submitted`; else null. A
 * submission is the end of an attempt that did not lapse, so it breaks the I14 streak.
 */
function holdUnit(db: DatabaseSync, row: SubmissionRow): Unit | null {
  const lease = ownLease(db, row.handle, row.lease_id);
  if (lease?.status !== "live") return null;
  setUnitState(db, lease.unit_id, "submitted");
  resetStreak(db, row.handle);
  return readUnit(db, lease.unit_id);
}

/**
 * The submission's case for the judge. `prConflict` is read now, so a submission after a bound one
 * is refused at once; two in flight together are settled when J1 is recorded (`bindOrRefuse`).
 */
function caseOf(db: DatabaseSync, row: SubmissionRow, unit: Unit | null): SubmissionCase {
  const { id, handle, lease_id, pr_url, head_sha } = row;
  return { id, handle, lease_id, pr_url, head_sha, unit, prConflict: prConflict(db, row) };
}

/** The same key again: the same submission, judged again while J1-J3 are not recorded on it. */
function repeat(db: DatabaseSync, row: SubmissionRow, input: SubmitInput): SubmitResult {
  const { lease_id, pr_url, head_sha } = input.request;
  if (row.lease_id !== lease_id || row.pr_url !== pr_url || row.head_sha !== head_sha) return { error: "key_reused" };
  if (row.judged === 1) return { submission: caseOf(db, row, null), judged: true };
  return { submission: caseOf(db, row, holdUnit(db, row)), judged: false };
}

export function submitOp(db: DatabaseSync, input: SubmitInput, now: number, id: string): SubmitResult {
  const { handle, idempotencyKey, request } = input;
  const same = db.prepare("SELECT * FROM submissions WHERE handle = ? AND idem_key = ?").get(handle, idempotencyKey);
  if (same !== undefined) return repeat(db, same as unknown as SubmissionRow, input);
  const mine = db
    .prepare("SELECT id, head_sha FROM submissions WHERE lease_id = ? AND handle = ?")
    .all(request.lease_id, handle) as Array<{ id: string; head_sha: string }>;
  if (mine.length >= MAX_SUBMISSIONS) return { error: "too_many" };
  const taken = mine.find((s) => s.head_sha === request.head_sha);
  if (taken !== undefined) return { error: "head_taken", submissionId: taken.id };
  db.prepare(
    `INSERT INTO submissions (id, lease_id, handle, idem_key, pr_url, head_sha, created_at, steps)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, request.lease_id, handle, idempotencyKey, request.pr_url, request.head_sha, now, PENDING_STEPS);
  const row = rowById(db, id) as SubmissionRow;
  return { submission: caseOf(db, row, holdUnit(db, row)), judged: false };
}

/**
 * A REJECTED gives the unit back to its live lease, unless another of its submissions is judging.
 * With no live lease (it lapsed while the judge worked) there is nothing to give back to: the lazy
 * expiry that opens this transaction already put the unit back in the queue (`reopenOrphans`).
 */
function giveBack(db: DatabaseSync, row: SubmissionRow): void {
  const lease = ownLease(db, row.handle, row.lease_id);
  if (lease?.status !== "live" || unitState(db, lease.unit_id) !== "submitted") return;
  const judging = db
    .prepare("SELECT 1 AS x FROM submissions WHERE lease_id = ? AND handle = ? AND id != ? AND verdict IS NULL")
    .get(row.lease_id, row.handle, row.id);
  if (judging === undefined) setUnitState(db, lease.unit_id, "leased");
}

/** J1 red, every later step skipped. */
function leaseInvalid(detail: string): Judgement {
  const steps = JudgeStepSchema.options.map((step): Judgement["steps"][number] =>
    step === "J1" ? { step, status: "fail", detail } : { step, status: "skipped" },
  );
  return { verdict: "REJECTED", reason: "lease_invalid", steps };
}

/**
 * J1 passed out of the store's sight (the judge awaited the forge), so it is settled here, in the
 * transaction that records it: the lease must still be the sender's and live, and no other
 * submission may have been bound since to this lease with another pull request, or to this pull
 * request on another lease. The first to record wins; the other is lease_invalid. Bindings only come
 * from J1 passes, which need the sender to be the pull request's author: authorship decides.
 */
function bindOrRefuse(db: DatabaseSync, row: SubmissionRow, judgement: Judgement): Judgement {
  if (judgement.steps[0]?.status !== "pass") return judgement;
  if (ownLease(db, row.handle, row.lease_id)?.status !== "live") {
    return leaseInvalid("the lease lapsed or ended while the judge worked");
  }
  if (prConflict(db, row)) return leaseInvalid("one pull request per lease: the lease or the pull request is bound to another");
  return judgement;
}

export function recordJudgementOp(db: DatabaseSync, id: string, proposed: Judgement): void {
  const row = rowById(db, id);
  if (row === undefined || row.judged === 1) return;
  const judgement = bindOrRefuse(db, row, proposed);
  const bound = judgement.steps[0]?.status === "pass" ? 1 : 0;
  db.prepare("UPDATE submissions SET judged = 1, bound = ?, verdict = ?, reason = ?, steps = ? WHERE id = ?").run(
    bound,
    judgement.verdict,
    judgement.reason,
    JSON.stringify(judgement.steps),
    id,
  );
  if (judgement.verdict === "REJECTED") giveBack(db, row);
  else if (judgement.verdict === null) holdForVerdict(db, row);
}

/**
 * The one point where a judging unit is fixed in place (H7): once J1-J3 pass, the unit is
 * `submitted` whatever happened to it while the judge awaited the forge (a lapse and a revive leave
 * it `leased`). From here `JUDGING_UNITS` keeps it there: `reopenOrphans` and a release skip it, the
 * lazy expiry only reopens `leased` units, and a beat keeps a `submitted` unit `submitted`.
 * `bindOrRefuse` already checked that the lease is live, so its unit is this one.
 */
function holdForVerdict(db: DatabaseSync, row: SubmissionRow): void {
  const lease = ownLease(db, row.handle, row.lease_id);
  if (lease !== undefined) setUnitState(db, lease.unit_id, "submitted");
}

export function readSubmission(db: DatabaseSync, handle: string, id: string): SubmissionResponse | null {
  const row = rowById(db, id);
  if (row?.handle !== handle) return null;
  const steps = JSON.parse(row.steps) as SubmissionResponse["steps"];
  return { verdict: row.verdict, reason: row.reason, steps, head_sha: row.head_sha };
}

/** `status.precision`: the sender's verdicts of the last 30 days. */
export function precisionOf(db: DatabaseSync, handle: string, now: number): { accepted: number; rejected: number } {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(verdict = 'ACCEPTED'), 0) AS accepted, COALESCE(SUM(verdict = 'REJECTED'), 0) AS rejected
       FROM submissions WHERE handle = ? AND created_at > ?`,
    )
    .get(handle, now - PRECISION_WINDOW_DAYS * DAY_MS) as { accepted: number; rejected: number };
  return { accepted: row.accepted, rejected: row.rejected };
}
