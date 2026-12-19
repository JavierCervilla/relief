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
  /**
   * Every regular file the change leaves (added, modified, renamed): a NUL byte or invalid UTF-8
   * anywhere in the blob (git's own `--numstat` heuristic, which only reads the first 8000 bytes,
   * also counts).
   */
  binary: boolean;
  /** A regular file over MAX_BLOB_BYTES: its content was not read. */
  tooLarge: boolean;
  /** Lines added plus lines removed, as `--numstat` counts them (0 for a binary file). */
  lines: number;
}

/** The most an added file may weigh: the port reads every added blob whole. */
export const MAX_BLOB_BYTES = 256 * 1024;
/** The most blobs the port reads; a diff that leaves more regular files is `too_large`. */
export const MAX_BLOBS_READ = 50;

export interface GitPort {
  /** The parents of a commit, or null when the repo has no such commit. */
  parents(sha: string): Promise<string[] | null>;
  /**
   * Every file that differs from `base` to `head`, renames detected; `too_large` when git's output
   * does not fit the port's buffer, or leaves more than MAX_BLOBS_READ regular files (a diff no unit
   * needs).
   */
  changes(base: string, head: string): Promise<FileChange[] | { error: "too_large" }>;
  /** Whether `ancestor` is `descendant` or one of its ancestors; null when either is not a commit. */
  isAncestor(ancestor: string, descendant: string): Promise<boolean | null>;
  /**
   * The object id of `path` in `commit` (`git rev-parse <commit>:<path>`), or null when the commit
   * has no such path or is not a commit. J6's ratchet compares repros by this id.
   */
  blobId(commit: string, path: string): Promise<string | null>;
  /**
   * The merge base of `commit` and the clone's copy of `branch` (`refs/remotes/origin/<branch>`),
   * or null when there is none, `commit` is not a commit or `branch` is not a plain branch name. J6
   * runs the repros on it (RELE-53).
   */
  mergeBase(commit: string, branch: string): Promise<string | null>;
}

/** What the forge says about a pull request (the judge's J1). */
export interface PullRequestFacts {
  /**
   * The name of its head branch, without `refs/heads/` or a fork's owner. J1 attributes the pull
   * request by it (`relevo/leases/<lease_id>`), never by the account that opened it (RELE-54).
   */
  headRef: string;
  /**
   * `owner/name` of the repo its head branch lives in: a fork's for a pull request from a fork. J1
   * wants the unit's repo, so a fork's branch with the lease's name does not count (RELE-22).
   */
  headRepo: string;
  /** `owner/name` of the repo it targets. */
  repo: string;
  /** The commit its head points at now. */
  headSha: string;
}

/**
 * Reads pull requests (GitHub). Only the interface exists until the desk gets a GitHub credential
 * (RELE-22); tests use a fake. It throws when the forge cannot be reached.
 */
export interface ForgePort {
  /** The facts of the pull request at `url`, or null when there is none. */
  pullRequest(url: string): Promise<PullRequestFacts | null>;
}

/**
 * What the forge did with a squash merge of a judged head (RELE-63). Not merged is a closed reason:
 * the head is no longer the one judged, the forge will not merge it (a conflict, a protection, a
 * closed pull request), the pull request targets a branch that is not the repo's default one, or
 * the unit's base is not on that branch (`wrong_base`: the squash would land more than the diff the
 * judge measured, RELE-63 round 4), or the credential may not merge. Each leaves the submission ACCEPTED and its
 * pull request for a person.
 */
export type MergeOutcome =
  | { merged: true; sha: string }
  | { merged: false; reason: "head_moved" | "not_mergeable" | "wrong_base" | "forbidden" };

/** The desk's merge of an ACCEPTED submission, with `auto_merge` on (RELE-63). */
export interface MergePort {
  /**
   * Squash-merges the pull request at `url` only while its head is `headSha`, the commit the judge
   * accepted, and only when `baseSha`, the unit's base, is on the default branch. Throws when the forge cannot be reached or answers out of contract: the next pass
   * tries again, and nothing is recorded.
   */
  merge(url: string, headSha: string, baseSha: string): Promise<MergeOutcome>;
}

/** The most files one overlay copies: a delivery adds at most MAX_BLOBS_READ. */
export const MAX_OVERLAY_PATHS = MAX_BLOBS_READ;

export interface RunOverlay {
  /** The full SHA of the commit the files come from. */
  commit: string;
  paths: string[];
}

export interface RunRequest {
  repo: string;
  /** The commit to check out and run on. */
  commit: string;
  /** The `desk.config.json` entry being run. */
  command: string;
  /** That entry's template with `<path>` and `<test_id>` filled in. Never through a shell. */
  argv: string[];
  /**
   * Files copied from another commit over the checkout before the run (RELE-53): J6 runs the
   * repros of `repro_commit` on its base. At most MAX_OVERLAY_PATHS repo paths.
   */
  overlay?: RunOverlay | undefined;
  /**
   * Fires when the caller stops waiting (intake's time budget, RELE-22): the run should stop, and
   * whatever it answers after is not read.
   */
  signal?: AbortSignal;
}

export type CaseStatus = "passed" | "failed" | "skipped";

/** One test case the run collected, as vitest's JSON reporter names it. */
export interface CaseResult {
  /** The file of the case, relative to the run's root (as `red_test.path` is). */
  file: string;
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
 * - `cases`: one entry per `testResults[].assertionResults[]`, with its `ancestorTitles`, its
 *   `title` and its file (`testResults[].name`, absolute, made relative to the root); vitest's `pending`, `todo` and `skipped` map to `skipped`. Its `fullName` joins the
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
  /**
   * The runner's own notes on this run (a container it could not remove),
   * kept out of `output`: no verdict reads them. Absent when there are none.
   */
  retained?: string[];
}

export interface RunnerPort {
  run(request: RunRequest): Promise<RunResult>;
}

/** The latest conclusion of each named check run on `sha`; null when it has none. */
/**
 * What asking to run a red check again did (RELE-61): `retried` when GitHub was asked to run the
 * failed jobs of its workflow run again, `running` while that run has jobs still going (it can
 * only be rerun once finished), `spent` when the run is past its first attempt or cannot be rerun
 * (no run found, or the token lacks `actions: write`): the red stands.
 */
export type RetryRed = "retried" | "running" | "spent";

export interface ChecksPort {
  /** The branch a red is compared with (J5 `base_red`): the repo's default branch (RELE-62). */
  baseBranch(repo: string): Promise<string>;
  /** `sha` is a commit, or a branch name (the default branch) for the latest commit of that branch. */
  conclusions(repo: string, sha: string, names: readonly string[]): Promise<Record<string, string | null>>;
  /**
   * The raw text of the report of the latest `relevo-judge` run on `sha` (the `report.json` of its
   * `relevo-judge-report` artifact), or null. The adapter interprets nothing: the desk parses it as
   * untrusted (`judge/report.ts`).
   */
  judgeReport(repo: string, sha: string): Promise<string | null>;
  /**
   * Runs again, once, the failed jobs of the workflow run behind check `name` on `sha` (a commit).
   * The latest attempt of that run decides: only a first attempt is rerun.
   */
  retryRed(repo: string, sha: string, name: string): Promise<RetryRed>;
  /**
   * The raw text of the report of the latest `relevo-repro` run on `sha` (the `report.json` of its
   * `relevo-repro-report` artifact), or null. Parsed as untrusted by `judge/repro-report.ts` (J6).
   */
  reproReport(repo: string, sha: string): Promise<string | null>;
}
