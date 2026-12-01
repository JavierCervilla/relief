/**
 * Linear matching of one glob segment against the `.git` directory name, with no RegExp built from
 * the glob. A RegExp turned every `*` into `[^/]*` and backtracked combinatorially on a segment like
 * `.*.*.*…x` (seguridad, RELE-5 round 5); here the work is at most (tokens + 1) x 5 states, whatever
 * the glob.
 */

import { minimatch } from "minimatch";

type Token =
  | { kind: "star" }
  | { kind: "any" }
  | { kind: "char"; char: string }
  | { kind: "class"; test: RegExp };

/** The tokens of a segment, or null when a character class does not compile (`[z-a]`). */
export function tokenize(segment: string): Token[] | null {
  const tokens: Token[] = [];
  for (let i = 0; i < segment.length; i++) {
    const ch = segment[i] ?? "";
    const close = ch === "[" ? segment.indexOf("]", i + 1) : -1;
    if (ch === "*") tokens.push({ kind: "star" });
    else if (ch === "?") tokens.push({ kind: "any" });
    else if (close > i) {
      const test = classOf(segment.slice(i + 1, close));
      if (test === null) return null;
      tokens.push({ kind: "class", test });
      i = close;
    } else tokens.push({ kind: "char", char: ch.toLowerCase() });
  }
  return tokens;
}

/** A class tested against ONE character at a time, so it cannot backtrack. */
function classOf(body: string): RegExp | null {
  try {
    return new RegExp(`^[${body.replace(/[\\^]/g, "\\$&")}]$`, "i");
  } catch {
    return null;
  }
}

function accepts(token: Token, char: string): boolean {
  if (token.kind === "any" || token.kind === "star") return true;
  if (token.kind === "char") return token.char === char;
  return token.test.test(char);
}

/** The language `.git` followed by any number of dots (NTFS drops trailing dots), as a DFA. */
const GIT_DFA: ReadonlyArray<Readonly<Record<string, number>>> = [
  { ".": 1 },
  { g: 2 },
  { i: 3 },
  { t: 4 },
  { ".": 4 },
];
const GIT_ACCEPT = 4;

/**
 * Whether the segment can match `.git`, `.git.`, `.git..` and so on: a reachability walk over
 * (token index, DFA state) pairs. A `*` either ends (zero characters) or eats one more character and
 * stays.
 */
export function canNameGitDir(tokens: readonly Token[]): boolean {
  const seen = new Set<string>();
  const stack: Array<[number, number]> = [[0, 0]];
  while (stack.length > 0) {
    const [i, state] = stack.pop() ?? [0, 0];
    const key = `${i}:${state}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (i === tokens.length && state === GIT_ACCEPT) return true;
    stack.push(...successors(tokens, i, state));
  }
  return false;
}

/** The (token, state) pairs one step away: a `*` may end, or eat a character and stay. */
function successors(tokens: readonly Token[], i: number, state: number): Array<[number, number]> {
  const token = tokens[i];
  if (token === undefined) return [];
  const next: Array<[number, number]> = token.kind === "star" ? [[i + 1, state]] : [];
  for (const [char, target] of Object.entries(GIT_DFA[state] ?? {})) {
    if (accepts(token, char)) next.push([token.kind === "star" ? i : i + 1, target]);
  }
  return next;
}

/**
 * How the desk matches a repo path against a repo glob, everywhere (intake's test globs, the
 * judge's allowed and protected paths): the pinned minimatch 11 with node's own options for
 * `path.matchesGlob` (no negation, no comments, a backslash is a path character, POSIX), and `dot`
 * chosen by the caller. Node's matcher backtracks for seconds on a glob with several stars in one
 * segment against a long name (RELE-11 H8); minimatch answers at once.
 */
export function matchesRepoGlob(path: string, glob: string, dot: boolean): boolean {
  return minimatch(path, glob, { dot, nonegate: true, nocomment: true, windowsPathsNoEscape: true, platform: "linux" });
}
