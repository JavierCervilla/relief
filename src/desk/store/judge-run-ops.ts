/**
 * What the judge's finished jobs left (RELE-53), so a restarted desk reads it instead of running them
 * again. `key` is the sha256 of everything the job runs (`judge/runs.ts` builds it), and `report` the
 * J4 or J6 report as JSON: its reader checks it again. The latest MAX_KEPT_RUNS stay.
 */

import type { DatabaseSync } from "node:sqlite";

export const MAX_KEPT_RUNS = 256;

export function judgeRunOp(db: DatabaseSync, key: string): string | null {
  const row = db.prepare("SELECT report FROM judge_runs WHERE key = ?").get(key) as { report: string } | undefined;
  return row?.report ?? null;
}

export function keepJudgeRunOp(db: DatabaseSync, key: string, report: string, now: number): void {
  db.prepare("INSERT OR REPLACE INTO judge_runs (key, report, kept_at) VALUES (?, ?, ?)").run(key, report, now);
  db.prepare("DELETE FROM judge_runs WHERE rowid NOT IN (SELECT rowid FROM judge_runs ORDER BY rowid DESC LIMIT ?)").run(MAX_KEPT_RUNS);
}
