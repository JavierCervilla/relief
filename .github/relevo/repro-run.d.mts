// Types of repro-run.mjs, for the tests that import it (tsconfig.test.json has no allowJs).

import type { Box, Exec, JudgeCase, Write } from "./judge-run.mjs";

export interface ReproRun {
  load_errors: string[];
  cases: JudgeCase[];
}
export interface ReproReport {
  schema: string;
  repro_commit: string;
  base_sha: string;
  head_runs: ReproRun[];
  base_runs: ReproRun[];
}
type MakeBox = (checkout: string, sha: string) => Box;

export const SCHEMA: string;
export const MAX_FILES: number;
export const DEADLINE_MS: number;
export const MAIN_REF: string;
export function reproOnBase(checkout: string, base: string, repro: string, files: readonly string[]): string;
export function makeBaseBox(repro: string, files: readonly string[], commit?: string | null): MakeBox;
export function buildReport(repro: string, base: string, runs: { head: ReproRun[]; base: ReproRun[] }): ReproReport;
export function reproRun(options: {
  cwd: string;
  repro: string;
  mainRef?: string;
  out: string;
  write: Write;
  token?: string;
  exec?: Exec;
  limit?: number;
  deadlineMs?: number;
  /** Where each head process runs; the default is a clean worktree of `repro_commit`. */
  makeBox?: MakeBox;
  removeBox?: (checkout: string, box: Box) => void;
  /** Where each base process runs; the default is a clean worktree of the base with the repro files. */
  makeBaseBox?: (repro: string, files: readonly string[], commit?: string | null) => MakeBox;
}): Promise<void>;
