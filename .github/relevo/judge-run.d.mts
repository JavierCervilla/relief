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
/** One vitest process: `argv` plus the JSON reporter; its parsed JSON report, or null. */
export type Exec = (cwd: string, argv: string[], timeoutMs: number) => Promise<unknown>;

export const SCHEMA: string;
export const RUNS: number;
export const MAX_REPORT_CHARS: number;
export const MAX_PATH_CHARS: number;
export const MAX_TITLE_CHARS: number;
export const MAX_ANCESTOR_TITLES: number;
export const MAX_CASES: number;
export const DEADLINE_MS: number;
export const COMMAND: string;
export const DEFAULT_TEMPLATE: string[];
export const MATCH_NOTHING: string;
export function addedTestFiles(cwd: string, base: string, head: string): string[];
export function testIdPattern(testId: string): string;
export function resolveCommand(template: readonly string[], path: string, testId: string): string[];
export function commandTemplate(cwd: string): string[];
export function casePath(c: Pick<JudgeCase, "ancestorTitles" | "title">): string;
export function reduceRun(vitestJson: unknown, root: string, files: readonly string[]): JudgeRun;
export function reportablePath(path: string): boolean;
export function reportable(c: Omit<JudgeCase, "status">): boolean;
export function buildReport(headSha: string, runs: JudgeRun[]): JudgeReport;
export function reportText(report: JudgeReport): string | null;
export function withStopCommands<T>(write: Write, token: string, fn: () => Promise<T>): Promise<T>;
export function vitestJson(cwd: string, argv: string[], timeoutMs: number): Promise<unknown>;
export function pool<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]>;
export function judge(options: {
  cwd: string;
  base: string;
  head: string;
  out: string;
  write: Write;
  token?: string;
  exec?: Exec;
  limit?: number;
  deadlineMs?: number;
}): Promise<void>;
