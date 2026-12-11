/**
 * The last two steps of an install into `<cacheDir>/.tmp-*`: check what npm
 * left and make the run's mount points, then publish it by renaming it to
 * `<cacheDir>/<key>`. A rename is atomic on one filesystem, so an entry exists
 * whole or not at all.
 */

import { mkdir, rename } from "node:fs/promises";
import { join } from "node:path";

import { MODULE_CACHE_DIRS } from "./docker-args.js";
import { isRealDir } from "./files.js";

/**
 * node_modules must be a real directory (the install could have left a
 * symlink to a host path, which a bind mount would follow), and gets the
 * empty dirs the run mounts a tmpfs on. null when ready, else why not.
 */
export async function makeMountPoints(modules: string): Promise<string | null> {
  if (!(await isRealDir(modules))) {
    return "runner: npm ci left no node_modules directory";
  }
  for (const dir of MODULE_CACHE_DIRS) {
    const path = join(modules, dir);
    await mkdir(path).catch(() => undefined);
    if (!(await isRealDir(path))) {
      return `runner: node_modules/${dir} is not a directory`;
    }
  }
  return null;
}

/** Renames `tmp` to `entry`; a run that published the same key first wins. */
export async function publish(tmp: string, entry: string): Promise<void> {
  try {
    await rename(tmp, entry);
  } catch (error) {
    // The other run's entry is as good as ours: same image, same lockfile.
    if (!(await isRealDir(join(entry, "node_modules")))) throw error;
  }
}
