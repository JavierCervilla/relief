/**
 * `propose` and `publish` (design doc RELE-4 §2, §5): how a unit enters the desk and how it starts
 * circulating. A unit enters `proposed` and unapproved; only an approval carrying the unit's current
 * hash (I2) moves it on, to `approved`, and to `open` once every dep is `merged` (I1).
 */

import type { DatabaseSync } from "node:sqlite";

import { approvalHash } from "../approval-hash.js";
import { ApprovalSchema, CREDIT_WEIGHT, UnitSchema, type Unit } from "../unit.js";
import type { ProposeResult, PublishResult, UnitDraft } from "./desk-store.js";
import { readUnit, unitState } from "./lease-rows.js";

const MAX_SEQ = 999_999;

export function insertUnit(db: DatabaseSync, unit: Unit): void {
  db.prepare("INSERT INTO units (id, repo, level, kind, state, body) VALUES (?, ?, ?, ?, ?, ?)").run(
    unit.id,
    unit.repo,
    unit.level,
    unit.kind,
    unit.state,
    JSON.stringify(unit),
  );
}

/** I11: units of the repo waiting for a human (repos compare case-insensitively, as on GitHub). */
export function pendingCount(db: DatabaseSync, repo: string): number {
  const row = db
    .prepare("SELECT COUNT(*) AS n FROM units WHERE state = 'proposed' AND lower(repo) = lower(?)")
    .get(repo) as { n: number };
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

export function proposeUnit(db: DatabaseSync, draft: UnitDraft, maxPending: number): ProposeResult {
  if (pendingCount(db, draft.repo) >= maxPending) return { error: "queue_full" };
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
  insertUnit(db, parsed.data);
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

function decisionUsed(db: DatabaseSync, decisionRef: string): boolean {
  return db.prepare("SELECT 1 AS x FROM publications WHERE decision_ref = ?").get(decisionRef) !== undefined;
}

export function publishUnit(db: DatabaseSync, unitId: string, approval: unknown, now: number): PublishResult {
  const checked = ApprovalSchema.parse(approval);
  const unit = readUnit(db, unitId);
  if (unit === null) return { error: "not_found" };
  if (unit.state !== "proposed") return { error: "not_proposed" };
  if (checked.approved_hash !== approvalHash(unit)) return { error: "hash_mismatch" };
  if (Date.parse(checked.approved_at) > now) return { error: "approval_in_future" };
  if (decisionUsed(db, checked.decision_ref)) return { error: "approval_reused" };
  const approved = UnitSchema.parse({ ...unit, approval: checked, state: "approved" });
  db.prepare("UPDATE units SET state = 'approved', body = ? WHERE id = ?").run(JSON.stringify(approved), unitId);
  db.prepare("INSERT INTO publications (decision_ref, unit_id, approved_hash, at) VALUES (?, ?, ?, ?)").run(
    checked.decision_ref,
    unitId,
    checked.approved_hash,
    now,
  );
  promoteReady(db);
  return { published: true, state: unitState(db, unitId) === "open" ? "open" : "approved" };
}
