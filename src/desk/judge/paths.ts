/**
 * How the judge reads globs (J3): node's `path.matchesGlob`, the same matcher intake uses, which is
 * minimatch with `dot: false`. Each side fails closed. `allowed_paths` keep `dot: false`, so `*`,
 * `?` and `**` never match a segment that starts with a dot (`src/**` does not reach `src/.env`).
 * Protected globs are read by minimatch itself with `dot: true` (node's matcher has no `dot` option),
 * so `**\/package.json` also catches `.config/package.json` and `**\/*.env` catches `.env`. On top
 * of any glob, a path with a `.git` segment (any case, trailing dots: `isGitDirName`) is never
 * allowed and always protected, whatever a glob says.
 */

import { matchesGlob } from "node:path";

import { minimatch } from "minimatch";

import { isGitDirName, RepoPathSchema } from "../primitives.js";

export const touchesGitDir = (path: string): boolean => path.split("/").some(isGitDirName);

/**
 * minimatch with node's own options for `path.matchesGlob` (no negation, no comments, a backslash is
 * a path character, POSIX) plus `dot: true`, which node does not expose.
 */
const PROTECTED_OPTIONS = {
  dot: true,
  nonegate: true,
  nocomment: true,
  windowsPathsNoEscape: true,
  platform: "linux",
} as const;

/** Protected: under `.git`, or matched by one of `globs` with `dot: true`. */
export const isProtected = (path: string, globs: readonly string[]): boolean =>
  touchesGitDir(path) || globs.some((glob) => minimatch(path, glob, PROTECTED_OPTIONS));

/** Allowed: not under `.git`, and matched by one of `globs`. */
export const isAllowed = (path: string, globs: readonly string[]): boolean =>
  !touchesGitDir(path) && globs.some((glob) => matchesGlob(path, glob));

/** A path from git, shown only when it is made of plain path characters (I9: the desk's own words). */
export const shown = (path: string): string =>
  RepoPathSchema.safeParse(path).success ? path : "<unprintable path>";
