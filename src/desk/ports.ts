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
  /** Every file that differs from `base` to `head`, renames detected. */
  changes(base: string, head: string): Promise<FileChange[]>;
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

export interface RunResult {
  /** null when the run did not end on its own (killed, timed out, lost). */
  exitCode: number | null;
  /** stdout and stderr, interleaved as the runner saw them. */
  output: string;
  /** The checkout directory, so absolute paths under it become repo-relative. */
  root?: string;
}

export interface RunnerPort {
  run(request: RunRequest): Promise<RunResult>;
}

/** The latest conclusion of each named check run on `sha`; null when it has none. */
export interface ChecksPort {
  conclusions(repo: string, sha: string, names: readonly string[]): Promise<Record<string, string | null>>;
}
