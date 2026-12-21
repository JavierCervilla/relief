/**
 * `ForgePort` and `MergePort` over GitHub's REST API (RELE-22, RELE-63). A pull request GitHub
 * says does not exist is null (J1 `lease_invalid`) only once the repo itself is visible: GitHub answers 404 too for a repo the
 * credential cannot see, and that is the desk's misconfiguration, so it throws (the judge records
 * nothing and asks again), as does every other failure of the call. A merge is a squash with the
 * judged head as the expected sha: GitHub refuses it (409) when the branch moved since. Before it,
 * the pull request is read again: the desk merges only an open one, at the judged head, into the
 * repo's default branch (RELE-63 round 1: the PUT guards the head, not the branch it lands on),
 * and only when the unit's base is on that branch (round 4: a base taken from another branch would
 * land that branch's unmerged commits, which the judge never measured). A 405 that says the base
 * branch moved is retried: another merge of the same pass moved it, and so is GitHub's secondary
 * rate limit in any of its wordings (RELE-69).
 */

import { z } from "zod";

import type { ForgePort, MergeOutcome, MergePort, PullRequestFacts } from "../ports.js";
import { discard, GithubError, MAX_JSON_BYTES, rateLimited, readCapped, refusal, repoPathOrNull, type GithubApi } from "./api.js";

/**
 * The largest compare answer read (RELE-69). Asked from the default branch to a base on it, the
 * merge base is the base itself, so the answer lists no commit and no file, only the two commits
 * it compares, each message up to twice (a signed one repeats it in its payload). Round 1, A5: a
 * 65 KiB squash message crossed 256 KiB that way, so the cap is the general JSON one.
 */
export const MAX_COMPARE_BYTES = MAX_JSON_BYTES;

const PULL_URL = /^https:\/\/github\.com\/([^/]+\/[^/]+)\/pull\/([1-9]\d{0,9})$/;

const COMMIT = /^[0-9a-f]{40}$/;
const MergedSchema = z.object({ merged: z.literal(true), sha: z.string().regex(COMMIT) });
/** What the desk reads of a pull request before merging it, and after a refused merge. */
const PullStateSchema = z.object({
  state: z.string(),
  merged: z.boolean(),
  merge_commit_sha: z.string().nullable(),
  head: z.object({ sha: z.string() }),
  base: z.object({ ref: z.string(), repo: z.object({ default_branch: z.string() }) }),
});
type PullState = z.infer<typeof PullStateSchema>;
/** `compare/{branch}...{base}`: `behind` or `identical` when `base` is already on `branch`. */
const CompareSchema = z.object({ status: z.string() });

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

  async merge(url: string, headSha: string, baseSha: string): Promise<MergeOutcome> {
    if (!COMMIT.test(headSha) || !COMMIT.test(baseSha)) throw new GithubError("github: merge: the head or base is not a commit id");
    const match = PULL_URL.exec(url);
    const repo = repoPathOrNull(match?.[1] ?? "");
    if (match === null || repo === null) return { merged: false, reason: "not_mergeable" };
    const pull = `${repo}/pulls/${match[2] ?? ""}`;
    const state = await this.#state(repo, pull);
    const before = beforeMerge(state, headSha);
    if (before !== null) return before;
    if (state !== null && !(await this.#onBranch(repo, baseSha, state.base.repo.default_branch))) {
      return { merged: false, reason: "wrong_base" };
    }
    const res = await this.api.put(`${pull}/merge`, { merge_method: "squash", sha: headSha });
    if (res.ok) {
      const merged = MergedSchema.safeParse(await this.api.json(res, "merge"));
      if (!merged.success) throw new GithubError("github: merge: an answer of an unexpected shape");
      return { merged: true, sha: merged.data.sha };
    }
    const refused = await notMerged(res);
    // A 405 for a pull request already merged at this head: a merge whose answer was lost.
    return refused.merged === false && refused.reason === "not_mergeable" ? (doneAt(await this.#state(repo, pull), headSha) ?? refused) : refused;
  }

  /** The judge's merge watch: the merge commit of a pull request merged at `headSha`, else null. */
  async mergedAt(url: string, headSha: string): Promise<string | null> {
    const match = PULL_URL.exec(url);
    const repo = repoPathOrNull(match?.[1] ?? "");
    if (match === null || repo === null || !COMMIT.test(headSha)) return null;
    const done = doneAt(await this.#state(repo, `${repo}/pulls/${match[2] ?? ""}`), headSha);
    return done?.merged === true ? done.sha : null;
  }

  /** The pull request as the desk merges it, or null when GitHub says there is none (#missing). */
  async #state(repo: string, pull: string): Promise<PullState | null> {
    const res = await this.api.get(pull);
    if (res.status === 404) return this.#missing(res, repo);
    const state = PullStateSchema.safeParse(await this.api.json(res, "pull request"));
    if (!state.success) throw new GithubError("github: pull request: an answer of an unexpected shape");
    return state.data;
  }

  /**
   * Whether `baseSha` is an ancestor of (or is) `branch`. Compared from the branch, so a base on it
   * gives a small answer; one over MAX_COMPARE_BYTES lists commits or files, so the base is off the
   * branch. A base GitHub does not know is not on it, once the repo answers (#missing).
   */
  async #onBranch(repo: string, baseSha: string, branch: string): Promise<boolean> {
    const res = await this.api.get(`${repo}/compare/${encodeURIComponent(branch)}...${baseSha}?per_page=1`);
    if (res.status === 404) {
      await this.#missing(res, repo);
      return false;
    }
    if (!res.ok) {
      discard(res);
      throw refusal(res, "compare");
    }
    const body = await readCapped(res, MAX_COMPARE_BYTES);
    if (body === null) return false;
    const compare = CompareSchema.safeParse(parsed(body));
    if (!compare.success) throw new GithubError("github: compare: an answer of an unexpected shape");
    return compare.data.status === "behind" || compare.data.status === "identical";
  }

  /** A 404 is «no such pull request» only when the repo answers: else the call throws. */
  async #missing(res: Response, repo: string): Promise<null> {
    discard(res);
    await this.api.json(await this.api.get(repo), "repo");
    return null;
  }
}

