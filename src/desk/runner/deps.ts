/**
 * The deps phase: `npm ci --ignore-scripts` in a container with network, from
 * the commit's own package.json and package-lock.json only (no `.npmrc` of
 * the repo is read), cached per sha256 of the image and the lockfile.
 *
 * Atomic: the install happens in a fresh `<cacheDir>/.tmp-*` dir, and only a
 * finished, checked install is renamed to `<cacheDir>/<key>`
 * (`cache-entry.ts`). A crash or a failed install leaves at most a `.tmp-*`
 * dir, never an entry a later run would trust. Two runs racing on one key
 * both install; the second rename fails and that run uses the first's entry.
 */

import { createHash, randomUUID } from "node:crypto";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { makeMountPoints, publish } from "./cache-entry.js";
import type { RunnerConfig } from "./config.js";
import { depsArgs } from "./docker-args.js";
import type { ExecPort } from "./exec.js";
import { isRealDir, readRegularFile } from "./files.js";
import { killContainer } from "./kill.js";

const MAX_MANIFEST_BYTES = 32 * 1024 * 1024;
export const NO_LOCKFILE =
  "runner: the commit has no package.json and package-lock.json at its " +
  "root (regular files): the runner installs only from a lockfile";

export interface DepsContext {
  exec: ExecPort;
  config: RunnerConfig;
  dockerEnv: Record<string, string>;
}

export type Deps = { modules: string } | { fault: string };

export const cacheKey = (image: string, lock: Buffer): string =>
  createHash("sha256").update(image).update("\0").update(lock).digest("hex");

/** The node_modules for the checkout's lockfile, installed when not cached. */
export async function ensureDeps(
  ctx: DepsContext,
  checkout: string,
): Promise<Deps> {
  const read = (name: string) =>
    readRegularFile(join(checkout, name), MAX_MANIFEST_BYTES);
  const lock = await read("package-lock.json");
  const pkg = await read("package.json");
  if (lock === null || pkg === null) return { fault: NO_LOCKFILE };
  const entry = join(ctx.config.cacheDir, cacheKey(ctx.config.image, lock));
  const modules = join(entry, "node_modules");
  if (await isRealDir(modules)) return { modules };
  const fault = await install(ctx, entry, { lock, pkg });
  return fault === null ? { modules } : { fault };
}

/** null when `entry` is published, else why not. */
async function install(
  ctx: DepsContext,
  entry: string,
  files: { lock: Buffer; pkg: Buffer },
): Promise<string | null> {
  await mkdir(ctx.config.cacheDir, { recursive: true });
  const tmp = await mkdtemp(join(ctx.config.cacheDir, ".tmp-"));
  try {
    // The container's user writes here, whoever the desk runs as.
    await chmod(tmp, 0o777);
    await writeFile(join(tmp, "package.json"), files.pkg);
    await writeFile(join(tmp, "package-lock.json"), files.lock);
    const fault =
      (await npmCi(ctx, tmp)) ??
      (await makeMountPoints(join(tmp, "node_modules")));
    if (fault === null) await publish(tmp, entry);
    return fault;
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

async function npmCi(ctx: DepsContext, dir: string): Promise<string | null> {
  const { config, exec, dockerEnv } = ctx;
  const name = `relevo-deps-${randomUUID()}`;
  const r = await exec.exec("docker", depsArgs(config, name, dir), {
    env: dockerEnv,
    timeoutMs: config.depsTimeoutMs,
    maxOutputBytes: config.maxOutputBytes,
  });
  if (r.timedOut) await killContainer(exec, dockerEnv, name);
  if (r.exitCode === 0 && !r.timedOut) return null;
  const why = r.timedOut
    ? `timed out after ${config.depsTimeoutMs} ms`
    : `exit ${String(r.exitCode)}`;
  const error = r.error === null ? "" : `: ${r.error}`;
  return `runner: npm ci failed (${why})${error}\n${r.output}`;
}
