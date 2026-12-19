/**
 * `GitPort` over the `git` binary. Arguments always travel as an array through `execFile`, never a
 * shell; every SHA is checked against `Sha1Hex` before it reaches git, so nothing an agent wrote can
 * become an option; `--` ends the revisions; output is read with `-z`, so no path is quoted.
 */

import { isUtf8 } from "node:buffer";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { RepoPathSchema, Sha1Hex } from "./primitives.js";
import { MAX_BLOB_BYTES, MAX_BLOBS_READ, type FileChange, type FileStatus, type GitPort } from "./ports.js";

const run = promisify(execFile);
const DEFAULT_MAX_OUTPUT_BYTES = 16 * 1024 * 1024;
const TIMEOUT_MS = 30_000;
/** No external diff tool and no textconv filter: the desk reads what is stored, not a rendering. */
const DIFF = ["diff-tree", "-r", "-z", "-M", "--no-ext-diff", "--no-textconv"];
/**
 * A branch name `mergeBase` takes: plain characters, no `..`, `//`, `@{`, leading `-` or `.`, and
 * no trailing `/`, `.` or `.lock`. It comes from the forge (the default branch), never from an agent.
 */
const BRANCH = /^(?![-./])(?!.*(?:\.\.|\/\/|\/\.|\.lock$|[/.]$))[A-Za-z0-9._/-]{1,200}$/;
const STATUSES: ReadonlySet<string> = new Set(["A", "M", "D", "R", "C", "T", "U", "X"]);

/**
 * A minimal environment: nothing inherited reaches git but PATH and HOME, so no `GIT_DIR`,
 * `GIT_CONFIG_*`, `GIT_EXTERNAL_DIFF` or pager of the desk's own process changes what git reads;
 * and neither the system nor the user's global config is read (aliases, diff drivers, attributes).
 */
function gitEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    LANG: "C",
    LC_ALL: "C",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
  };
  if (process.env.PATH !== undefined) env.PATH = process.env.PATH;
  if (process.env.HOME !== undefined) env.HOME = process.env.HOME;
  return env;
}

const isOverflow = (error: unknown): boolean =>
  (error as { code?: unknown }).code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";

/** A line of `--raw`, with the blob it leaves (all zeros when there is none). */
export type RawChange = Omit<FileChange, "binary" | "tooLarge" | "lines"> & { blob: string };

/** A change that leaves a regular file (added, modified, renamed): its blob is read whole. */
const leavesRegular = (c: RawChange): boolean => c.status !== "D" && (c.newMode === "100644" || c.newMode === "100755");

/** Binary for the desk: a NUL byte or invalid UTF-8 anywhere, not only in git's first 8000 bytes. */
export const isBinaryContent = (content: Buffer): boolean => content.includes(0) || !isUtf8(content);

export class ExecGitPort implements GitPort {
  readonly #dir: string;
  readonly #maxOutputBytes: number;

  /** `dir` is a clone of the repo; it is trusted configuration, not agent input. */
  constructor(dir: string, maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES) {
    this.#dir = dir;
    this.#maxOutputBytes = maxOutputBytes;
  }

