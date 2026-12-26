/**
 * `ChecksPort` over GitHub's REST API (RELE-22). Conclusions come from the check runs of a commit
 * (or of a branch's latest commit), the latest run of each name; a run that has not completed is
 * null. All the names come from one listing of the commit's check runs, paged up to a cap: one
 * request per name spent intake's budget and GitHub's hourly quota on a long `required_checks`.
 * The workflow runs of a commit (permission `actions: read`) are paged up to a cap too, to find the
 * one a red check belongs to and run it again. Any call that fails throws.
 */

import { z } from "zod";

import type { ChecksPort, RetryRed } from "../ports.js";
import { GithubError, rateLimited, refusal, repoPath, type GithubApi } from "./api.js";

/** GitHub's largest page of check runs and of workflow runs. */
const PAGE = 100;
/** The most pages of check runs one commit is read through; a commit with more throws. */
export const MAX_CHECK_PAGES = 10;
/** The most pages of workflow runs one commit is read through; a commit with more throws. */
export const MAX_RUN_PAGES = 10;
/**
 * The most one page of check runs may weigh (RELE-56). Each run carries its `output`, whose
 * `summary` and `text` take up to 65 535 characters each, and the API has no field filter: 100
 * runs at that limit are about 13 MB of ASCII, so twice that leaves room for multi-byte text.
 * Past it the page throws, never a partial read.
 */
export const MAX_CHECK_PAGE_BYTES = 32 * 1024 * 1024;
/**
 * The most one page of workflow runs may weigh (RELE-58). Each run carries the commit's whole
 * message (`head_commit.message`) and two full repository objects, and the API has no field
 * filter: a run without its message is about 15 KB, so 100 runs fit a message of about 300 KB,
 * four times the 75 KB squash that filled the 8 MiB of other answers. Past it the page throws.
 */
export const MAX_RUN_PAGE_BYTES = 32 * 1024 * 1024;

/** A commit SHA or a branch name without `/`: nothing else goes in the path. */
const REF = /^(?![-.])[A-Za-z0-9._-]{1,100}$/;
/**
 * A default branch is any name `git check-ref-format --branch` takes (RELE-67: `release/2026+hotfix`
 * was refused): segments not empty, not starting with `.`, not ending with `.lock`; no `..`, `@{`,
 * control character, space or any of `~^:?*[\`; not starting with `-`, not ending with `.`, not `@`.
 * It goes in the path URL-encoded (GitHub takes both forms), so no character can leave its segment.
 */
// Git refuses control characters in a ref name: the class names them on purpose.
// eslint-disable-next-line no-control-regex
const BAD_REF_CHAR = /[\x00-\x20\x7f~^:?*[\\]/;
const isBranch = (name: string): boolean =>
  name.length > 0 &&
  name.length <= 100 &&
  !BAD_REF_CHAR.test(name) &&
  !name.includes("..") &&
  !name.includes("@{") &&
  name !== "@" &&
  !name.startsWith("-") &&
  !name.endsWith(".") &&
  name.split("/").every((part) => part !== "" && !part.startsWith(".") && !part.endsWith(".lock"));

const RepoSchema = z.object({ default_branch: z.string() });

const CheckRunsSchema = z.object({
  check_runs: z.array(z.object({
    id: z.number(), name: z.string(), status: z.string(), conclusion: z.string().nullable(),
    check_suite: z.object({ id: z.number() }).nullish(),
  })),
});
type CheckRun = z.infer<typeof CheckRunsSchema>["check_runs"][number];
const RunsSchema = z.object({
  workflow_runs: z.array(z.object({
    id: z.number(), name: z.string().nullable(), head_sha: z.string(), run_started_at: z.string().nullish(),
    run_attempt: z.number().nullish(), status: z.string().nullish(), check_suite_id: z.number().nullish(),
  })),
});
type WorkflowRun = z.infer<typeof RunsSchema>["workflow_runs"][number];

function shaped<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new GithubError(`github: ${what}: an answer of an unexpected shape`);
  return parsed.data;
}

const newest = <T extends { id: number }>(items: readonly T[]): T | undefined =>
  items.reduce<T | undefined>((a, b) => (a === undefined || b.id > a.id ? b : a), undefined);

interface Listing<T> {
  what: string;
  path: string;
  query: Record<string, string>;
  maxPages: number;
  maxBytes: number;
  items: (body: unknown) => T[];
  /** What must not change between two reads of page 1: the id, and what a rerun changes in place. */
  version: (item: T) => string;
}

async function readPage<T>(api: GithubApi, listing: Listing<T>, page: number, signal: AbortSignal): Promise<T[]> {
  const query = new URLSearchParams({ ...listing.query, per_page: String(PAGE), page: String(page) });
  const res = await api.get(`${listing.path}?${query.toString()}`, signal);
  return listing.items(await api.json(res, listing.what, listing.maxBytes));
}

/**
 * The pages of `listing` until a short one, and page 1 as it was read (null when it was the only
 * page). A full last page asks for the next: empty, the listing is complete; else it throws.
 */
async function readPages<T>(api: GithubApi, listing: Listing<T>, signal: AbortSignal): Promise<{ items: T[]; first: T[] | null }> {
  const items: T[] = [];
  let first: T[] = [];
  for (let page = 1; ; page++) {
    const got = await readPage(api, listing, page, signal);
    if (page === 1) first = got;
    if (page > listing.maxPages) {
      if (got.length > 0) throw new GithubError(`github: ${listing.what}: more than ${listing.maxPages} pages`);
      return { items, first };
    }
    items.push(...got);
    if (got.length < PAGE) return { items, first: page === 1 ? null : first };
  }
}

