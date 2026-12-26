/**
 * J6's side of the store (RELE-13): which submissions wait for the adversarial pass, its delivery,
 * and recording what J6 decided. A submission waits for J6 while J5 passed and it has no verdict;
 * the forge, CI and git are awaited outside the store, and each record re-checks that state in its
 * own transaction.
 */

import type { DatabaseSync } from "node:sqlite";

import { CHORE_SKIPS, MAX_ADVERSARIAL_PENDING, MAX_KEPT_REPROS } from "../protocol.js";
import {
  ADVERSARY_DELIVERY_MS,
  reproBranch,
  type AdversarialPending,
  type AdversarialReading,
  type AdversarialTarget,
  type DeliverInput,
  type DeliverResult,
  type Judgement,
  type KeptRepro,
  type PendingAdversarial,
  type ReproDecision,
  type ReproStatus,
  type SentDelivery,
  type StoredRepro,
  type UnitRepro,
} from "./desk-store.js";
import { leaseIsChore, readUnit, refuseOffLane } from "./lease-rows.js";
import { reopenOrphans } from "./lease-rules.js";
import { queueMergeOp } from "./merge-ops.js";
import { rowById, type SubmissionRow } from "./submit-ops.js";
import { J5_PASSED } from "./verdict-ops.js";
import { settleAccepted, settleFault, settleRejected } from "./verdict-rules.js";

const iso = (ms: number): string => new Date(ms).toISOString();

interface WaitingRow {
  id: string;
  handle: string;
  pr_url: string;
  head_sha: string;
  j6_since: number;
  unit_id: string;
}

const WAITING_ROWS = `SELECT s.id, s.handle, s.pr_url, s.head_sha, s.j6_since, l.unit_id
  FROM submissions s JOIN leases l ON l.id = s.lease_id AND l.handle = s.handle
  WHERE s.judged = 1 AND s.verdict IS NULL AND ${J5_PASSED}`;

/** One condition for every read of a unit's ratchet: what the agent reads is what J6 runs. */
const KEPT = "WHERE unit_id = ? AND status = 'kept' ORDER BY rowid";

/** The unit's ratchet: its kept repros, oldest first. */
function keptOf(db: DatabaseSync, unitId: string): KeptRepro[] {
  return db
    .prepare(`SELECT id, path, test_id, blob_id, submission_id FROM repros ${KEPT}`)
    .all(unitId) as unknown as KeptRepro[];
}

/** The unit's ratchet as its next agent reads it. */
export function keptReprosOp(db: DatabaseSync, unitId: string): UnitRepro[] {
  return db
    .prepare(`SELECT path, test_id, class, claim, blob_id, submission_id FROM repros ${KEPT}`)
    .all(unitId) as unknown as UnitRepro[];
}

/**
 * The ratchet a delivered submission is judged against: the kept repros its delivery was checked
 * against (RELE-30). A repro kept after the delivery (a person's sustain, another submission's
 * break) binds the deliveries that come after it, never one already checked without it. A delivery
 * older than store v8 recorded none: the unit's ratchet as it is.
 */
function ratchetOf(db: DatabaseSync, unitId: string, submissionId: string): KeptRepro[] {
  const row = db.prepare("SELECT ratchet FROM repro_deliveries WHERE submission_id = ?").get(submissionId) as
    | { ratchet: string | null }
    | undefined;
  const kept = keptOf(db, unitId);
  if (row?.ratchet === null || row?.ratchet === undefined) return kept;
  const checked = new Set(JSON.parse(row.ratchet) as string[]);
  return kept.filter((k) => checked.has(k.id));
}

function waitingRow(db: DatabaseSync, id: string): WaitingRow | undefined {
  return db.prepare(`${WAITING_ROWS} AND s.id = ?`).get(id) as WaitingRow | undefined;
}

/**
 * The J6 queue the adversary reads. A chore never enters it (RELE-84), even one at rest with a
 * green J5 and no verdict (a row from before RELE-84 or written by hand): it is left out by its
 * unit's kind, so no row is migrated. Nor is the submission of a withdrawn unit offered: a person
 * took that unit out, so nobody is asked to attack it. Nor one whose unit's ratchet is over
 * MAX_KEPT_REPROS: the answer cannot carry it, and it must not cost the others theirs.
 */