  async #git(args: string[]): Promise<string> {
    const { stdout } = await run("git", ["-c", "core.quotepath=off", ...args], {
      cwd: this.#dir,
      encoding: "utf8",
      maxBuffer: this.#maxOutputBytes,
      timeout: TIMEOUT_MS,
      env: gitEnv(),
    });
    return stdout;
  }

  async parents(sha: string): Promise<string[] | null> {
    const commit = Sha1Hex.parse(sha);
    let out: string;
    try {
      out = await this.#git(["rev-list", "--parents", "-n", "1", commit, "--"]);
    } catch (error) {
      // git ran and said no (unknown object, not a commit); anything else is an outage.
      if (typeof (error as { code?: unknown }).code === "number") return null;
      throw error;
    }
    const [self, ...parents] = out.trim().split(/\s+/);
    return self === commit ? parents : null;
  }

  async changes(base: string, head: string): Promise<FileChange[] | { error: "too_large" }> {
    const revs = [Sha1Hex.parse(base), Sha1Hex.parse(head), "--"];
    let raw: string;
    let numstat: string;
    try {
      [raw, numstat] = await Promise.all([
        this.#git([...DIFF, "--raw", ...revs]),
        this.#git([...DIFF, "--numstat", ...revs]),
      ]);
    } catch (error) {
      if (isOverflow(error)) return { error: "too_large" };
      throw error;
    }
    const binary = binaryPaths(numstat);
    const lines = linesByPath(numstat);
    const raws = parseRaw(raw);
    if (raws.filter(leavesRegular).length > MAX_BLOBS_READ) return { error: "too_large" };
    const changes: FileChange[] = [];
    // One after the other: at most MAX_BLOBS_READ small reads, and no burst of git processes.
    for (const entry of raws) {
      const { blob, ...change } = entry;
      const content = leavesRegular(entry) ? await this.#blob(blob) : null;
      const tooLarge = content === "too_large";
      const badContent = content instanceof Buffer && isBinaryContent(content);
      const counted = lines.get(change.path) ?? 0;
      changes.push({ ...change, binary: binary.has(change.path) || badContent, tooLarge, lines: counted });
    }
    return changes;
  }

  async isAncestor(ancestor: string, descendant: string): Promise<boolean | null> {
    const revs = [Sha1Hex.parse(ancestor), Sha1Hex.parse(descendant)];
    try {
      await this.#git(["merge-base", "--is-ancestor", ...revs]);
      return true;
    } catch (error) {
      // Exit 1 is git's "no"; any other exit (128: not a commit) is null; no exit at all is an outage.
      const code = (error as { code?: unknown }).code;
      if (code === 1) return false;
      if (typeof code === "number") return null;
      throw error;
    }
  }

  async blobId(commit: string, path: string): Promise<string | null> {
    const name = `${Sha1Hex.parse(commit)}:${RepoPathSchema.parse(path)}`;
    try {
      return (await this.#git(["rev-parse", "--verify", "--quiet", name])).trim();
    } catch (error) {
      // git ran and said no (no such path, not a commit); no exit at all is an outage.
      if (typeof (error as { code?: unknown }).code === "number") return null;
      throw error;
    }
  }

  async mergeBase(commit: string, branch: string): Promise<string | null> {
    if (!BRANCH.test(branch)) return null;
    const args = ["merge-base", Sha1Hex.parse(commit), `refs/remotes/origin/${branch}`];
    try {
      const base = (await this.#git(args)).trim();
      return Sha1Hex.safeParse(base).success ? base : null;
    } catch (error) {
      // git ran and said no (no common ancestor, no such ref); no exit at all is an outage.
      if (typeof (error as { code?: unknown }).code === "number") return null;
      throw error;
    }
  }

  /** The whole blob, or `too_large` past MAX_BLOB_BYTES. */
  async #blob(sha: string): Promise<Buffer | "too_large"> {
    try {
      const { stdout } = await run("git", ["cat-file", "blob", Sha1Hex.parse(sha)], {
        cwd: this.#dir,
        encoding: "buffer",
        maxBuffer: MAX_BLOB_BYTES,
        timeout: TIMEOUT_MS,
        env: gitEnv(),
      });
      return stdout;
    } catch (error) {
      if (isOverflow(error)) return "too_large";
      throw error;
    }
  }
}

/** `:<old mode> <new mode> <old sha> <new sha> <status>[score]\0<path>\0[<new path>\0]` */
export function parseRaw(raw: string): RawChange[] {
  const tokens = raw.split("\0");
  const changes: RawChange[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const meta = tokens[i] ?? "";
    if (!meta.startsWith(":")) continue;
    const [oldMode = "", newMode = "", , blob = "", code = ""] = meta.slice(1).split(" ");
    const status = (STATUSES.has(code.charAt(0)) ? code.charAt(0) : "X") as FileStatus;
    const twoPaths = status === "R" || status === "C";
    const first = tokens[i + 1] ?? "";
    const second = twoPaths ? (tokens[i + 2] ?? "") : null;
    changes.push({ status, path: second ?? first, oldPath: twoPaths ? first : null, oldMode, newMode, blob });
    i += twoPaths ? 2 : 1;
  }
  return changes;
}

/** One line of `--numstat`: added and deleted as git prints them (`-` for binary), and the new path. */
interface NumstatRow {
  added: string;
  deleted: string;
  path: string;
}

/** `<added>\t<deleted>\t<path>\0`, or `…\t\0<old>\0<new>\0` for a rename. */
function numstatRows(numstat: string): NumstatRow[] {
  const tokens = numstat.split("\0");
  const rows: NumstatRow[] = [];
  for (let i = 0; i < tokens.length; i++) {
    // A path may hold a tab itself: only the first two tabs separate fields.
    const token = tokens[i] ?? "";
    const first = token.indexOf("\t");
    const second = token.indexOf("\t", first + 1);
    if (first < 0 || second < 0) continue;
    const path = token.slice(second + 1);
    const renamed = path === "";
    const target = renamed ? (tokens[i + 2] ?? "") : path;
    rows.push({ added: token.slice(0, first), deleted: token.slice(first + 1, second), path: target });
    if (renamed) i += 2;
  }
  return rows;
}

/** The paths `--numstat` marks binary (`-` and `-`). */
export function binaryPaths(numstat: string): Set<string> {
  const binary = new Set<string>();
  for (const { added, deleted, path: target } of numstatRows(numstat)) {
    if (added === "-" && deleted === "-") binary.add(target);
  }
  return binary;
}

/** Lines added plus deleted, per new path; a binary file counts 0 (the judge refuses it apart). */
export function linesByPath(numstat: string): Map<string, number> {
  const lines = new Map<string, number>();
  for (const { added, deleted, path } of numstatRows(numstat)) {
    lines.set(path, (Number(added) || 0) + (Number(deleted) || 0));
  }
  return lines;
}
