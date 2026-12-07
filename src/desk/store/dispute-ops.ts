/**
 * Disputes (RELE-30): the repros J6 left `disputed`, and a person's decision on one. A decision
 * moves the repro and writes the record in the caller's transaction, so neither is left without the
 * other; a refusal writes nothing. J6 emits the verdict on its next pass (`adversarial-step.ts`):
 * one place decides verdicts.
 */

import type { DatabaseSync } from "node:sqlite";

import { MAX_DISPUTES_PAGE } from "../dispute-protocol.js";
import { hasDispute } from "./adversarial-ops.js";
import { encodeCursor, insertDecision } from "./decision-ops.js";
import type { DisputePage, DisputeQuery, ReproDecideResult, ReproVerdictInput } from "./desk-store.js";

/** The shape of a repro id, for the cursor of `GET /desk/v1/repros` (`decodeCursor`). */
export const REPRO_ID_PATTERN = /R-[0-9a-f]{32}/;

type Dispute = DisputePage["disputes"][number];

interface DisputeRow extends Omit<Dispute, "runs" | "disputed_at"> {
  runs: string | null;
  disputed_at: number | null;
}

/**
 * Oldest first by (disputed_at, id): the id breaks ties of a millisecond, so a cursor is stable. One
 * row past the page says whether there is a next one. A dispute with no time sorts first.
 */
export function disputesPage(db: DatabaseSync, query: DisputeQuery): DisputePage {
  const rows = db
    .prepare(
      `SELECT id AS repro_id, unit_id, submission_id, path, test_id, class, claim, runs, decided_at AS disputed_at
       FROM repros WHERE status = 'disputed'
         AND ($at IS NULL OR (coalesce(decided_at, 0), id) > ($at, $id))
       ORDER BY coalesce(decided_at, 0), id LIMIT $limit`,
    )
    .all({ at: query.cursor?.at ?? null, id: query.cursor?.id ?? null, limit: MAX_DISPUTES_PAGE + 1 }) as unknown as DisputeRow[];
  const page = rows.slice(0, MAX_DISPUTES_PAGE);
  const last = page.at(-1);
  const more = rows.length > MAX_DISPUTES_PAGE && last !== undefined;
  return {
    disputes: page.map((r) => ({
      ...r,
      runs: r.runs === null ? [] : (JSON.parse(r.runs) as Dispute["runs"]),
      disputed_at: r.disputed_at === null ? null : new Date(r.disputed_at).toISOString(),
    })),
    next_cursor: more ? encodeCursor({ at: last.disputed_at ?? 0, id: last.repro_id }) : null,
  };
}

interface ReproRow {
  unit_id: string;
  submission_id: string;
  status: string;
}

/** The latest decision on the repro, or null. */
function lastDecisionOn(db: DatabaseSync, reproId: string): string | null {
  const row = db
    .prepare("SELECT id FROM decisions WHERE repro_id = ? ORDER BY at DESC, id DESC LIMIT 1")
    .get(reproId) as { id: string } | undefined;
  return row?.id ?? null;
}

/**
 * Decides a disputed repro, in the caller's transaction. `sustain` keeps it (the unit's ratchet),
 * `dismiss` takes it out. When the submission still waits for J6 and has no dispute left, J6's
 * deadlines count again from now: a person may decide hours after J4-J5 went green, and the pass
 * that follows must not read the wait as CI lost (FAULT runner_lost). A submission that already
 * ended (a new head, I8) is not touched: the decision stays on record and in the ratchet.
 */
export function decideReproOp(
  db: DatabaseSync,
  reproId: string,
  d: ReproVerdictInput & { id: string; note: string | null },
  now: number,
): ReproDecideResult {
  const row = db.prepare("SELECT unit_id, submission_id, status FROM repros WHERE id = ?").get(reproId) as ReproRow | undefined;
  if (row === undefined) return { error: "not_found" };
  if (row.status !== "disputed") {
    const last = lastDecisionOn(db, reproId);
    return last === null ? { error: "not_found" } : { error: "already_decided", decision_id: last };
  }
  const status = d.kind === "sustain" ? "kept" : "dismissed";
  db.prepare("UPDATE repros SET status = ?, decided_at = ? WHERE id = ? AND status = 'disputed'").run(status, now, reproId);
  const { id, kind, by, sub, note } = d;
  insertDecision(db, { id, kind, unit_id: row.unit_id, repro_id: reproId, by, sub, note, reason: null, approved_hash: null, at: now });
  if (!hasDispute(db, row.submission_id)) {
    db.prepare("UPDATE submissions SET j6_since = ? WHERE id = ? AND verdict IS NULL AND j6_since IS NOT NULL").run(now, row.submission_id);
  }
  return { decided: true, decision_id: id, status };
}
