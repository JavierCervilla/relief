/**
 * qa-adversario, round 1 of RELE-63 (auto_merge). The promise: with `auto_merge` on, the desk
 * squash-merges the pull request of an ACCEPTED submission, only at the head it judged; a merge that
 * cannot happen leaves the pull request for a person, a rate limit is retried, an outcome is settled
 * once with what GitHub did, and a pull request that touches `.github/**` never gets here.
 *
 * Each case drives the real `GithubForge` over a fake `fetch` (no network) through `judgeTick`.
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GithubApi } from "../../../../src/desk/github/api.js";
import { GithubForge } from "../../../../src/desk/github/forge.js";
import type { JudgeDeps } from "../../../../src/desk/judge/judge.js";
import { judgeTick } from "../../../../src/desk/judge/tick.js";
import { leaseBranch, type Judgement } from "../../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "../../../desk/store/helpers.js";
import { ancestryGit, GREEN3, HEAD, MAIN_SIDE, REPRO, REPRO_COMMIT, REPRO_ID, reproReportOf } from "../../../desk/judge/repro-fakes.js";
import { FakeJudgeChecks, PR_URL } from "../../../desk/judge/scenarios.js";

const REPO = "javiercervilla/relief";
const MERGED = "b".repeat(40);
const PULL_API = "https://api.github.com/repos/javiercervilla/relief/pulls/7";
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const LATER = (["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }));
const PASSED: Judgement = { verdict: null, reason: null, steps: [...EARLY, ...LATER] };

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** A GitHub that holds one pull request and answers its GET and its merge PUT. */
class FakeGithub {
  merged = false;
  readonly puts: unknown[] = [];
  baseRef = "main";
  headRef = "";
  /** The answer to each PUT, in order; `lost` merges on GitHub's side and never answers. */
  putAnswers: Array<"merge" | "lost" | Response> = ["merge"];

  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if ((init?.method ?? "GET") === "GET" && url === PULL_API) return this.#pull();
    if (init?.method === "PUT" && url === `${PULL_API}/merge`) return this.#put(init);
    // RELE-63 round 4 fix: the desk asks whether the unit's base is on main; in these cases it is.
    if (url.startsWith("https://api.github.com/repos/javiercervilla/relief/compare/")) return json({ status: "behind" });
    return json({ message: "Not Found" }, 404);
  };

  #pull(): Response {
    return json({
      state: this.merged ? "closed" : "open",
      merged: this.merged,
      // RELE-63 round 1 fix: GitHub's pull request carries its merge commit and the base repo's
      // default branch, which the desk now reads before merging.
      merge_commit_sha: this.merged ? MERGED : null,
      head: { ref: this.headRef, sha: HEAD, repo: { full_name: REPO } },
      base: { ref: this.baseRef, repo: { full_name: REPO, default_branch: "main" } },
    });
  }

  #put(init: RequestInit): Promise<Response> {
    this.puts.push(JSON.parse(String(init.body)));
    // GitHub refuses a second merge of a merged pull request: 405, «not mergeable».
    if (this.merged) return Promise.resolve(json({ message: "Pull Request is not mergeable" }, 405));
    const answer = this.putAnswers.shift() ?? "merge";
    if (answer instanceof Response) return Promise.resolve(answer);
    this.merged = true;
    if (answer === "merge") return Promise.resolve(json({ merged: true, sha: MERGED, message: "Pull Request successfully merged" }));
    // Merged on GitHub's side, but the answer is lost: the call is aborted at the desk's time limit.
    return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
  }
}

let h: Harness;
let store: SqliteDeskStore;
let gh: FakeGithub;
let checks: FakeJudgeChecks;
beforeEach(() => {
  h = new Harness();
  store = h.open();
  gh = new FakeGithub();
  checks = new FakeJudgeChecks();
});
afterEach(() => h.dispose());

/** The desk as `buildJudge` wires it: one GithubForge reads the pull request and merges it. */
function deskDeps(timeoutMs = 10_000): JudgeDeps {
  const forge = new GithubForge(new GithubApi({ token: "ghs_test", fetch: gh.fetch, timeoutMs }));
  const config = { repo: REPO, auto_merge: true } as JudgeDeps["config"];
  return { config, git: ancestryGit(MAIN_SIDE), forge, checks, runs: checks, merger: forge };
}

