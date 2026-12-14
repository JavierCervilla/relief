/**
 * J1, the lease (design doc RELE-4 §4): the lease is live and the sender's; the pull request is in
 * the unit's repo, its head branch is the lease's (`relevo/leases/<lease_id>`) in the unit's repo (never a
 * fork's, RELE-22), its head is the
 * submitted `head_sha`, and it is the only one of the lease (nor is it another lease's). The branch,
 * not the GitHub author, says whose work it is (RELE-54): every agent may share one account, and
 * only the lease's holder can submit on the lease, so another agent's pull request never counts. Every failure is `lease_invalid`, and a lease that is
 * unknown reads the same as someone else's: the sender learns nothing about other leases.
 */

import type { ForgePort, PullRequestFacts } from "../ports.js";
import { leaseBranch, type SubmissionCase } from "../store/desk-store.js";
import type { Unit } from "../unit.js";
import type { Red } from "./red.js";

const invalid = (detail: string): Red => ({ reason: "lease_invalid", detail });

/** `owner/name` of a `https://github.com/<owner>/<name>/pull/<n>` (the contract checked its shape). */
const repoOfUrl = (url: string): string => url.split("/").slice(3, 5).join("/");

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

function prProblem(c: SubmissionCase, unit: Unit, pr: PullRequestFacts | null): Red | null {
  if (pr === null) return invalid("no such pull request");
  if (!same(pr.repo, unit.repo)) return invalid("the pull request is not in the unit's repo");
  const branch = leaseBranch(c.lease_id);
  if (!same(pr.headRepo, unit.repo)) return invalid("the pull request's head branch is not in the unit's repo");
  if (pr.headRef !== branch) return invalid(`the pull request's head branch is not ${branch}`);
  if (pr.headSha !== c.head_sha) return invalid("the pull request's head is not head_sha");
  return null;
}

/** The unit when J1 passes, else the red. A forge that cannot be reached throws (not the agent's fault). */
export async function leaseStep(c: SubmissionCase, forge: ForgePort): Promise<Unit | Red> {
  const unit = c.unit;
  if (unit === null) return invalid("the lease is not a live lease of yours");
  if (!same(repoOfUrl(c.pr_url), unit.repo)) return invalid("the pull request is not in the unit's repo");
  const problem = prProblem(c, unit, await forge.pullRequest(c.pr_url));
  if (problem !== null) return problem;
  // After the forge, not before: the reservation was taken at submit, so the answer does not depend on it.
  if (c.prConflict) return invalid("one pull request per lease: the lease or the pull request is bound to another");
  return unit;
}
