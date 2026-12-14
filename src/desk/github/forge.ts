/**
 * `ForgePort` over GitHub's REST API (RELE-22). A pull request GitHub says does not exist is null
 * (J1 `lease_invalid`) only once the repo itself is visible: GitHub answers 404 too for a repo the
 * credential cannot see, and that is the desk's misconfiguration, so it throws (the judge records
 * nothing and asks again), as does every other failure of the call.
 */

import { z } from "zod";

import type { ForgePort, PullRequestFacts } from "../ports.js";
import { discard, GithubError, repoPathOrNull, type GithubApi } from "./api.js";

const PULL_URL = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/([1-9]\d{0,9})$/;

const RepoSchema = z.object({ full_name: z.string() });
const PullSchema = z.object({
  head: z.object({ ref: z.string(), sha: z.string(), repo: RepoSchema.nullable() }),
  base: z.object({ repo: RepoSchema }),
});

export class GithubForge implements ForgePort {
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

  /** A 404 is «no such pull request» only when the repo answers: else the call throws. */
  async #missing(res: Response, repo: string): Promise<null> {
    discard(res);
    await this.api.json(await this.api.get(repo), "repo");
    return null;
  }
}