const samePage = <T>(listing: Listing<T>, a: readonly T[], b: readonly T[]): boolean =>
  a.length === b.length && a.every((item, i) => {
    const other = b[i];
    return other !== undefined && listing.version(item) === listing.version(other);
  });

/**
 * Every item of a paged listing, under one deadline for all its pages. One page is one answer;
 * several are read at several instants, so page 1 is read again at the end: if it moved (a rerun
 * landed on it), a later page may have lost what moved, and the whole listing is read once more.
 * A listing that moves again throws.
 */
async function list<T extends { id: number }>(api: GithubApi, listing: Listing<T>): Promise<T[]> {
  const signal = api.deadline();
  for (let tries = 1; ; tries++) {
    const { items, first } = await readPages(api, listing, signal);
    if (first === null || samePage(listing, first, await readPage(api, listing, 1, signal))) return items;
    if (tries === 2) throw new GithubError(`github: ${listing.what}: the listing changed while it was read`);
  }
}

export class GithubChecks implements ChecksPort {
  constructor(private readonly api: GithubApi) {}

  readonly #bases = new Map<string, string>();

  /**
   * RELE-62: the branch J5 compares a red with, the repo's default branch, read once per repo. A
   * desk works on repos with no `main` and no `staging`; it assumes neither.
   */
  async baseBranch(repo: string): Promise<string> {
    const known = this.#bases.get(repo);
    if (known !== undefined) return known;
    const body = shaped(RepoSchema, await this.api.json(await this.api.get(repoPath(repo)), "repo"), "repo");
    if (!isBranch(body.default_branch)) throw new GithubError("github: repo: the default branch is not a branch name");
    this.#bases.set(repo, body.default_branch);
    return body.default_branch;
  }

  async conclusions(repo: string, sha: string, names: readonly string[]): Promise<Record<string, string | null>> {
    if (!REF.test(sha) && !isBranch(sha)) throw new GithubError("github: check runs: not a commit or a branch name");
    // No prototype: a check named `__proto__` is an own entry like any other name.
    const out = Object.create(null) as Record<string, string | null>;
    if (names.length === 0) return out;
    const runs = await this.#checkRuns(repoPath(repo), sha);
    for (const name of names) {
      const run = newest(runs.filter((r) => r.name === name));
      out[name] = run?.status === "completed" ? run.conclusion : null;
    }
    return out;
  }

  /**
   * RELE-61. The workflow run of check `name` is the one of its check suite. Only a finished first
   * attempt is rerun (`rerun-failed-jobs`, which also runs again the jobs that need the failed
   * ones). 403 or 404 without a rate limit is a token without `actions: write` or a run GitHub no
   * longer reruns: `spent`, so the red is charged as before instead of waiting for the deadline.
   */
  async retryRed(repo: string, sha: string, name: string): Promise<RetryRed> {
    if (!REF.test(sha)) throw new GithubError("github: check runs: not a commit or a branch name");
    const path = repoPath(repo);
    const check = newest((await this.#checkRuns(path, sha)).filter((r) => r.name === name));
    // The red J5 read may be stale: a rerun that finished green since then, or one still going,
    // keeps J5 pending so the next tick reads the head again (RELE-65, CodeRabbit on #45).
    if (check !== undefined && (check.status !== "completed" || check.conclusion === "success")) return "running";
    const suite = check?.check_suite?.id;
    const run = suite === undefined ? undefined : (await this.#workflowRuns(path, sha)).find((r) => r.check_suite_id === suite);
    if (run === undefined) return "spent";
    if (run.status !== "completed") return "running";
    if ((run.run_attempt ?? 1) !== 1) return "spent";
    const res = await this.api.post(`${path}/actions/runs/${String(run.id)}/rerun-failed-jobs`);
    if (res.ok) return "retried";
    if ((res.status === 403 || res.status === 404) && !rateLimited(res)) return "spent";
    throw refusal(res, "rerun failed jobs");
  }

  /** Every check run of `ref`, each page under the check-run budget. */
  #checkRuns(repo: string, ref: string): Promise<CheckRun[]> {
    return list(this.api, {
      what: "check runs",
      path: `${repo}/commits/${encodeURIComponent(ref)}/check-runs`,
      query: { filter: "latest" },
      maxPages: MAX_CHECK_PAGES,
      maxBytes: MAX_CHECK_PAGE_BYTES,
      items: (body) => shaped(CheckRunsSchema, body, "check runs").check_runs,
      version: (r) => String(r.id),
    });
  }

  /** Every workflow run on `sha`: the one sought may sit past runs of other workflows. */
  #workflowRuns(repo: string, sha: string): Promise<WorkflowRun[]> {
    return list(this.api, {
      what: "workflow runs",
      path: `${repo}/actions/runs`,
      query: { head_sha: sha },
      maxPages: MAX_RUN_PAGES,
      maxBytes: MAX_RUN_PAGE_BYTES,
      items: (body) => shaped(RunsSchema, body, "workflow runs").workflow_runs,
      // A rerun keeps the run's id and moves its start: the old reading would rerun a run already rerun.
      version: (r) => `${String(r.id)} ${String(r.run_started_at)}`,
    });
  }
}
