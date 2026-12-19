/**
 * What people read of the desk (RELE-39): the unit list, the inbox and a unit's submissions. Read
 * only; the times come from `units.proposed_at` and `units.state_since` (store v7).
 */

import type { DatabaseSync } from "node:sqlite";

import { unreviewedFor } from "../protocol.js";
import { INBOX_OLDEST, MAX_UNIT_SUBMISSIONS, MAX_UNITS_PAGE } from "../readings.js";
import type { Unit } from "../unit.js";
import { encodeCursor } from "./decision-ops.js";
import type { Inbox, SubmissionResponse, UnitPage, UnitQuery, UnitSubmissions } from "./desk-store.js";

/** The shape of a unit id, for the cursor of `GET /desk/v1/units` (`decodeCursor`). */
export const UNIT_ID_PATTERN = /U-[a-z0-9][a-z0-9-]{0,60}-\d{4,6}/;

interface SummaryRow {
  id: string;
  summary: string;
  repo: string;
  level: Unit["level"];
  kind: Unit["kind"];
  state: Unit["state"];
  proposed_at: number;
  state_since: number;
}

const SUMMARY_COLUMNS = `id, json_extract(body, '$.spec.summary') AS summary, repo, level, kind, state,
  proposed_at, state_since`;
const iso = (ms: number): string => new Date(ms).toISOString();
const toSummary = (row: SummaryRow) => ({ ...row, proposed_at: iso(row.proposed_at), state_since: iso(row.state_since) });

/**
 * Newest first by (state_since, id): the id breaks ties, so a cursor is stable however many units
 * share a millisecond. Repos compare case-insensitively, as on GitHub. One row past the page says
 * whether there is a next one.
 */
export function unitsPage(db: DatabaseSync, query: UnitQuery): UnitPage {
  const rows = db
    .prepare(
      `SELECT ${SUMMARY_COLUMNS} FROM units
       WHERE ($state IS NULL OR state = $state) AND ($repo IS NULL OR lower(repo) = lower($repo))
         AND ($at IS NULL OR (state_since, id) < ($at, $id))
       ORDER BY state_since DESC, id DESC LIMIT $limit`,
    )
    .all({
      state: query.state ?? null,
      repo: query.repo ?? null,
      at: query.cursor?.at ?? null,
      id: query.cursor?.id ?? null,
      limit: MAX_UNITS_PAGE + 1,
    }) as unknown as SummaryRow[];
  const units = rows.slice(0, MAX_UNITS_PAGE);
  const last = units.at(-1);
  const more = rows.length > MAX_UNITS_PAGE && last !== undefined;
  return {
    units: units.map(toSummary),
    next_cursor: more ? encodeCursor({ at: last.state_since, id: last.id }) : null,
  };
}

/** A queue of units in `states`: its size, and the ones longest in their state first. */
function unitQueue(db: DatabaseSync, states: readonly Unit["state"][]): Inbox["proposed"] {
  const list = JSON.stringify(states);
  const where = "state IN (SELECT value FROM json_each($list))";
  const { n } = db.prepare(`SELECT COUNT(*) AS n FROM units WHERE ${where}`).get({ list }) as { n: number };
  const rows = db
    .prepare(`SELECT ${SUMMARY_COLUMNS} FROM units WHERE ${where} ORDER BY state_since, id LIMIT $limit`)
    .all({ list, limit: INBOX_OLDEST }) as unknown as SummaryRow[];
  return { count: n, oldest: rows.map(toSummary) };
}

interface DisputeRow {
  repro_id: string;
  unit_id: string;
  submission_id: string;
  test_id: string;
  class: Inbox["disputes"]["oldest"][number]["class"];
  claim: string;
  disputed_at: number | null;
}

function disputeQueue(db: DatabaseSync): Inbox["disputes"] {
  const { n } = db.prepare("SELECT COUNT(*) AS n FROM repros WHERE status = 'disputed'").get() as { n: number };
  const rows = db
    .prepare(
      `SELECT id AS repro_id, unit_id, submission_id, test_id, class, claim, decided_at AS disputed_at FROM repros
       WHERE status = 'disputed' ORDER BY decided_at, id LIMIT ?`,
    )
    .all(INBOX_OLDEST) as unknown as DisputeRow[];
  const oldest = rows.map((r) => ({ ...r, disputed_at: r.disputed_at === null ? null : iso(r.disputed_at) }));
  return { count: n, oldest };
}

export function inboxOp(db: DatabaseSync): Inbox {
  return {
    proposed: unitQueue(db, ["proposed"]),
    needs_review: unitQueue(db, ["needs_review"]),
    disputes: disputeQueue(db),
    in_progress: unitQueue(db, ["leased", "submitted"]),
  };
}

interface SubmissionListRow {
  id: string;
  handle: string;
  pr_url: string;
  head_sha: string;
  created_at: number;
  verdict: SubmissionResponse["verdict"];
  reason: SubmissionResponse["reason"];
  steps: string;
}

/**
 * The submissions sent on any lease of the unit, newest first (the rowid breaks ties of a
 * millisecond), as stored: the response is JSON, read by readers and people, never by agents.
 */
export function unitSubmissionsOp(db: DatabaseSync, unitId: string): UnitSubmissions | null {
  if (db.prepare("SELECT 1 AS x FROM units WHERE id = ?").get(unitId) === undefined) return null;
  const rows = db
    .prepare(
      `SELECT s.id, s.handle, s.pr_url, s.head_sha, s.created_at, s.verdict, s.reason, s.steps
       FROM submissions s JOIN leases l ON l.id = s.lease_id
       WHERE l.unit_id = ? ORDER BY s.created_at DESC, s.rowid DESC LIMIT ?`,
    )
    .all(unitId, MAX_UNIT_SUBMISSIONS + 1) as unknown as SubmissionListRow[];
  const submissions = rows.slice(0, MAX_UNIT_SUBMISSIONS).map(({ created_at, steps, ...row }) => {
    const parsed = JSON.parse(steps) as SubmissionResponse["steps"];
    return { ...row, submitted_at: iso(created_at), steps: parsed, unreviewed: unreviewedFor(row.verdict, parsed) };
  });
  return { unit_id: unitId, submissions, more: rows.length > MAX_UNIT_SUBMISSIONS };
}