export function adversarialPendingOp(
  db: DatabaseSync,
  adversary: string,
  now: number,
  own: readonly string[] = [],
): AdversarialPending {
  const rows = db
    .prepare(
      `${WAITING_ROWS} AND s.handle != $adversary AND s.j6_since + $window > $now
         AND NOT EXISTS (SELECT 1 FROM repro_deliveries d WHERE d.submission_id = s.id)
         AND NOT EXISTS (SELECT 1 FROM units u WHERE u.id = l.unit_id AND (u.kind = 'chore' OR u.state = 'withdrawn'))
         AND (SELECT COUNT(*) FROM repros k WHERE k.unit_id = l.unit_id AND k.status = 'kept') <= $maxKept
         AND s.handle NOT IN (SELECT value FROM json_each($own))
       ORDER BY s.j6_since, s.rowid LIMIT $limit`,
    )
    .all({ adversary, own: JSON.stringify(own), maxKept: MAX_KEPT_REPROS, window: ADVERSARY_DELIVERY_MS, now, limit: MAX_ADVERSARIAL_PENDING }) as unknown as WaitingRow[];
  const pending = rows.flatMap((r) => {
    const unit = readUnit(db, r.unit_id);
    if (unit === null) return [];
    const kept = keptOf(db, r.unit_id).map((k) => ({
      path: k.path,
      test_id: k.test_id,
      blob_id: k.blob_id,
      branch: reproBranch(k.submission_id),
    }));
    const deliverBy = iso(r.j6_since + ADVERSARY_DELIVERY_MS);
    const { id, pr_url, head_sha } = r;
    return [{ submission_id: id, unit_id: unit.id, pr_url, head_sha, unit_commit: unit.unit_commit, deliver_by: deliverBy, branch: reproBranch(id), kept }];
  });
  return { pending };
}

/** The unit of the submission's own lease, whatever the submission's state. */
function unitOf(db: DatabaseSync, id: string): string | undefined {
  const row = db
    .prepare("SELECT l.unit_id FROM submissions s JOIN leases l ON l.id = s.lease_id AND l.handle = s.handle WHERE s.id = ?")
    .get(id) as { unit_id: string } | undefined;
  return row?.unit_id;
}

export function adversarialTargetOp(db: DatabaseSync, id: string, sent?: SentDelivery): AdversarialTarget | null {
  const row = rowById(db, id);
  if (row === undefined) return null;
  const unitId = unitOf(db, id);
  const kept = unitId === undefined ? [] : keptOf(db, unitId);
  const target = { id, handle: row.handle, head_sha: row.head_sha, kept };
  const stored = deliveryOf(db, id);
  const repeated = sent !== undefined && stored !== undefined && sent.delivery.head_sha === row.head_sha && sameDelivery(db, stored, sent);
  return repeated ? { ...target, repeated } : target;
}

const ratchetKey = (repros: ReadonlyArray<{ path: string; blob_id: string }>): string =>
  JSON.stringify(repros.map((r) => [r.path, r.blob_id]).sort());

interface DeliveryRow {
  adversary: string;
  repro_commit: string | null;
}

function deliveryOf(db: DatabaseSync, id: string): DeliveryRow | undefined {
  return db.prepare("SELECT adversary, repro_commit FROM repro_deliveries WHERE submission_id = ?").get(id) as
    | DeliveryRow
    | undefined;
}

/** The new repros of a delivery, in a form two deliveries compare by. */
function reproKey(repros: ReadonlyArray<{ path: string; test_id: string; class: string; claim: string }>): string {
  const sorted = [...repros].sort((a, b) => (a.path < b.path ? -1 : 1));
  return JSON.stringify(sorted.map((r) => [r.path, r.test_id, r.class, r.claim]));
}

