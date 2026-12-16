/**
 * `ForgePort` and `MergePort` over GitHub's REST API (RELE-22, RELE-63). A pull request GitHub
 * says does not exist is null (J1 `lease_invalid`) only once the repo itself is visible: GitHub answers 404 too for a repo the
 * credential cannot see, and that is the desk's misconfiguration, so it throws (the judge records
 * nothing and asks again), as does every other failure of the call. A merge is a squash with the
 * judged head as the expected sha: GitHub refuses it (409) when the branch moved since.
 */

import { z } from "zod";

import type { ForgePort, MergeOutcome, MergePort, PullRequestFacts } from "../ports.js";
import { discard, GithubError, rateLimited, refusal, repoPathOrNull, type GithubApi } from "./api.js";

const PULL_URL = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/([1-9]\d{0,9})$/;

const COMMIT = /^[0-9a-f]{40}$/;
const MergedSchema = z.object({ merged: z.literal(true), sha: z.string().regex(COMMIT) });

const RepoSchema = z.object({ full_name: z.string() });
const PullSchema = z.object({
  head: z.object({ ref: z.string(), sha: z.string(), repo: RepoSchema.nullable() }),
  base: z.object({ repo: RepoSchema }),
});

export class GithubForge implements ForgePort, MergePort {
  constructor(private readonly api: GithubApi) {}

  async pullRequest(url: string): Promise<PullRequestFacts | null> {
    const match = PULL_URL.exec(url);
    const repo = repoPathOrNull(match?.[1] ?? "");
    // Not a GitHub pull request URL: there is no such pull request.
    if (match === null || repo === null) return null;
    const res = await this.api.get(`${repo}/pulls/${match[2] ?? ""}`);
    if (res.status === 404) return this.#missing(res, repo);
    const pull = PullSchema.safeParse(await this.api.json(res, "pull request"));
    if (!pull.success) throw new GithubError("github: pull request: an answer of an unexpected shape");
    const { head, base } = pull.data;
    // `head.ref` is the bare branch name; `head.repo` is null when the fork it came from is gone.
    return { headRef: head.ref, headRepo: head.repo?.full_name ?? "", repo: base.repo.full_name, headSha: head.sha };
  }

  async merge(url: string, headSha: string): Promise<MergeOutcome> {
    if (!COMMIT.test(headSha)) throw new GithubError("github: merge: the head is not a commit id");
    const match = PULL_URL.exec(url);
    const repo = repoPathOrNull(match?.[1] ?? "");
    if (match === null || repo === null) return { merged: false, reason: "not_mergeable" };
    const res = await this.api.put(`${repo}/pulls/${match[2] ?? ""}/merge`, { merge_method: "squash", sha: headSha });
    if (res.ok) {
      const merged = MergedSchema.safeParse(await this.api.json(res, "merge"));
      if (!merged.success) throw new GithubError("github: merge: an answer of an unexpected shape");
      return { merged: true, sha: merged.data.sha };
    }
    return notMerged(res);
  }

  /** A 404 is «no such pull request» only when the repo answers: else the call throws. */
  async #missing(res: Response, repo: string): Promise<null> {
    discard(res);
    await this.api.json(await this.api.get(repo), "repo");
    return null;
  }
}

/** A refused merge as its closed reason; a rate limit or any other status throws (retried later). */
function notMerged(res: Response): MergeOutcome {
  discard(res);
  if (res.status === 409) return { merged: false, reason: "head_moved" };
  if (res.status === 405 || res.status === 422) return { merged: false, reason: "not_mergeable" };
  if ((res.status === 403 && !rateLimited(res)) || res.status === 404) return { merged: false, reason: "forbidden" };
  throw refusal(res, "merge");
}
