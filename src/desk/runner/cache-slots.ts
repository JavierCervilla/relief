/**
 * The deps cache's count, kept within this process: an install takes a slot
 * before it starts, so two installs racing cannot both pass the
 * `maxCacheEntries` check, and an entry counts from its slot to its rename.
 * The check and the publish run one at a time per cache dir; npm does not.
 * Another process on the same cache dir is not counted.
 *
 * Each check also sweeps the `.tmp-*` dirs older than twice the deps
 * timeout that no install of this process holds: what a killed desk left.
 */

import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";

/** Per cache dir: the keys installing now, one per install. */
const installing = new Map<string, string[]>();
/** The `.tmp-*` dirs this process is installing into. */
const live = new Set<string>();
const queues = new Map<string, Promise<unknown>>();

/** Runs `fn` after every earlier call for `cacheDir` has settled. */
export function serial<T>(cacheDir: string, fn: () => Promise<T>) {
  const next = (queues.get(cacheDir) ?? Promise.resolve()).then(fn, fn);
  queues.set(cacheDir, next.catch(() => undefined));
  return next;
}

export interface Slot {
  /** The install dir, held until `release`. */
  tmp: string;
  release: () => void;
}

/**
 * A slot for `key` when the entries, the installs in flight and `key`, each
 * counted once, fit in `max`, else null. Call it inside `serial`.
 */
export async function takeSlot(
  cacheDir: string,
  key: string,
  max: number,
  makeTmp: () => Promise<string>,
): Promise<Slot | null> {
  const names = await readdir(cacheDir);
  const keys = installing.get(cacheDir) ?? [];
  installing.set(cacheDir, keys);
  const entries = names.filter((n) => !n.startsWith("."));
  // `key` counts once: an entry or an install of it adds no entry.
  if (new Set([...entries, ...keys, key]).size > max) return null;
  // Taken before any await, released in place: a release never races it.
  keys.push(key);
  const drop = () => keys.splice(keys.indexOf(key), 1);
  const tmp = await makeTmp().catch((error: unknown) => {
    drop();
    throw error;
  });
  live.add(tmp);
  return { tmp, release: () => { drop(); live.delete(tmp); } };
}

/** Removes the `.tmp-*` dirs of `cacheDir` left past `maxAgeMs`. */
export async function sweep(cacheDir: string, maxAgeMs: number) {
  const names = await readdir(cacheDir);
  for (const name of names.filter((n) => n.startsWith(".tmp-"))) {
    const path = join(cacheDir, name);
    if (live.has(path)) continue;
    const info = await stat(path).catch(() => null);
    if (info === null || Date.now() - info.mtimeMs <= maxAgeMs) continue;
    await rm(path, { recursive: true, force: true }).catch(() => undefined);
  }
}
