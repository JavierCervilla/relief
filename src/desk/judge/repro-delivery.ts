/**
 * The checks of an adversarial delivery (RELE-13), run by the handler before anything is stored, on
 * the desk's own git: `repro_commit` has `head_sha` as its only parent and only ADDS plain test files
 * (intake's `fileProblem`), exactly the new repros plus the unit's ratchet, each ratchet repro with
 * the content it had when it entered. A commit the desk's clone does not have throws (`500`, nothing
 * stored: the adversary repeats the request). Every problem is said in the desk's own words.
 */

import type { DeskConfig } from "../config.js";
import { fileProblem } from "../intake-checks.js";
import type { GitPort } from "../ports.js";
import type { AdversarialTarget, ReproDelivery } from "../store/desk-store.js";
import { shown } from "./paths.js";

export type DeliveryCheck = { blobs: Record<string, string> } | { problem: string };

const problem = (why: string): DeliveryCheck => ({ problem: why });

/** What the delivery says before git is asked: the submission, its head, and whether there is anything to run. */
function shapeProblem(delivery: ReproDelivery, target: AdversarialTarget): DeliveryCheck | null {
  if (!target.waiting) return problem("the submission does not wait for the adversarial pass");
  if (delivery.head_sha !== target.head_sha) return problem("head_sha is not the submission's head");
  const kept = new Set(target.kept.map((k) => k.path));
  const again = delivery.repros.find((r) => kept.has(r.path));
  if (again !== undefined) return problem(`a new repro on a ratchet path: ${shown(again.path)}`);
  const nothing = delivery.repros.length === 0 && target.kept.length === 0;
  if ((delivery.repro_commit === null) !== nothing) {
    return problem("repro_commit is null exactly when there are no new repros and no ratchet repros");
  }
  return null;
}

/** The files `repro_commit` adds are plain test files, exactly the new repros plus the ratchet. */
async function diffProblem(delivery: ReproDelivery, target: AdversarialTarget, commit: string, git: GitPort, config: DeskConfig) {
  const parents = await git.parents(commit);
  if (parents === null) throw new Error("the desk's clone lacks repro_commit");
  if (parents.length !== 1 || parents[0] !== target.head_sha) return problem("repro_commit must have head_sha as its only parent");
  const changes = await git.changes(target.head_sha, commit);
  if ("error" in changes) return problem("the diff of repro_commit is too large to read");
  for (const change of changes) {
    const rejection = fileProblem(change, config.test_globs);
    if (rejection !== null) return problem(rejection.detail);
  }
  const expected = new Set([...delivery.repros.map((r) => r.path), ...target.kept.map((k) => k.path)]);
  const added = new Set(changes.map((c) => c.path));
  const missing = [...expected].find((path) => !added.has(path));
  if (missing !== undefined) return problem(`repro_commit does not add ${shown(missing)}`);
  const extra = [...added].find((path) => !expected.has(path));
  return extra === undefined ? null : problem(`repro_commit adds a file that is not a repro: ${shown(extra)}`);
}

/** The blob id of each new repro; a ratchet repro whose content changed is a problem. */
async function blobsOf(delivery: ReproDelivery, target: AdversarialTarget, commit: string, git: GitPort): Promise<DeliveryCheck> {
  for (const k of target.kept) {
    if ((await git.blobId(commit, k.path)) !== k.blob_id) return problem(`a ratchet repro changed: ${shown(k.path)}`);
  }
  const blobs: Record<string, string> = {};
  for (const r of delivery.repros) {
    const blob = await git.blobId(commit, r.path);
    if (blob === null) throw new Error("the desk's clone lacks a file repro_commit adds");
    blobs[r.path] = blob;
  }
  return { blobs };
}

export async function checkDelivery(
  delivery: ReproDelivery,
  target: AdversarialTarget,
  deps: { git: GitPort; config: DeskConfig },
): Promise<DeliveryCheck> {
  const shape = shapeProblem(delivery, target);
  if (shape !== null) return shape;
  const commit = delivery.repro_commit;
  if (commit === null) return { blobs: {} };
  const diff = await diffProblem(delivery, target, commit, deps.git, deps.config);
  return diff ?? blobsOf(delivery, target, commit, deps.git);
}
