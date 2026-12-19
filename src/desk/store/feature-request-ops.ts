/**
 * Feature requests in the store (RELE-71): each operation runs inside the caller's transaction, so
 * the queue is counted and the request written under the same write lock. Times are epoch ms here
 * and ISO strings on the way out.
 */

import type { DatabaseSync } from "node:sqlite";

import {
  FeatureRequestSchema,
  type FeatureRequest,
  type FeatureRequestState,
  MAX_FEATURE_REQUESTS_LIST,
} from "../feature-request-protocol.js";
import type { FeatureRequestInput, FeatureRequestMark, FeatureRequestQuery, FeatureRequestResult } from "./desk-store.js";
import { repoSlug } from "./publish-ops.js";

const MAX_SEQ = 999_999;

interface Row {
  id: string;
  handle: string;
  scope: string;
  title: string;
  problem: string;
  tried: string | null;
  unit_id: string | null;
  created_at: number;
  state: string;
  decided_by: string | null;
  decided_at: number | null;
  reason: string | null;
}

const COLUMNS = "id, handle, scope, title, problem, tried, unit_id, created_at, state, decided_by, decided_at, reason";

/** The row as the contract reads it: a row the contract refuses throws, it is never sent. */
function toRequest(row: Row): FeatureRequest {
  const { decided_by, decided_at, reason, created_at, ...rest } = row;
  const decision =
    decided_by === null || decided_at === null || reason === null
      ? null
      : { by: decided_by, at: new Date(decided_at).toISOString(), reason };
  return FeatureRequestSchema.parse({ ...rest, created_at: new Date(created_at).toISOString(), decision });
}

/** `FR-<slug>-NNNN`, one past the highest number already used with that prefix. */
function nextId(db: DatabaseSync, repo: string): string {
  const prefix = `FR-${repoSlug(repo)}-`;
  const ids = db.prepare("SELECT id FROM feature_requests WHERE substr(id, 1, ?) = ?").all(prefix.length, prefix) as Array<{
    id: string;
  }>;
  const own = new RegExp(`^${prefix}(\\d{4,6})$`);
  const highest = ids.reduce((max, { id }) => Math.max(max, Number(own.exec(id)?.[1] ?? 0)), 0);
  if (highest >= MAX_SEQ) throw new RangeError(`no feature request number left for ${prefix}`);
  return `${prefix}${String(highest + 1).padStart(4, "0")}`;
}

/** The handle's requests still waiting for a person. */
function openCount(db: DatabaseSync, handle: string): number {
  const row = db.prepare("SELECT COUNT(*) AS n FROM feature_requests WHERE handle = ? AND state = 'open'").get(handle) as {
    n: number;
  };
  return row.n;
}

const unitExists = (db: DatabaseSync, id: string): boolean =>
  db.prepare("SELECT 1 AS x FROM units WHERE id = ?").get(id) !== undefined;

export function featureRequestOp(db: DatabaseSync, input: FeatureRequestInput, maxOpen: number, now: number): FeatureRequestResult {
  const { body } = input;
  if (openCount(db, input.handle) >= maxOpen) return { error: "queue_full" };
  if (body.unit_id !== undefined && !unitExists(db, body.unit_id)) return { error: "invalid_unit" };
  const id = nextId(db, input.repo);
  db.prepare(
    `INSERT INTO feature_requests (id, handle, scope, title, problem, tried, unit_id, created_at, state)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open')`,
  ).run(id, input.handle, input.scope, body.title, body.problem, body.tried ?? null, body.unit_id ?? null, now);
  return { request: readFeatureRequest(db, id) as FeatureRequest };
}

export function readFeatureRequest(db: DatabaseSync, id: string): FeatureRequest | null {
  const row = db.prepare(`SELECT ${COLUMNS} FROM feature_requests WHERE id = ?`).get(id) as Row | undefined;
  return row === undefined ? null : toRequest(row);
}

/** Newest first, by handle and by state when given. */
export function featureRequestsOp(db: DatabaseSync, query: FeatureRequestQuery): FeatureRequest[] {
  // shortcut(until 2027-03-31 RELE-71): the newest 200 only, no cursor; page it once a handle or the
  // desk holds more than 200 requests a person or an agent needs to read back.
  const rows = db
    .prepare(
      `SELECT ${COLUMNS} FROM feature_requests
       WHERE (? IS NULL OR handle = ?) AND (? IS NULL OR state = ?)
       ORDER BY seq DESC LIMIT ?`,
    )
    .all(query.handle ?? null, query.handle ?? null, query.state ?? null, query.state ?? null, MAX_FEATURE_REQUESTS_LIST) as unknown as Row[];
  return rows.map(toRequest);
}

/** A person's mark, over whatever mark it had; null when there is no such request. */
export function decideFeatureRequestOp(db: DatabaseSync, id: string, mark: FeatureRequestMark, now: number): FeatureRequest | null {
  const state: Exclude<FeatureRequestState, "open"> = mark.state;
  db.prepare("UPDATE feature_requests SET state = ?, decided_by = ?, decided_at = ?, reason = ? WHERE id = ?").run(
    state,
    mark.by,
    now,
    mark.reason,
    id,
  );
  return readFeatureRequest(db, id);
}