/** A submission on unit 1 with J1-J3 passed and a delivery whose repro does not reproduce. */
async function readyToAccept(deps: JudgeDeps): Promise<string> {
  store.seed(unitFixture(1));
  const lease = leaseId(next(store, "alice"));
  gh.headRef = leaseBranch(lease);
  const sent = store.submit({ handle: "alice", idempotencyKey: "adv-merge-1", request: { lease_id: lease, pr_url: PR_URL, head_sha: HEAD } });
  if ("error" in sent) throw new Error(sent.error);
  store.recordJudgement(sent.submission.id, PASSED);
  await judgeTick(store, deps, h.clock.now());
  const repros = [{ path: REPRO, test_id: REPRO_ID, class: "regression" as const, claim: "it breaks" }];
  const delivery = { schema: "relevo.desk.repros/v1" as const, submission_id: sent.submission.id, head_sha: HEAD, repro_commit: REPRO_COMMIT, repros };
  expect(store.deliverRepros({ adversary: "eve", delivery, blobs: { [REPRO]: "f".repeat(40) } })).toBe("recorded");
  checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: GREEN3, base: GREEN3 }]));
  return sent.submission.id;
}

function mergeRow(id: string): { outcome: string | null; merge_sha: string | null } | undefined {
  const db = new DatabaseSync(h.path, { readOnly: true });
  try {
    return db.prepare("SELECT outcome, merge_sha FROM merges WHERE submission_id = ?").get(id) as
      | { outcome: string | null; merge_sha: string | null }
      | undefined;
  } finally {
    db.close();
  }
}

describe("A7 · the branch the desk merges into", () => {
  // BLOCKER: J1 and J6 read the pull request's head, never its base, and the merge PUT squashes into
  // whatever base the pull request names. A pull request from the lease branch into `release` (or
  // any branch behind main) is judged against the unit's base_sha on main and then merged by the
  // desk's credential into a branch nobody chose, carrying every main commit since that branch
  // forked, `.github/**` included: content the judge never scoped.
  it("a pull request whose base is not the unit's branch is never merged by the desk", async () => {
    gh.baseRef = "release";
    const deps = deskDeps();
    const id = await readyToAccept(deps);
    await judgeTick(store, deps, h.clock.now());
    expect(store.submission("alice", id)?.verdict).toBe("ACCEPTED");
    expect(gh.puts).toEqual([]);
  });
});

describe("A6 · a merge whose answer is lost", () => {
  // HARDENING: the PUT merges on GitHub's side, the answer does not arrive within the call limit,
  // and the next pass gets 405 for the pull request it merged itself: the row says not_mergeable
  // with no merge commit, and stderr says the pull request waits for a person.
  it("fix-forward: a merge the desk did is recorded as merged after the retry", async () => {
    gh.putAnswers = ["lost"];
    const deps = deskDeps(50);
    const id = await readyToAccept(deps);
    await judgeTick(store, deps, h.clock.now());
    expect(gh.merged).toBe(true);
    expect(mergeRow(id)?.outcome).toBeNull();
    await judgeTick(store, deps, h.clock.now());
    // The retry reads the pull request first, sees it merged at the judged head, and sends no PUT.
    expect(gh.puts).toHaveLength(1);
    expect(mergeRow(id)).toEqual({ outcome: "merged", merge_sha: MERGED });
  });
});

describe("A5 · GitHub's secondary rate limit", () => {
  // HARDENING: GitHub documents that a secondary rate limit may come as 403 with neither
  // `retry-after` nor `x-ratelimit-remaining: 0`; the forge settles it as `forbidden` for good, and
  // the README promises a retry when GitHub limits.
  it("fix-forward: a 403 secondary rate limit is retried, not settled as forbidden", async () => {
    const limited = json(
      { message: "You have exceeded a secondary rate limit. Please wait a few minutes before you try again." },
      403,
      { "x-ratelimit-remaining": "4990" },
    );
    gh.putAnswers = [limited, "merge"];
    const deps = deskDeps();
    const id = await readyToAccept(deps);
    await judgeTick(store, deps, h.clock.now());
    expect(mergeRow(id)?.outcome).toBeNull();
    await judgeTick(store, deps, h.clock.now());
    expect(mergeRow(id)?.outcome).toBe("merged");
  });
});
