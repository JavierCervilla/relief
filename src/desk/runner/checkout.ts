/**
 * The run's checkout: a detached `git worktree` of the desk's clone at the
 * commit, made outside the clone and removed after the run whatever happened.
 * git gets a minimal env (no global or system config, as ExecGitPort), and
 * the commit is a checked SHA, so it cannot become an option.
 */

import { rm } from "node:fs/promises";

import type { RunnerConfig } from "./config.js";
import type { ExecPort } from "./exec.js";

const GIT_TIMEOUT_MS = 60_000;
const GIT_OUTPUT_BYTES = 64 * 1024;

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

/** null when git exited 0, else why not. */
async function git(ctx: GitContext, args: string[]): Promise<string | null> {
  const r = await ctx.exec.exec("git", args, {
    cwd: ctx.config.cloneDir,
    env: gitEnv(ctx.config),
    timeoutMs: GIT_TIMEOUT_MS,
    maxOutputBytes: GIT_OUTPUT_BYTES,
  });
  if (r.exitCode === 0) return null;
  return r.error ?? (r.output.trim() || `git exited ${String(r.exitCode)}`);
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
