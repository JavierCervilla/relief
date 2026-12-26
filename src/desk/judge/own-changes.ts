/**
 * What J3 counts as the agent's (RELE-11): `unit_commit..head_sha`, or, when the head merged the
 * default branch since the unit's base, what differs from the default branch's side of that merge.
 * What `main` brought is then nobody's fault, and what the agent did to it still counts: a change of
 * `main` taken back in the merge differs from `main`.
 *
 * The merge base comes from the desk's own clone of the default branch, never from the agent, so a
 * commit that only looks like `main` moves nothing.
 */

import type { FileChange, GitPort } from "../ports.js";
import type { Unit } from "../unit.js";

type Changes = Awaited<ReturnType<GitPort["changes"]>>;

/** The default branch's commit the head merged, when it is past the unit's base and holds none of the unit's own. */
async function mergedMain(unit: Unit, headSha: string, branch: string, git: GitPort): Promise<string | null> {
  const main = await git.mergeBase(headSha, branch);
  if (main === null || main === unit.base_sha) return null;
  const pastBase = await git.isAncestor(unit.base_sha, main);
  const holdsUnit = await git.isAncestor(unit.unit_commit, main);
  return pastBase === true && holdsUnit === false ? main : null;
}

/** Whether the head has the file of `unit_commit` as it was added; `seen` is its change from `main`, if any. */
async function asAdded(added: FileChange, seen: FileChange | undefined, unit: Unit, headSha: string, git: GitPort): Promise<boolean> {
  if (seen !== undefined && (seen.oldPath !== null || seen.newMode !== added.newMode)) return false;
  const [theirs, ours] = await Promise.all([git.blobId(unit.unit_commit, added.path), git.blobId(headSha, added.path)]);
  return theirs !== null && theirs === ours;
}

export async function ownChanges(unit: Unit, headSha: string, branch: string, git: GitPort): Promise<Changes> {
  const main = await mergedMain(unit, headSha, branch, git);
  if (main === null) return git.changes(unit.unit_commit, headSha);
  const [own, unitFiles] = [await git.changes(main, headSha), await git.changes(unit.base_sha, unit.unit_commit)];
  if ("error" in own || "error" in unitFiles) return { error: "too_large" };
  // The unit's own files (its red test) are not on `main`: they are the agent's only when touched,
  // and one the head no longer has is in no diff from `main`, so each is looked at by name.
  const unitPaths = new Set(unitFiles.map((f) => f.path));
  const changes = own.filter((c) => !unitPaths.has(c.path));
  for (const added of unitFiles) {
    const seen = own.find((c) => c.path === added.path);
    if (!(await asAdded(added, seen, unit, headSha, git))) changes.push(seen ?? { ...added, status: "M" });
  }
  return changes;
}
