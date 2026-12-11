/**
 * The deps phase: `npm ci --ignore-scripts` in a container with network, from
 * the commit's own package.json and package-lock.json only (no `.npmrc` of
 * the repo is read), cached per sha256 of the image and the lockfile.
 *
 * Bounded: npm installs into a tmpfs in the container, of `depsTmpfsSize`
 * bytes and `depsMaxFiles` inodes, as a user that cannot write the host;
 * only then `cp` copies node_modules to the host, so the host gets at most
 * what the tmpfs held. At most `maxCacheEntries` lockfiles are cached.
 *
 * Atomic: the copy goes to a fresh `<cacheDir>/.tmp-*` dir, and only a
 * finished, checked install is renamed to `<cacheDir>/<key>`
 * (`cache-entry.ts`). A crash or a failed install leaves at most a `.tmp-*`
 * dir, never an entry a later run would trust. Two runs racing on one key
 * both install; the second rename fails and that run uses the first's entry.
 */

import { createHash, randomUUID } from "node:crypto";
import {
  chmod, chown, mkdir, mkdtemp, readdir, rm, writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import { makeMountPoints, publish } from "./cache-entry.js";
import type { RunnerConfig } from "./config.js";
import { inContainer } from "./container.js";
import { depsArgs, depsSteps } from "./docker-args.js";
import type { ExecPort } from "./exec.js";
import { isRealDir, readRegularFile } from "./files.js";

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
  const { cacheDir, maxCacheEntries } = ctx.config;
  await mkdir(cacheDir, { recursive: true });
  const cached = await readdir(cacheDir);
  if (cached.filter((e) => !e.startsWith(".")).length >= maxCacheEntries) {
    return `runner: the deps cache is full (maxCacheEntries ` +
      `${maxCacheEntries}): remove entries from ${cacheDir}`;
  }
  const tmp = await mkdtemp(join(cacheDir, ".tmp-"));
  try {
    await ownByContainerUser(tmp, ctx.config.user);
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

/**
 * The container's user writes `dir`, nobody else in it does (npm runs as
 * nobody). The desk is that user, or root, which hands the dir over.
 */
async function ownByContainerUser(dir: string, user: string) {
  await chmod(dir, 0o755);
  if (process.getuid?.() !== 0) return;
  const [uid = 0, gid = 0] = user.split(":").map(Number);
  await chown(dir, uid, gid);
}

async function npmCi(ctx: DepsContext, dir: string): Promise<string | null> {
  const { config, exec, dockerEnv } = ctx;
  const name = `relevo-deps-${randomUUID()}`;
  const timeoutMs = config.depsTimeoutMs;
  return inContainer(ctx, {
    name,
    args: depsArgs(config, name, dir),
    timeoutMs,
    fault: (why) => `runner: npm ci failed (${why})`,
    use: async () => {
      // One budget for the three steps, not one each.
      const deadline = Date.now() + timeoutMs;
      for (const step of depsSteps(name)) {
        const r = await exec.exec("docker", step, {
          env: dockerEnv,
          timeoutMs: Math.max(1, deadline - Date.now()),
          maxOutputBytes: config.maxOutputBytes,
        });
        if (r.exitCode === 0 && !r.timedOut) continue;
        const why = r.timedOut
          ? `timed out after ${timeoutMs} ms`
          : `exit ${String(r.exitCode)}`;
        const error = r.error === null ? "" : `: ${r.error}`;
        return `runner: npm ci failed (${why})${error}\n${r.output}`;
      }
      return null;
    },
  });
}
