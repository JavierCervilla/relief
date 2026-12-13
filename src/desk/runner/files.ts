/**
 * Reads what the desk does not control (the agent's checkout, or the report
 * dir the container could write) without being led elsewhere: a symlink is
 * not followed, a FIFO does not block, only a regular file of at most
 * `maxBytes` is read.
 */

import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";

const FLAGS =
  constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

/** The bytes, or null when missing, not a regular file, or too large. */
export async function readRegularFile(
  path: string,
  maxBytes: number,
): Promise<Buffer | null> {
  let handle;
  try {
    handle = await open(path, FLAGS);
  } catch {
    return null;
  }
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > maxBytes) return null;
    return await handle.readFile();
  } catch {
    return null;
  } finally {
    await handle.close();
  }
}

/** A real directory, not a symlink to one. */
export async function isRealDir(path: string): Promise<boolean> {
  try {
    return (await lstat(path)).isDirectory();
  } catch {
    return false;
  }
}
