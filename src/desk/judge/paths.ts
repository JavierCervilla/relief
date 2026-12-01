/**
 * How the judge reads globs (J3), through `matchesRepoGlob` (minimatch 11 with node's options, the
 * same matcher intake uses for test globs). Each side fails closed. `allowed_paths` use `dot: false`,
 * so `*`, `?` and `**` never match a segment that starts with a dot (`src/**` does not reach
 * `src/.env`). Protected globs use `dot: true`, so `**\/package.json` also catches
 * `.config/package.json` and `**\/*.env` catches `.env`. On top of any glob, a path with a `.git`
 * segment (any case, trailing dots: `isGitDirName`) is never allowed and always protected, whatever a
 * glob says.
 */

import { matchesRepoGlob } from "../glob-match.js";
import { isGitDirName, RepoPathSchema } from "../primitives.js";

export const touchesGitDir = (path: string): boolean => path.split("/").some(isGitDirName);

/** Protected: under `.git`, or matched by one of `globs` with `dot: true`. */
export const isProtected = (path: string, globs: readonly string[]): boolean =>
  touchesGitDir(path) || globs.some((glob) => matchesRepoGlob(path, glob, true));

/** Allowed: not under `.git`, and matched by one of `globs`. */
export const isAllowed = (path: string, globs: readonly string[]): boolean =>
  !touchesGitDir(path) && globs.some((glob) => matchesRepoGlob(path, glob, false));

/** A path from git, shown only when it is made of plain path characters (I9: the desk's own words). */
export const shown = (path: string): string =>
  RepoPathSchema.safeParse(path).success ? path : "<unprintable path>";
