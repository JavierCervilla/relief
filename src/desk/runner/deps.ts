/**
 * The deps phase: `npm ci --ignore-scripts` in a container with network, from
 * the commit's own package.json and package-lock.json only (no `.npmrc` of
 * the repo is read), cached per sha256 of the image, the lockfile and
 * package.json (a dependency added to package.json alone must not reuse
 * modules installed without it).
 *
 * Bounded: npm installs into a tmpfs in the container, of `depsTmpfsSize`
 * bytes and `depsMaxFiles` inodes, as a user that cannot write the host;
 * only then `cp` copies node_modules to the host, so the host gets at most
 * what the tmpfs held. At most `maxCacheEntries` entries are cached, the
 * installs in flight of this process counted (`cache-slots.ts`).
 *
 * Atomic: the copy goes to a fresh `<cacheDir>/.tmp-*` dir, and only a
 * finished, checked install is renamed to `<cacheDir>/<key>`
 * (`cache-entry.ts`). A crash or a failed install leaves at most a `.tmp-*`
 * dir, never an entry a later run would trust; a later install sweeps it
 * once it is twice `depsTimeoutMs` old. In one process, a run whose key is
 * being installed waits for that install instead of starting another (a
 * retry after intake's budget ran out, say: RELE-56). Two processes racing
 * on one key both install; the second rename fails and that run uses the
 * first's entry.
 */

import { createHash, randomUUID } from "node:crypto";
import {
  chmod, chown, mkdir, mkdtemp, rm, writeFile,
} from "node:fs/promises";
import { join } from "node:path";

import { makeMountPoints, publish } from "./cache-entry.js";
import { serial, sweep, takeSlot } from "./cache-slots.js";
import type { RunnerConfig } from "./config.js";
import { inContainer, type DockerContext } from "./container.js";
import { depsArgs, depsSteps } from "./docker-args.js";
import { isRealDir, readRegularFile } from "./files.js";

const MAX_MANIFEST_BYTES = 32 * 1024 * 1024;
export const NO_LOCKFILE =
  "runner: the commit has no package.json and package-lock.json at its " +
  "root (regular files): the runner installs only from a lockfile";

export interface DepsContext extends DockerContext {
  config: RunnerConfig;
}

export type Deps = { modules: string } | { fault: string };

const sha256 = (data: string | Buffer): Buffer =>
  createHash("sha256").update(data).digest();

/** Each part hashed apart: no split of the bytes gives another's key. */
export const cacheKey = (image: string, lock: Buffer, pkg: Buffer): string =>
  createHash("sha256")
    .update(sha256(image)).update(sha256(lock)).update(sha256(pkg))
    .digest("hex");

/** The installs in flight in this process, by cache dir and key. */
const installing = new Map<string, Promise<string | null>>();

/** The install of `key`: the one in flight if there is one, else a new one. */
function installOnce(
  ctx: DepsContext,
  key: string,
  files: { lock: Buffer; pkg: Buffer },
): Promise<string | null> {
  const id = `${ctx.config.cacheDir}\0${key}`;
  let pending = installing.get(id);
  if (pending === undefined) {
    pending = install(ctx, key, files).finally(() => installing.delete(id));
    installing.set(id, pending);
  }
  return pending;
}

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
  const key = cacheKey(ctx.config.image, lock, pkg);
  const modules = join(ctx.config.cacheDir, key, "node_modules");
  if (await isRealDir(modules)) return { modules };
  const fault = await installOnce(ctx, key, { lock, pkg });
  return fault === null ? { modules } : { fault };
}

/** null when the entry `key` is published, else why not. */
async function install(
  ctx: DepsContext,
  key: string,
  files: { lock: Buffer; pkg: Buffer },
): Promise<string | null> {
  const { cacheDir, maxCacheEntries, depsTimeoutMs } = ctx.config;
  await mkdir(cacheDir, { recursive: true });
  await sweep(cacheDir, 2 * depsTimeoutMs);
  const slot = await serial(cacheDir, () => takeSlot(cacheDir, key,
    maxCacheEntries, () => mkdtemp(join(cacheDir, ".tmp-"))));
  if (slot === null) {
    return `runner: the deps cache is full (maxCacheEntries ` +
      `${maxCacheEntries}): remove entries from ${cacheDir}`;
  }
  try {
    const fault = await installInto(ctx, slot.tmp, files);
    if (fault === null) {
      await serial(cacheDir, () => publish(slot.tmp, join(cacheDir, key)));
    }
    return fault;
  } finally {
    slot.release();
    await rm(slot.tmp, { recursive: true, force: true });
  }
}

/** npm ci into `tmp` from the manifests, then the mount points. */
async function installInto(
  ctx: DepsContext,
  tmp: string,
  files: { lock: Buffer; pkg: Buffer },
): Promise<string | null> {
  await ownByContainerUser(tmp, ctx.config.user);
  await writeManifest(join(tmp, "package.json"), files.pkg);
  await writeManifest(join(tmp, "package-lock.json"), files.lock);
  return (await npmCi(ctx, tmp)) ??
    (await makeMountPoints(join(tmp, "node_modules")));
}

/**
 * 0644 whatever the umask: the container copies it as is, and npm reads it
 * as nobody. writeFile's mode is masked by the umask, so chmod sets it.
 */
async function writeManifest(path: string, data: Buffer): Promise<void> {
  await writeFile(path, data);
  await chmod(path, 0o644);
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
  // One budget for the start and the steps, not one each.
  const deadline = Date.now() + timeoutMs;
  return inContainer(ctx, {
    name,
    args: depsArgs(config, name, dir),
    timeoutMs,
    fault: (why) => `runner: npm ci failed (${why})`,
    use: async () => {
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