function sameDelivery(db: DatabaseSync, stored: DeliveryRow, input: SentDelivery): boolean {
  const { delivery } = input;
  if (stored.adversary !== input.adversary || stored.repro_commit !== delivery.repro_commit) return false;
  const repros = db
    .prepare("SELECT path, test_id, class, claim FROM repros WHERE submission_id = ?")
    .all(delivery.submission_id) as Array<{ path: string; test_id: string; class: string; claim: string }>;
  return reproKey(repros) === reproKey(delivery.repros);
}

/** One delivery per submission: the first valid one wins, the same one again is answered the same. */
export function deliverOp(db: DatabaseSync, input: DeliverInput, now: number, newId: () => string): DeliverResult {
  const { delivery } = input;
  const stored = deliveryOf(db, delivery.submission_id);
  if (stored !== undefined) return sameDelivery(db, stored, input) ? "repeated" : { error: "different" };
  const row = waitingRow(db, delivery.submission_id);
  if (row === undefined) return { error: "not_waiting" };
  if (now >= row.j6_since + ADVERSARY_DELIVERY_MS) return { error: "late" };
  // The handler checked repro_commit against the ratchet it read; it may have grown since (H4).
  const ratchet = keptOf(db, row.unit_id);
  if (ratchetKey(ratchet) !== ratchetKey(input.kept ?? [])) return { error: "ratchet_changed" };
  db.prepare(
    "INSERT INTO repro_deliveries (submission_id, adversary, repro_commit, delivered_at, ratchet) VALUES (?, ?, ?, ?, ?)",
  ).run(row.id, input.adversary, delivery.repro_commit, now, JSON.stringify(ratchet.map((k) => k.id)));
  const insert = db.prepare(
    `INSERT INTO repros (id, unit_id, submission_id, path, test_id, class, claim, blob_id, status)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
  );
  for (const r of delivery.repros) {
    const blob = input.blobs[r.path];
    if (blob === undefined) throw new Error("a repro without its blob id");
    insert.run(newId(), row.unit_id, row.id, r.path, r.test_id, r.class, r.claim, blob);
  }
  return "recorded";
}

function reprosOf(db: DatabaseSync, id: string): StoredRepro[] {
  return db
    .prepare("SELECT id, path, test_id, class, status FROM repros WHERE submission_id = ? ORDER BY rowid")
    .all(id) as unknown as StoredRepro[];
}

export function pendingAdversarialOp(db: DatabaseSync): PendingAdversarial[] {
  const rows = db.prepare(`${WAITING_ROWS} ORDER BY s.j6_since, s.rowid`).all() as unknown as WaitingRow[];
  return rows.flatMap((r) => {
    const unit = readUnit(db, r.unit_id);
    if (unit === null) return [];
    const stored = deliveryOf(db, r.id);
    const delivery = stored === undefined ? null : { ...stored, repros: reprosOf(db, r.id) };
    const { id, handle, pr_url, head_sha } = r;
    return [{ id, handle, pr_url, head_sha, unit, j6Since: r.j6_since, delivery, kept: ratchetOf(db, r.unit_id, r.id) }];
  });
}

export const hasDispute = (db: DatabaseSync, id: string): boolean =>
  db.prepare("SELECT 1 AS x FROM repros WHERE submission_id = ? AND status = 'disputed'").get(id) !== undefined;

/**
 * Whether this judgement may be written on a submission that waits for J6. Nothing is written over
 * an open dispute: it waits for a person, and a pass that read the submission before the dispute
 * (its deadline, say) must not close it (H3). Except a new head (I8, REJECTED lease_invalid): the
 * dispute is about a head the pull request no longer has, so the submission ends as JOIN says and its
 * disputed repros stay disputed for a person.
 */
function admissible(db: DatabaseSync, id: string, judgement: Judgement): boolean {
  const fromDelivery = judgement.verdict === "ACCEPTED" || judgement.verdict === null || judgement.reason === "adversarial_break";
  if (fromDelivery && deliveryOf(db, id) === undefined) return false;
  return judgement.reason === "lease_invalid" || !hasDispute(db, id);
}

const statusKey = (repros: AdversarialReading["repros"]): string =>
  JSON.stringify(repros.map((r) => [r.id, r.status]).sort());

/**
 * Whether the submission is still as the pass read it: the same J6 clock (a person's decision on the
 * last dispute restarts it) and every repro of the delivery in the status it had. A judgement
 * computed on another reading, a deadline counted from an old clock say, is not written (RELE-30).
 */
function unchanged(db: DatabaseSync, row: WaitingRow, seen: AdversarialReading): boolean {
  if (row.j6_since !== seen.j6Since) return false;
  const now = db.prepare("SELECT id, status FROM repros WHERE submission_id = ?").all(row.id) as Array<{ id: string; status: ReproStatus }>;
  return statusKey(now) === statusKey(seen.repros);
}

function settle(db: DatabaseSync, row: SubmissionRow, judgement: Judgement, now: number): void {
  if (judgement.verdict === "ACCEPTED") settleAccepted(db, row, now);
  else if (judgement.verdict === "REJECTED") settleRejected(db, row, now);
  else if (judgement.verdict === "FAULT") settleFault(db, row, now);
}

/**
 * A chore never gets J6 (RELE-82), even one at rest in the J6 queue from before RELE-84. When the
 * pass decided at J6 (an ACCEPTED, a break, a lost runner), its green J5 is its ACCEPTED on the steps
 * it already has. When it decided before J6 (the head moved: lease_invalid at J1), that verdict
 * stands, on the chore's lane. Either way no repro is decided and no merge is queued, and the chore
 * leaves the queue instead of waiting there for good.
 */
function recordChoreAtRest(db: DatabaseSync, row: SubmissionRow, judgement: Judgement, now: number): void {
  const beforeJ6 = judgement.steps.some((s) => s.step !== "J6" && s.status === "fail");
  const steps = beforeJ6 ? judgement.steps : (JSON.parse(row.steps) as Judgement["steps"]);
  const lane = steps.map((s) => ((CHORE_SKIPS as readonly string[]).includes(s.step) ? { step: s.step, status: "not_applicable" as const } : s));
  const decided: Judgement = beforeJ6 ? { ...judgement, steps: lane } : { verdict: "ACCEPTED", reason: null, steps: lane };
  db.prepare("UPDATE submissions SET verdict = ?, reason = ?, steps = ? WHERE id = ?").run(
    decided.verdict,
    decided.reason,
    JSON.stringify(decided.steps),
    row.id,
  );
  settle(db, row, decided, now);
  reopenOrphans(db);
}

/**
 * Writes J6's judgement and the decision on each pending repro of the submission, then lets the
 * verdict move the lease and the unit, in this one transaction. A repro kept by an
 * `adversarial_break` joins the unit's ratchet here; a disputed one keeps the runs J6 read (RELE-30).
 * Nothing is written when the submission changed since the pass read it (`unchanged`). With
 * `queueMerge` (auto_merge on, RELE-63), an ACCEPTED written here queues its merge in the same
 * transaction.
 */
export function recordAdversarialOp(
  db: DatabaseSync,
  id: string,
  judgement: Judgement,
  repros: readonly ReproDecision[],
  seen: AdversarialReading,
  now: number,
  queueMerge = false,
): void {
  const row = rowById(db, id);
  const waiting = waitingRow(db, id);
  if (row === undefined || waiting === undefined || !unchanged(db, waiting, seen) || !admissible(db, id, judgement)) return;
  if (leaseIsChore(db, row.lease_id)) return recordChoreAtRest(db, row, judgement, now);
  refuseOffLane(db, row.lease_id, judgement);
  db.prepare("UPDATE submissions SET verdict = ?, reason = ?, steps = ? WHERE id = ?").run(
    judgement.verdict,
    judgement.reason,
    JSON.stringify(judgement.steps),
    id,
  );
  const decide = db.prepare(
    "UPDATE repros SET status = ?, decided_at = ?, runs = ? WHERE id = ? AND submission_id = ? AND status = 'pending'",
  );
  for (const r of repros) decide.run(r.status, now, r.runs === undefined ? null : JSON.stringify(r.runs), r.id, id);
  settle(db, row, judgement, now);
  if (queueMerge && judgement.verdict === "ACCEPTED") queueMergeOp(db, id, now);
  reopenOrphans(db);
}
