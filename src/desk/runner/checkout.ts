/**
 * The run's checkout: a detached `git worktree` of the desk's clone at the
 * commit, made outside the clone and removed after the run whatever happened.
 * git gets a minimal env (no global or system config, as ExecGitPort), and
 * the commit is a checked SHA, so it cannot become an option. No repository
 * hook runs, and the clone's own `core.autocrlf` and `core.eol` are
 * overridden, so a file is written as stored. Before the
 * checkout the commit's tree is measured from git's objects (no path of the
 * checkout is read), so a small pack that expands into gigabytes is refused.
 * The commit's own `.gitattributes` cannot grow the checkout past that
 * measure: `ident`, `working-tree-encoding` and `filter` are switched off for
 * every checkout of the clone, and the only growth left, an in-tree
 * `eol=crlf` (one byte per line end, so at most twice), is counted when the
 * tree has one.
 */

import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import type { RunOverlay } from "../ports.js";
import type { RunnerConfig } from "./config.js";
import type { ExecPort, ExecResult } from "./exec.js";

const GIT_TIMEOUT_MS = 60_000;
const GIT_OUTPUT_BYTES = 64 * 1024;
/** `ls-tree` of a commit: about 200k entries; more is refused, not read. */
const TREE_LIST_BYTES = 16 * 1024 * 1024;
/** What an entry takes on disk at least: a file or a directory's block. */
const BLOCK_BYTES = 4096;
/**
 * `$GIT_COMMON_DIR/info/attributes` outranks every in-tree `.gitattributes`.
 * ident (a 47-byte `$Id: <sha> $` for 4), working-tree-encoding (UTF-32 is
 * four bytes per byte) and filter (a smudge such as LFS fetches more) would
 * write more than the blobs measured. eol stays: a repo's tests may read
 * their CRLF files, so it is counted instead.
 */
const NEUTRAL_ATTRIBUTES = "* -ident -working-tree-encoding -filter\n";

export interface GitContext {
  exec: ExecPort;
  config: RunnerConfig;
}

/**
 * Config as `-c` gives it, outranking the clone's own: no hook runs (one
 * could outlive the call or write the checkout), and LF stays LF.
 */
const FORCED_CONFIG: readonly (readonly [string, string])[] = [
  ["core.hooksPath", "/dev/null"],
  ["core.autocrlf", "false"],
  ["core.eol", "lf"],
];

function configEnv(): Record<string, string> {
  const env: Record<string, string> = {
    GIT_CONFIG_COUNT: String(FORCED_CONFIG.length),
  };
  FORCED_CONFIG.forEach(([key, value], i) => {
    env[`GIT_CONFIG_KEY_${i}`] = key;
    env[`GIT_CONFIG_VALUE_${i}`] = value;
  });
  return env;
}

function gitEnv(config: RunnerConfig): Record<string, string> {
  const { PATH, HOME } = config.hostEnv;
  return {
    ...(PATH === undefined ? {} : { PATH }),
    ...(HOME === undefined ? {} : { HOME }),
    LANG: "C",
    LC_ALL: "C",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    ...configEnv(),
  };
}

function gitRun(
  ctx: GitContext,
  args: string[],
  maxOutputBytes = GIT_OUTPUT_BYTES,
): Promise<ExecResult> {
  return ctx.exec.exec("git", args, {
    cwd: ctx.config.cloneDir,
    env: gitEnv(ctx.config),
    timeoutMs: GIT_TIMEOUT_MS,
    maxOutputBytes,
  });
}

const why = (r: ExecResult): string =>
  r.error ?? (r.output.trim() || `git exited ${String(r.exitCode)}`);

/** null when git exited 0, else why not. */
async function git(ctx: GitContext, args: string[]): Promise<string | null> {
  const r = await gitRun(ctx, args);
  return r.exitCode === 0 ? null : why(r);
}

/**
 * null when the checkout of `commit` fits in `maxCheckoutBytes`: its blob
 * sizes plus a block per entry (files, links, directories), else why not.
 * A tree with a `.gitattributes` anywhere counts every blob twice: its
 * `eol=crlf` can add a byte per byte.
 */
export async function checkTreeSize(
  ctx: GitContext,
  commit: string,
): Promise<string | null> {
  const args = ["ls-tree", "-r", "-t", "-l", "-z", commit];
  const r = await gitRun(ctx, args, TREE_LIST_BYTES);
  if (r.truncated) return `the tree of ${commit} has too many entries`;
  if (r.exitCode !== 0) return `cannot list the tree: ${why(r)}`;
  let blocks = 0;
  let blobs = 0;
  let eol = 1;
  // `<mode> <type> <object> <size>\t<path>`, NUL-ended; size "-" if none.
  for (const entry of r.output.split("\0")) {
    if (entry === "") continue;
    const size = /^\S+ \S+ \S+ +(\d+)\t/.exec(entry)?.[1];
    blocks += BLOCK_BYTES;
    blobs += Number(size ?? 0);
    if (/(^|\t|\/)\.gitattributes$/.test(entry)) eol = 2;
  }
  const bytes = blocks + blobs * eol;
  const max = ctx.config.maxCheckoutBytes;
  if (bytes <= max) return null;
  return `the checkout of ${commit} would take ${bytes} bytes, ` +
    `over maxCheckoutBytes (${max})`;
}

/**
 * null when the worktree is at `path`, else why not. NEUTRAL_ATTRIBUTES is
 * put in place first, by a rename (a checkout running at the same time
 * never reads it half written), so no checkout of the clone runs without it.
 */
export async function addWorktree(
  ctx: GitContext,
  path: string,
  commit: string,
): Promise<string | null> {
  const where = await gitRun(ctx, ["rev-parse", "--git-path",
    "info/attributes"]);
  if (where.exitCode !== 0) return why(where);
  const file = resolve(ctx.config.cloneDir, where.output.trim());
  const now = await readFile(file, "utf8").catch(() => null);
  if (now !== NEUTRAL_ATTRIBUTES) {
    await mkdir(dirname(file), { recursive: true });
    const next = `${file}.${randomUUID()}`;
    await writeFile(next, NEUTRAL_ATTRIBUTES);
    await rename(next, file);
  }
  return git(ctx, ["worktree", "add", "--detach", "--quiet", path, commit]);
}

/**
 * null when the files of `overlay` are copied from its commit over the
 * worktree at `checkout`, else why not (RELE-53: J6's repros on the base).
 * The paths are checked repo paths, read literally (no pathspec magic), and
 * git never writes through a symlinked directory of the checkout.
 */
export function applyOverlay(
  ctx: GitContext,
  checkout: string,
  overlay: RunOverlay,
): Promise<string | null> {
  return git(ctx, ["-C", checkout, "--literal-pathspecs", "checkout",
    "--quiet", overlay.commit, "--", ...overlay.paths]);
}

/**
 * Removes the worktree at `checkout`, then the whole run dir. Best effort and
 * never throws: a worktree git could not remove is dropped by `prune` once
 * its dir is gone.
 */
export async function removeRunDir(
  ctx: GitContext,
  dir: string,
  checkout: string,
): Promise<void> {
  // Each step on its own: one failing must not skip the next.
  const skip = (): null => null;
  await git(ctx, ["worktree", "remove", "--force", checkout]).catch(skip);
  await rm(dir, { recursive: true, force: true }).catch(skip);
  await git(ctx, ["worktree", "prune"]).catch(skip);
}
