/**
 * J3, scope (design doc RELE-4 §4): the files the agent changed (`own-changes.ts`), as the desk's own
 * git computes them (I7, never the pull request's file list), must stay inside `allowed_paths` and out of
 * the protected paths, be plain text files with their mode unchanged, and add plus remove at most
 * `acceptance.diff_budget_lines` lines.
 *
 * Two reasons, and protected wins: when any touched path (a rename's old path included) is
 * protected or under `.git`, the reason is `protected_path`, whatever else is wrong; every other
 * failure (a file name that is not valid UTF-8, outside `allowed_paths`, binary, symlink, submodule,
 * mode change, over budget, a diff too large to read) is `scope_violation`.
 */

import { DEFAULT_PROTECTED_PATHS, type DeskConfig } from "../config.js";
import { MAX_BLOB_BYTES, type FileChange } from "../ports.js";
import type { Unit } from "../unit.js";
import type { JudgeDeps } from "./judge.js";
import { isAllowed, isProtected, shown } from "./paths.js";
import { ownChanges } from "./own-changes.js";
import type { Red } from "./red.js";

/** Symlink and submodule (gitlink): never touched by a fix, on either side of the change. */
const SPECIAL_MODES: ReadonlySet<string> = new Set(["120000", "160000"]);
/** The only mode a fix may add a file with. */
const REGULAR_FILE = "100644";

const scope = (detail: string): Red => ({ reason: "scope_violation", detail });

/**
 * The repo's defaults ∪ its extras and test globs ∪ the unit's own list ∪ its red test (a chore has
 * none, RELE-82). The unit
 * already carries the first three from intake; they are joined again so a unit stored otherwise
 * cannot drop them (the repo adds, never removes).
 */
export function protectedGlobs(unit: Unit, config: DeskConfig): string[] {
  const lists = [DEFAULT_PROTECTED_PATHS, config.protected_paths, config.test_globs, unit.protected_paths];
  const red = unit.red_test === null ? [] : [unit.red_test.path];
  return [...new Set([...lists.flat(), ...red])];
}

const touched = (c: FileChange): string[] => (c.oldPath === null ? [c.path] : [c.oldPath, c.path]);

function modeChanged(c: FileChange): boolean {
  if (c.status === "A") return c.newMode !== REGULAR_FILE;
  return c.status !== "D" && c.oldMode !== c.newMode;
}

/** What makes one file unfit, apart from where it is; null when it is a plain text change. */
function fileProblem(c: FileChange): string | null {
  const at = shown(c.path);
  if (SPECIAL_MODES.has(c.oldMode) || SPECIAL_MODES.has(c.newMode)) return `symlink or submodule: ${at}`;
  if (modeChanged(c)) return `mode change: ${at}`;
  if (c.status === "U" || c.status === "X") return `unreadable change: ${at}`;
  if (c.tooLarge) return `over ${MAX_BLOB_BYTES} bytes: ${at}`;
  if (c.binary) return `binary: ${at}`;
  return null;
}

/**
 * The port reads git's output as UTF-8, so every byte that is not valid UTF-8 in a file name reads
 * as U+FFFD: two such names can read the same, and the line count of one hides behind the other.
 * A name with U+FFFD is refused whole (fail closed), so every name J3 counts is the one git wrote.
 */
const UNREADABLE_NAME = "\uFFFD";

function scopeProblem(changes: readonly FileChange[], unit: Unit): Red | null {
  if (changes.flatMap(touched).some((path) => path.includes(UNREADABLE_NAME))) {
    return scope("a file name that is not valid UTF-8");
  }
  const outside = changes.flatMap(touched).find((path) => !isAllowed(path, unit.allowed_paths));
  if (outside !== undefined) return scope(`outside allowed_paths: ${shown(outside)}`);
  for (const change of changes) {
    const problem = fileProblem(change);
    if (problem !== null) return scope(problem);
  }
  const lines = changes.reduce((sum, c) => sum + c.lines, 0);
  const budget = unit.acceptance.diff_budget_lines;
  return lines > budget ? scope(`${lines} lines added and removed, over diff_budget_lines ${budget}`) : null;
}

export async function scopeStep(unit: Unit, headSha: string, deps: JudgeDeps): Promise<Red | null> {
  const { checks, config, git } = deps;
  const changes = await ownChanges(unit, headSha, await checks.baseBranch(unit.repo), git);
  if ("error" in changes) return scope("the diff of the submission is too large to read");
  const globs = protectedGlobs(unit, config);
  const hit = changes.flatMap(touched).find((path) => isProtected(path, globs));
  if (hit !== undefined) return { reason: "protected_path", detail: `protected path: ${shown(hit)}` };
  return scopeProblem(changes, unit);
}
