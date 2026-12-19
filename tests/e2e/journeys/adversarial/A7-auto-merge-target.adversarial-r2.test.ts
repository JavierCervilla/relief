/**
 * qa-adversario, round 2 of RELE-63 (auto_merge). Attacks only the round-1 fixes: the forge reads
 * the pull request before each merge and merges only an open one, at the judged head, into the
 * repo's default branch (else `wrong_base`); a 403 that says «rate limit» is retried; a merge whose
 * answer was lost is read back as merged.
 *
 * Each case drives the real `GithubForge` over a fake `fetch` (no network) through `judgeTick`.
 * Every case here was a HARDENING (fix-forward) held as `it.fails`; RELE-69 fixed them, and they
 * stay as permanent gates.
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
const REPO_API = "https://api.github.com/repos/javiercervilla/relief";
const PULL_API = `${REPO_API}/pulls/7`;
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const LATER = (["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }));
const PASSED: Judgement = { verdict: null, reason: null, steps: [...EARLY, ...LATER] };

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

/** A GitHub that holds one pull request in one repo and answers its GET and its merge PUT. */
class FakeGithub {
  merged = false;
  readonly puts: unknown[] = [];
  baseRef = "main";
  headRef = "";
  /** False: the credential cannot see the repo, and GitHub answers 404 for it and its pulls. */
  visible = true;
  /** The answer to each PUT, in order; `merge` merges. */
  putAnswers: Array<"merge" | Response> = ["merge"];

  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (!this.visible) return json({ message: "Not Found" }, 404);
    if (method === "GET" && url === REPO_API) return json({ full_name: REPO, default_branch: "main" });
    if (method === "GET" && url === PULL_API) return this.#pull();
    // The unit's base is on main (RELE-63 round 4 added this read; RELE-69 asks it from main).
    if (method === "GET" && url.startsWith(`${REPO_API}/compare/main...`)) return json({ status: "behind" });
    if (method === "PUT" && url === `${PULL_API}/merge`) return this.#put(init);
    return json({ message: "Not Found" }, 404);
  };

  #pull(): Response {
    return json({
      state: this.merged ? "closed" : "open",
      merged: this.merged,
      merge_commit_sha: this.merged ? MERGED : null,
      head: { ref: this.headRef, sha: HEAD, repo: { full_name: REPO } },
      base: { ref: this.baseRef, repo: { full_name: REPO, default_branch: "main" } },
    });
  }

  #put(init: RequestInit | undefined): Response {
    this.puts.push(JSON.parse(String(init?.body)));
    if (this.merged) return json({ message: "Pull Request is not mergeable" }, 405);
    const answer = this.putAnswers.shift() ?? "merge";
    if (answer instanceof Response) return answer;
    this.merged = true;
    return json({ merged: true, sha: MERGED, message: "Pull Request successfully merged" });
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
function deskDeps(): JudgeDeps {
  const forge = new GithubForge(new GithubApi({ token: "ghs_test", fetch: gh.fetch, timeoutMs: 10_000 }));
  const config = { repo: REPO, auto_merge: true } as JudgeDeps["config"];
  return { config, git: ancestryGit(MAIN_SIDE), forge, checks, runs: checks, merger: forge };
}

/** A submission on unit 1 with J1-J3 passed and a delivery whose repro does not reproduce. */
async function readyToAccept(deps: JudgeDeps): Promise<string> {
  store.seed(unitFixture(1));
  const lease = leaseId(next(store, "alice"));
  gh.headRef = leaseBranch(lease);
  const sent = store.submit({ handle: "alice", idempotencyKey: "adv-merge-r2", request: { lease_id: lease, pr_url: PR_URL, head_sha: HEAD } });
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

describe("A7 · a pull request already merged into another branch", () => {
  // HARDENING: `beforeMerge` asks `merged` before it asks the base, so a pull request merged at the
  // judged head into `release` (by a person, or by the desk's own PUT inside the declared GET-PUT
  // window) settles as `merged` with that merge commit: the row says the desk merged into the
  // default branch, and the log says nothing waits for a person.
  it("fixed in RELE-69: a merge at the judged head into a branch that is not the default one is not recorded as merged", async () => {
    const deps = deskDeps();
    const id = await readyToAccept(deps);
    gh.baseRef = "release";
    gh.merged = true;
    await judgeTick(store, deps, h.clock.now());
    expect(store.submission("alice", id)?.verdict).toBe("ACCEPTED");
    expect(gh.puts).toEqual([]);
    expect(mergeRow(id)?.outcome).not.toBe("merged");
  });
});

describe("A5 · a secondary rate limit worded the older way", () => {
  // HARDENING: the round-1 fix reads «rate limit» in the 403's body. GitHub's secondary limit has
  // also been answered as «You have triggered an abuse detection mechanism», with no rate-limit
  // header and a documentation_url spelled `rate-limits` (a hyphen): the regex misses both, and the
  // merge settles as `forbidden` for good instead of being retried.
  it("fixed in RELE-69: a 403 abuse-detection limit is retried, not settled as forbidden", async () => {
    const limited = json(
      {
        message: "You have triggered an abuse detection mechanism. Please wait a few minutes before you try again.",
        documentation_url: "https://docs.github.com/rest/overview/rate-limits-for-the-rest-api#about-secondary-rate-limits",
      },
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

describe("A6 · the pre-merge read of a repo the credential cannot see", () => {
  // HARDENING: `#state` reads any 404 of the pull request as «there is none» and settles the merge
  // as `not_mergeable`. The same file's `#missing` says a 404 means that only once the repo
  // answers: a 404 for a repo the credential cannot see is the desk's misconfiguration, and it
  // throws so the next pass asks again. A token rotated to a narrower repo selection settles every
  // queued merge for good, under a reason that blames the pull request.
  it("fixed in RELE-69: a 404 from a repo the credential cannot see is retried, not settled", async () => {
    // The accepting pass reads the pull request (J6), so the repo is still visible there; its merge
    // PUT gets a 502 and is left queued for the next pass.
    gh.putAnswers = [json({ message: "Bad Gateway" }, 502), "merge"];
    const deps = deskDeps();
    const id = await readyToAccept(deps);
    await judgeTick(store, deps, h.clock.now());
    expect(store.submission("alice", id)?.verdict).toBe("ACCEPTED");
    expect(mergeRow(id)?.outcome).toBeNull();
    gh.visible = false;
    await judgeTick(store, deps, h.clock.now());
    expect(mergeRow(id)?.outcome).toBeNull();
    gh.visible = true;
    await judgeTick(store, deps, h.clock.now());
    expect(mergeRow(id)?.outcome).toBe("merged");
  });
});
