/**
 * The desk's decision record (RELE-17): what a person decided, written once. The schema's triggers
 * refuse an UPDATE, a DELETE and an INSERT that reuses an existing id (REPLACE, upsert), so this
 * module only inserts new rows and reads (`sqlite-schema.ts` says what they cannot stop).
 */

import type { DatabaseSync } from "node:sqlite";

import type { z } from "zod";

import { DECISION_SCHEMA, MAX_DECISIONS_PAGE, type DecisionReasonSchema, type DecisionSchema } from "../protocol.js";
import type { DecisionCursor, DecisionKind, DecisionPage, DecisionQuery } from "./desk-store.js";

type Decision = z.infer<typeof DecisionSchema>;

export interface NewDecision {
  id: string;
  kind: DecisionKind;
  unit_id: string;
  repro_id: string | null;
  by: string;
  sub: string;
  note: string | null;
  reason: z.infer<typeof DecisionReasonSchema> | null;
  approved_hash: string | null;
  /** Epoch ms, the store's clock. */
  at: number;
}

export function insertDecision(db: DatabaseSync, d: NewDecision): void {
  db.prepare(
    `INSERT INTO decisions (id, kind, unit_id, repro_id, "by", sub, note, reason, approved_hash, at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(d.id, d.kind, d.unit_id, d.repro_id, d.by, d.sub, d.note, d.reason, d.approved_hash, d.at);
}

/** A page's cursor: the last decision it holds, so the next page starts strictly after it. */
export function encodeCursor(cursor: DecisionCursor): string {
  return Buffer.from(`${cursor.at}.${cursor.id}`).toString("base64url");
}

const CURSOR_TEXT = /^[A-Za-z0-9_-]{1,200}$/;
const DECISION_ID = /D-[0-9a-f]{32}/;

/**
 * The cursor of `encodeCursor`, or null for any text it could not have made. Re-encoding must give
 * the same text back: base64url decodes loosely, and two spellings of one cursor would not be opaque.
 * `id` is the shape of the ids it pages over: decisions by default, units for `GET /desk/v1/units`
 * (RELE-39), so one list's cursor is refused by the other.
 */
export function decodeCursor(text: string, id: RegExp = DECISION_ID): DecisionCursor | null {
  if (!CURSOR_TEXT.test(text)) return null;
  const body = new RegExp(`^(\\d{1,15})\\.(${id.source})$`);
  const match = body.exec(Buffer.from(text, "base64url").toString("utf8"));
  if (match === null) return null;
  const cursor = { at: Number(match[1]), id: match[2] ?? "" };
  return encodeCursor(cursor) === text ? cursor : null;
}

const toDecision = (row: NewDecision): Decision => ({
  schema: DECISION_SCHEMA,
  id: row.id,
  kind: row.kind,
  unit_id: row.unit_id,
  repro_id: row.repro_id,
  by: row.by,
  sub: row.sub,
  note: row.note,
  reason: row.reason,
  approved_hash: row.approved_hash,
  at: new Date(row.at).toISOString(),
});

/**
 * Newest first by (at, id): the id breaks ties of `at`, so a cursor is stable however many
 * decisions share a millisecond. One row past the page says whether there is a next one.
 */
export function decisionsPage(db: DatabaseSync, query: DecisionQuery): DecisionPage {
  const rows = db
    .prepare(
      `SELECT id, kind, unit_id, repro_id, "by", sub, note, reason, approved_hash, at FROM decisions
       WHERE ($kind IS NULL OR kind = $kind) AND ($unit IS NULL OR unit_id = $unit)
         AND ($at IS NULL OR (at, id) < ($at, $id))
       ORDER BY at DESC, id DESC LIMIT $limit`,
    )
    .all({
      kind: query.kind ?? null,
      unit: query.unit ?? null,
      at: query.cursor?.at ?? null,
      id: query.cursor?.id ?? null,
      limit: MAX_DECISIONS_PAGE + 1,
    }) as unknown as NewDecision[];
  const decisions = rows.slice(0, MAX_DECISIONS_PAGE);
  const last = decisions.at(-1);
  const more = rows.length > MAX_DECISIONS_PAGE && last !== undefined;
  return { decisions: decisions.map(toDecision), next_cursor: more ? encodeCursor(last) : null };
}