/** JSON bytes as a value, or undefined when they are not JSON (the schema then refuses it). */
function parsed(body: Uint8Array): unknown {
  try {
    return JSON.parse(Buffer.from(body).toString("utf8")) as unknown;
  } catch {
    return undefined;
  }
}

/**
 * The merge commit of a pull request already merged at `headSha` into the repo's default branch, as
 * merged; else null (RELE-69: a merge into another branch is not the desk's).
 */
function doneAt(state: PullState | null, headSha: string): MergeOutcome | null {
  const sha = state?.merge_commit_sha ?? "";
  if (state?.merged !== true || state.base.ref !== state.base.repo.default_branch) return null;
  return state.head.sha === headSha && COMMIT.test(sha) ? { merged: true, sha } : null;
}

/**
 * What the pull request as read decides before any merge: merged already at this head (a lost
 * answer), not open, another head, or a base that is not the repo's default branch. Null: merge it.
 */
function beforeMerge(state: PullState | null, headSha: string): MergeOutcome | null {
  if (state === null) return { merged: false, reason: "not_mergeable" };
  if (state.merged) return doneAt(state, headSha) ?? { merged: false, reason: "not_mergeable" };
  if (state.state !== "open") return { merged: false, reason: "not_mergeable" };
  if (state.head.sha !== headSha) return { merged: false, reason: "head_moved" };
  if (state.base.ref !== state.base.repo.default_branch) return { merged: false, reason: "wrong_base" };
  return null;
}

/** The wordings GitHub has used for its secondary rate limit (RELE-69: «abuse detection» too). */
const SECONDARY_LIMIT = /rate[ -]limit|abuse detection/i;

/**
 * GitHub's secondary rate limit may come as a 403 with no rate-limit header, only its message. A
 * body too large to read is not known to be a refusal, so it counts as a limit and is retried.
 */
async function secondaryLimit(res: Response): Promise<boolean> {
  const body = await readCapped(res, 4096);
  return body === null || SECONDARY_LIMIT.test(Buffer.from(body).toString("utf8"));
}

/** GitHub's 405 «Base branch was modified. Review and try the merge again.»: transient. */
async function baseModified(res: Response): Promise<boolean> {
  const body = await readCapped(res, 4096);
  return body !== null && /base branch was modified/i.test(Buffer.from(body).toString("utf8"));
}

/** A refused merge as its closed reason; a rate limit or any other status throws (retried later). */
async function notMerged(res: Response): Promise<MergeOutcome> {
  if (res.status === 403 && !rateLimited(res) && !(await secondaryLimit(res))) return { merged: false, reason: "forbidden" };
  if (res.status === 405 && (await baseModified(res))) throw refusal(res, "merge");
  discard(res);
  if (res.status === 409) return { merged: false, reason: "head_moved" };
  if (res.status === 405 || res.status === 422) return { merged: false, reason: "not_mergeable" };
  if (res.status === 404) return { merged: false, reason: "forbidden" };
  throw refusal(res, "merge");
}
