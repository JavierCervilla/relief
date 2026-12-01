/**
 * How the judge reads globs (J3): node's `path.matchesGlob`, the same matcher intake uses, which is
 * minimatch with `dot: false`, so `*`, `?` and `**` never match a segment that starts with a dot
 * (`src/**` does not reach `src/.env`; `.github/**` names its dot itself). On top of any glob, a
 * path with a `.git` segment (any case, trailing dots: `isGitDirName`) is never allowed and always
 * protected, whatever a glob says.
 */

import { matchesGlob } from "node:path";

import { isGitDirName, RepoPathSchema } from "../primitives.js";

export const touchesGitDir = (path: string): boolean => path.split("/").some(isGitDirName);

/** Protected: under `.git`, or matched by one of `globs`. */
export const isProtected = (path: string, globs: readonly string[]): boolean =>
  touchesGitDir(path) || globs.some((glob) => matchesGlob(path, glob));

/** Allowed: not under `.git`, and matched by one of `globs`. */
export const isAllowed = (path: string, globs: readonly string[]): boolean =>
  !touchesGitDir(path) && globs.some((glob) => matchesGlob(path, glob));

/** A path from git, shown only when it is made of plain path characters (I9: the desk's own words). */
export const shown = (path: string): string =>
  RepoPathSchema.safeParse(path).success ? path : "<unprintable path>";
