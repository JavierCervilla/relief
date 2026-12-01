/**
 * How the judge reads globs (J3): node's `path.matchesGlob`, the same matcher intake uses, which is
 * minimatch with `dot: false`. Each side fails closed. `allowed_paths` keep `dot: false`, so `*`,
 * `?` and `**` never match a segment that starts with a dot (`src/**` does not reach `src/.env`).
 * Protected globs are read with `dot: true`, so `**\/package.json` also catches
 * `.config/package.json`. On top of any glob, a path with a `.git` segment (any case, trailing
 * dots: `isGitDirName`) is never allowed and always protected, whatever a glob says.
 */

import { matchesGlob } from "node:path";

import { isGitDirName, RepoPathSchema } from "../primitives.js";

export const touchesGitDir = (path: string): boolean => path.split("/").some(isGitDirName);

/**
 * A character no `*` or `?` refuses and no glob writes, standing in for the dot that starts a
 * segment: node's matcher has no `dot` option, so `dot: true` is read by hiding those dots from it.
 */
const DOT = "\uE000";

/** Every dot that starts a segment of `path` becomes DOT. */
const hideDots = (path: string): string =>
  path
    .split("/")
    .map((segment) => (segment.startsWith(".") ? DOT + segment.slice(1) : segment))
    .join("/");

/** A class `[...]` at `i` with DOT added when it admits a dot, and where it ends; null if none. */
function classAt(glob: string, i: number): { text: string; end: number } | null {
  const close = glob.charAt(i) === "[" ? glob.indexOf("]", i + 1) : -1;
  if (close < 0) return null;
  const body = glob.slice(i + 1, close);
  return { text: `[${body.includes(".") ? body + DOT : body}]`, end: close };
}

/**
 * The same, in a glob: a literal dot that starts a segment (also as the first character of a brace
 * alternative that starts one) becomes DOT, and a class that admits a dot admits DOT too.
 */
function hideGlobDots(glob: string): string {
  let out = "";
  let segmentStart = true;
  let braceAtStart = false;
  for (let i = 0; i < glob.length; i++) {
    const ch = glob.charAt(i);
    const cls = classAt(glob, i);
    out += cls?.text ?? (ch === "." && segmentStart ? DOT : ch);
    i = cls?.end ?? i;
    if (ch === "{" || ch === "}") braceAtStart = ch === "{" && segmentStart;
    segmentStart = ch === "/" || (ch === "{" && segmentStart) || (ch === "," && braceAtStart);
  }
  return out;
}

/** Protected: under `.git`, or matched by one of `globs` with `dot: true`. */
export const isProtected = (path: string, globs: readonly string[]): boolean =>
  touchesGitDir(path) || globs.some((glob) => matchesGlob(hideDots(path), hideGlobDots(glob)));

/** Allowed: not under `.git`, and matched by one of `globs`. */
export const isAllowed = (path: string, globs: readonly string[]): boolean =>
  !touchesGitDir(path) && globs.some((glob) => matchesGlob(path, glob));

/** A path from git, shown only when it is made of plain path characters (I9: the desk's own words). */
export const shown = (path: string): string =>
  RepoPathSchema.safeParse(path).success ? path : "<unprintable path>";
