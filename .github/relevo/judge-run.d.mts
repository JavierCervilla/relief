// Types of judge-run.mjs, for the tests that import it (tsconfig.test.json has no allowJs).

export interface JudgeCase {
  file: string;
  ancestorTitles: string[];
  title: string;
  status: "passed" | "failed" | "skipped";
}
export interface JudgeRun {
  load_error: boolean;
  cases: JudgeCase[];
}
export interface JudgeReport {
  schema: string;
  head_sha: string;
  runs: JudgeRun[];
}
export type Write = (text: string) => void;
export type RunOnce = (cwd: string, files: string[]) => unknown;

export const SCHEMA: string;
export const RUNS: number;
export const MAX_ANNOTATION_CHARS: number;
export function addedTestFiles(cwd: string, base: string, head: string): string[];
export function reduceRun(vitestJson: unknown, root: string, files: readonly string[]): JudgeRun;
export function buildReport(headSha: string, runs: JudgeRun[]): JudgeReport;
export function escapeData(text: string): string;
export function annotation(report: JudgeReport): string | null;
export function withStopCommands<T>(write: Write, token: string, fn: () => T): T;
export function vitestOnce(cwd: string, files: string[]): unknown;
export function judge(options: {
  cwd: string;
  base: string;
  head: string;
  write: Write;
  runOnce?: RunOnce;
  token?: string;
}): void;
