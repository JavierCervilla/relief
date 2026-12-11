/**
 * The run's checkout: a detached `git worktree` of the desk's clone at the
 * commit, made outside the clone and removed after the run whatever happened.
 * git gets a minimal env (no global or system config, as ExecGitPort), and
 * the commit is a checked SHA, so it cannot become an option. Before the
 * checkout the commit's tree is measured from git's objects (no path of the
 * checkout is read), so a small pack that expands into gigabytes is refused.
 */

import { rm } from "node:fs/promises";

import type { RunnerConfig } from "./config.js";
import type { ExecPort, ExecResult } from "./exec.js";

const GIT_TIMEOUT_MS = 60_000;
const GIT_OUTPUT_BYTES = 64 * 1024;
/** `ls-tree` of a commit: about 200k entries; more is refused, not read. */
const TREE_LIST_BYTES = 16 * 1024 * 1024;
/** What an entry takes on disk at least: a file or a directory's block. */
const BLOCK_BYTES = 4096;

export interface GitContext {
  exec: ExecPort;
  config: RunnerConfig;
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
 */
export async function checkTreeSize(
  ctx: GitContext,
  commit: string,
): Promise<string | null> {
  const args = ["ls-tree", "-r", "-t", "-l", "-z", commit];
  const r = await gitRun(ctx, args, TREE_LIST_BYTES);
  if (r.truncated) return `the tree of ${commit} has too many entries`;
  if (r.exitCode !== 0) return `cannot list the tree: ${why(r)}`;
  let bytes = 0;
  // `<mode> <type> <object> <size>\t<path>`, NUL-ended; size "-" if none.
  for (const entry of r.output.split("\0")) {
    if (entry === "") continue;
    const size = /^\S+ \S+ \S+ +(\d+)\t/.exec(entry)?.[1];
    bytes += BLOCK_BYTES + Number(size ?? 0);
  }
  const max = ctx.config.maxCheckoutBytes;
  if (bytes <= max) return null;
  return `the checkout of ${commit} would take ${bytes} bytes, ` +
    `over maxCheckoutBytes (${max})`;
}

/** null when the worktree is at `path`, else why not. */
export function addWorktree(
  ctx: GitContext,
  path: string,
  commit: string,
): Promise<string | null> {
  return git(ctx, ["worktree", "add", "--detach", "--quiet", path, commit]);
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
