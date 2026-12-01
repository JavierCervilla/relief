/**
 * What proposal intake needs from the outside world (design doc RELE-4 §5), as injectable ports.
 * `GitPort` has a real implementation (`git-port.ts`); running a test and reading check runs only
 * exist here as interfaces until the sandbox lands (RELE-11/12).
 */

/** Git's own letters: Added, Modified, Deleted, Renamed, Copied, Type change, Unmerged, unknown. */
export type FileStatus = "A" | "M" | "D" | "R" | "C" | "T" | "U" | "X";

export interface FileChange {
  status: FileStatus;
  /** The path after the change (the new one for a rename or copy). */
  path: string;
  /** The path before a rename or copy, else null. */
  oldPath: string | null;
  /** Octal modes as git prints them: `100644`, `100755`, `120000` (symlink), `160000` (submodule). */
  oldMode: string;
  newMode: string;
  /** `--numstat` printed `-` for it. */
  binary: boolean;
}

export interface GitPort {
  /** The parents of a commit, or null when the repo has no such commit. */
  parents(sha: string): Promise<string[] | null>;
  /**
   * Every file that differs from `base` to `head`, renames detected; `too_large` when git's output
   * does not fit the port's buffer (a diff no unit needs).
   */
  changes(base: string, head: string): Promise<FileChange[] | { error: "too_large" }>;
}

export interface RunRequest {
  repo: string;
  /** The commit to check out and run on. */
  commit: string;
  /** The `desk.config.json` entry being run. */
  command: string;
  /** That entry's template with `<path>` and `<test_id>` filled in. Never through a shell. */
  argv: string[];
}

export type CaseStatus = "passed" | "failed" | "skipped";

/** One test case the run collected, as vitest's JSON reporter names it. */
export interface CaseResult {
  /** The enclosing describe titles, outermost first. */
  ancestorTitles: string[];
  title: string;
  status: CaseStatus;
}

/** The form a `test_id` takes, and what `-t` matches: the case path joined by " > ". */
export const casePath = (c: Pick<CaseResult, "ancestorTitles" | "title">): string =>
  [...c.ancestorTitles, c.title].join(" > ");

/**
 * What the real runner (RELE-11/12) must produce for one run, read from vitest's JSON reporter
 * (`--reporter=json --outputFile=<file>`, mapped by `parseVitestJson` in `vitest-report.ts`),
 * never from the exit code alone: the whole file's exit code is 1 when the file fails to load,
 * whatever `-t` selects.
 * - `cases`: one entry per `testResults[].assertionResults[]`, with its `ancestorTitles` and
 *   `title`; vitest's `pending`, `todo` and `skipped` map to `skipped`. Its `fullName` joins the
 *   titles with single spaces, which is NOT what `-t` matches, so it is not used.
 * - `loadError`: true when a file failed outside its cases (a `testResults[]` entry with status
 *   `failed` and a `message`: it did not load, or a hook threw), or when there is no report.
 */
export interface RunResult {
  /** null when the run did not end on its own (killed, timed out, lost). */
  exitCode: number | null;
  /** stdout and stderr, interleaved as the runner saw them. */
  output: string;
  /** The checkout directory, so absolute paths under it become repo-relative. */
  root?: string;
  loadError: boolean;
  cases: CaseResult[];
}

export interface RunnerPort {
  run(request: RunRequest): Promise<RunResult>;
}

/** The latest conclusion of each named check run on `sha`; null when it has none. */
export interface ChecksPort {
  conclusions(repo: string, sha: string, names: readonly string[]): Promise<Record<string, string | null>>;
}
