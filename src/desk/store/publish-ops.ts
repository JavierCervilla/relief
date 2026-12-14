/**
 * `propose` and `publish` (design doc RELE-4 §2, §5): how a unit enters the desk and how it starts
 * circulating. A unit enters `proposed` and unapproved; only a person who saw the unit's current
 * hash (I2) moves it on, to `approved`, and to `open` once every dep is `merged` (I1).
 */

import type { DatabaseSync } from "node:sqlite";

import { approvalHash } from "../approval-hash.js";
import { CREDIT_WEIGHT, UnitSchema, type Unit } from "../unit.js";
import { insertDecision } from "./decision-ops.js";
import type { ProposeResult, PublishResult, UnitDraft } from "./desk-store.js";
import { readUnit, unitState } from "./lease-rows.js";

/** A publisher already checked against the contract, with the id of the decision it will write. */
export interface CheckedPublisher {
  id: string;
  by: string;
  sub: string;
  approved_hash: string;
  note: string | null;
}

const MAX_SEQ = 999_999;

/** A new unit enters at `now` (epoch ms, the store's clock): its `proposed_at` and `state_since`. */
export function insertUnit(db: DatabaseSync, unit: Unit, now: number): void {
  db.prepare(
    `INSERT INTO units (id, repo, level, kind, state, body, proposed_at, state_since)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(unit.id, unit.repo, unit.level, unit.kind, unit.state, JSON.stringify(unit), now, now);
}

/**
 * I11: units of the repo one proposer has waiting for a human (RELE-52: the
 * queue is per proposer). Repos compare case-insensitively, as on GitHub;
 * the handle is stored in lower case.
 */
export function pendingCount(
  db: DatabaseSync,
  repo: string,
  handle: string,
): number {
  const row = db
    .prepare(
      `SELECT COUNT(*) AS n FROM units
       WHERE state = 'proposed' AND lower(repo) = lower(?)
       AND json_extract(body, '$.proposed_by.handle') = lower(?)`,
    )
    .get(repo, handle) as { n: number };
  return row.n;
}

/** `relief` for `owner/relief`: lower case, anything outside `[a-z0-9-]` becomes `-`. */
export function repoSlug(repo: string): string {
  const name = repo.slice(repo.indexOf("/") + 1).toLowerCase();
  const slug = name.replace(/[^a-z0-9-]/g, "-").replace(/^[^a-z0-9]+/, "").slice(0, 61);
  return slug.length > 0 ? slug : "repo";
}

/** `U-<slug>-NNNN`, one past the highest number already used with that prefix. */
export function nextUnitId(db: DatabaseSync, repo: string): string {
  const prefix = `U-${repoSlug(repo)}-`;
  const ids = db.prepare("SELECT id FROM units WHERE substr(id, 1, ?) = ?").all(prefix.length, prefix) as Array<{
    id: string;
  }>;
  const own = new RegExp(`^${prefix}(\\d{4,6})$`);
  const highest = ids.reduce((max, { id }) => Math.max(max, Number(own.exec(id)?.[1] ?? 0)), 0);
  if (highest >= MAX_SEQ) throw new RangeError(`no unit number left for ${prefix}`);
  return `${prefix}${String(highest + 1).padStart(4, "0")}`;
}

function issuePath(error: { issues: Array<{ path: PropertyKey[]; code: string }> }): string {
  const issue = error.issues[0];
  return issue === undefined ? "unknown" : `${issue.path.map(String).join(".")}: ${issue.code}`;
}

export function proposeUnit(db: DatabaseSync, draft: UnitDraft, maxPending: number, now: number): ProposeResult {
  const by = draft.proposed_by.handle;
  if (pendingCount(db, draft.repo, by) >= maxPending) return { error: "queue_full" };
  const id = nextUnitId(db, draft.repo);
  const parsed = UnitSchema.safeParse({
    ...draft,
    id,
    unit_branch: `relevo/units/${id}`,
    proposed_by: { ...draft.proposed_by, handle: draft.proposed_by.handle.toLowerCase() },
    failed_attempts: [],
    approval: null,
    credit_weight: CREDIT_WEIGHT[draft.level],
    state: "proposed",
  });
  if (!parsed.success) return { error: "invalid_unit", detail: issuePath(parsed.error) };
  insertUnit(db, parsed.data, now);
  return { unit: parsed.data, approvedHash: approvalHash(parsed.data) };
}

/** `approved → open` for every unit whose deps are all `merged`. Runs in every transaction. */
export function promoteReady(db: DatabaseSync): void {
  db.prepare(
    `UPDATE units SET state = 'open', body = json_set(body, '$.state', 'open')
     WHERE state = 'approved' AND NOT EXISTS (
       SELECT 1 FROM json_each(units.body, '$.deps') AS dep
       WHERE NOT EXISTS (SELECT 1 FROM units AS d WHERE d.id = dep.value AND d.state = 'merged'))`,
  ).run();
}

/**
 * Publishes as `publisher`: the `publish` decision first, then the unit's approval pointing at it,
 * in the caller's transaction, so a failure between them leaves neither. A refused publish writes
 * nothing. `approved_at` is the store's clock, never a date from outside.
 */
export function publishUnit(db: DatabaseSync, unitId: string, publisher: CheckedPublisher, now: number): PublishResult {
  const unit = readUnit(db, unitId);
  if (unit === null) return { error: "not_found" };
  if (unit.state !== "proposed") return { error: "not_proposed" };
  if (publisher.approved_hash !== approvalHash(unit)) return { error: "hash_mismatch" };
  const { id, by, sub, approved_hash, note } = publisher;
  const decision = { id, kind: "publish" as const, unit_id: unitId, repro_id: null, reason: null, at: now };
  insertDecision(db, { ...decision, by, sub, note, approved_hash });
  const approval = { decision_ref: id, approved_by: by, approved_at: new Date(now).toISOString(), approved_hash };
  const approved = UnitSchema.parse({ ...unit, approval, state: "approved" });
  db.prepare("UPDATE units SET state = 'approved', body = ? WHERE id = ?").run(JSON.stringify(approved), unitId);
  promoteReady(db);
  return { published: true, state: unitState(db, unitId) === "open" ? "open" : "approved" };
}
