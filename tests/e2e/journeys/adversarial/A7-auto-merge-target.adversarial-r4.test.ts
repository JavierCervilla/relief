/**
 * qa-adversario, round 4 of RELE-63 (auto_merge), full pass. The promise (README): the desk merges
 * only an open pull request, at the judged head, «into the repo's default branch, which is the one
 * the judge measured the diff against».
 *
 * The judge measures `unit_commit..head_sha` (J3). The squash merge lands
 * `merge-base(default branch, head)..head`. The two are the same only when the unit's `base_sha` is
 * on the default branch, and nothing checks that: not intake (`intake-checks.ts`), not J1-J6, not the
 * pre-merge read. A real git repo here holds a unit based on another branch's commit.
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ExecGitPort } from "../../../../src/desk/git-port.js";
import { GithubApi } from "../../../../src/desk/github/api.js";
import { GithubForge } from "../../../../src/desk/github/forge.js";
import { judge, type JudgeDeps } from "../../../../src/desk/judge/judge.js";
import { judgeTick } from "../../../../src/desk/judge/tick.js";
import { leaseBranch } from "../../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "../../../desk/store/helpers.js";
import { FakeJudgeChecks, PR_URL } from "../../../desk/judge/scenarios.js";

const REPO = "javiercervilla/relief";
const MERGED = "b".repeat(40);
const PULL_API = "https://api.github.com/repos/javiercervilla/relief/pulls/7";
const WORKFLOW = ".github/workflows/deploy.yml";

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A real repo: main, another branch `release-prep` with a workflow, and the unit on top of it. */
class Repo {
  readonly dir = mkdtempSync(join(tmpdir(), "adv-r4-git-"));

  git(...args: string[]): string {
    const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
    return execFileSync("git", ["-C", this.dir, ...args], { env, encoding: "utf8" }).trim();
  }

  commit(files: Record<string, string>, message: string): string {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(this.dir, path)), { recursive: true });
      writeFileSync(join(this.dir, path), text);
    }
    this.git("add", "-A");
    this.git("commit", "-q", "-m", message);
    return this.git("rev-parse", "HEAD");
  }

  dispose(): void {
    rmSync(this.dir, { recursive: true, force: true });
  }
}

/** One pull request into `main` at `head`, from the lease's branch; it answers J1 and the merge. */
class FakeGithub {
  /** The merges GitHub did. */
  readonly puts: unknown[] = [];
  /** Refusals answered to the first PUTs, in order, before a PUT merges. */
  putAnswers: Response[] = [];
  headRef = "";
  constructor(private readonly head: string) {}

  readonly fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method === "GET" && url === PULL_API) {
      return json({
        state: this.puts.length > 0 ? "closed" : "open",
        merged: this.puts.length > 0,
        merge_commit_sha: this.puts.length > 0 ? MERGED : null,
        head: { ref: this.headRef, sha: this.head, repo: { full_name: REPO } },
        base: { ref: "main", repo: { full_name: REPO, default_branch: "main" } },
      });
    }
    // RELE-63 round 4 fix: the desk asks whether the unit's base is on main (from main, RELE-69); answered from the real repo.
    const compare = /\/compare\/main\.\.\.([0-9a-f]{40})\?per_page=1$/.exec(url);
    if (method === "GET" && compare !== null) {
      const base = compare[1] ?? "";
      if (base === repo.git("rev-parse", "main")) return json({ status: "identical" });
      return json({ status: repo.git("merge-base", base, "main") === base ? "behind" : "diverged" });
    }
    if (method === "PUT" && url === `${PULL_API}/merge`) {
      const answer = this.putAnswers.shift();
      if (answer !== undefined) return answer;
      this.puts.push(JSON.parse(String(init?.body)));
      return json({ merged: true, sha: MERGED, message: "Pull Request successfully merged" });
    }
    return json({ message: "Not Found" }, 404);
  };
}

let h: Harness;
let store: SqliteDeskStore;
let repo: Repo;
beforeEach(() => {
  h = new Harness();
  store = h.open();
  repo = new Repo();
});
afterEach(() => {
  h.dispose();
  repo.dispose();
});

interface Accepting {
  gh: FakeGithub;
  deps: JudgeDeps;
  id: string;
  head: string;
  base: string;
}

/**
 * A unit whose base is `release-prep`'s commit (`offMain`) or main's tip, solved and submitted, with
 * J1-J3 judged for real on the repo, J4-J5 green and a delivery with nothing to run: the next pass
 * writes ACCEPTED and tries the merge.
 */
async function accepting(offMain: boolean, putAnswers: Response[] = []): Promise<Accepting> {
  repo.git("init", "-q", "-b", "main");
  const tip = repo.commit({ "src/desk/store/lease.ts": "export const ttl = 10;\n" }, "main");
  repo.git("checkout", "-q", "-b", "release-prep");
  const other = repo.commit({ [WORKFLOW]: "on: push\njobs: {}\n" }, "someone's unmerged work");
  const base = offMain ? other : tip;
  repo.git("checkout", "-q", "-b", "unit", base);
  const unitCommit = repo.commit({ "tests/desk/lease-expiry.test.ts": "it('expires', () => {});\n" }, "red test");
  const head = repo.commit({ "src/desk/store/lease.ts": "export const ttl = 15;\n" }, "fix");
  repo.git("checkout", "-q", "main");

  store.seed({ ...unitFixture(1), base_sha: base, unit_commit: unitCommit });
  const lease = leaseId(next(store, "alice"));
  const gh = new FakeGithub(head);
  gh.headRef = leaseBranch(lease);
  gh.putAnswers = putAnswers;
  const forge = new GithubForge(new GithubApi({ token: "ghs_test", fetch: gh.fetch, timeoutMs: 10_000 }));
  const config = { repo: REPO, auto_merge: true, protected_paths: [], test_globs: ["tests/**"] } as unknown as JudgeDeps["config"];
  const deps: JudgeDeps = { config, git: new ExecGitPort(repo.dir), forge, checks: new FakeJudgeChecks(), merger: forge };

  const sent = store.submit({ handle: "alice", idempotencyKey: "adv-merge-r4", request: { lease_id: lease, pr_url: PR_URL, head_sha: head } });
  if ("error" in sent) throw new Error(sent.error);
  // J1-J3 for real, on the real repo: the fix is one allowed file, nothing protected.
  const early = await judge(sent.submission, deps);
  expect(early.steps.slice(0, 3).map((s) => s.status)).toEqual(["pass", "pass", "pass"]);
  store.recordJudgement(sent.submission.id, early);
  await judgeTick(store, deps, h.clock.now());
  const delivery = { schema: "relevo.desk.repros/v1" as const, submission_id: sent.submission.id, head_sha: head, repro_commit: null, repros: [] };
  expect(store.deliverRepros({ adversary: "eve", delivery, blobs: {} })).toBe("recorded");
  return { gh, deps, id: sent.submission.id, head, base };
}

function mergeOutcome(id: string): string | null | undefined {
  const db = new DatabaseSync(h.path, { readOnly: true });
  try {
    return (db.prepare("SELECT outcome FROM merges WHERE submission_id = ?").get(id) as { outcome: string | null } | undefined)?.outcome;
  } finally {
    db.close();
  }
}

describe("A7 · a unit based on a commit that is not on the default branch", () => {
  // BLOCKER: the squash merge into main carries everything of `release-prep` that main lacks (here a
  // workflow under `.github/**`, a protected path by default), which J3 never measured: J3 diffs
  // from `unit_commit`, which already holds it. The desk's credential writes it into main.
  it("the desk does not merge into the default branch content the judge did not measure", async () => {
    const { gh, deps, id, head, base } = await accepting(true);
    // What a squash into main lands: the unit's base is not on main, so its branch comes along.
    const landed = repo.git("merge-base", "main", head);
    expect(landed).not.toBe(base);
    expect(repo.git("diff", "--name-only", landed, head).split("\n")).toContain(WORKFLOW);

    await judgeTick(store, deps, h.clock.now());
    expect(store.submission("alice", id)?.verdict).toBe("ACCEPTED");
    expect(gh.puts).toEqual([]);
  });

  it("control: a unit based on main's tip is merged once", async () => {
    const { gh, deps, id } = await accepting(false);
    await judgeTick(store, deps, h.clock.now());
    expect(store.submission("alice", id)?.verdict).toBe("ACCEPTED");
    expect(gh.puts).toHaveLength(1);
    expect(mergeOutcome(id)).toBe("merged");
  });
});

describe("A4 · the base branch moved under the merge", () => {
  // HARDENING: several ACCEPTED in one pass merge one after the other, each moving main. GitHub can
  // refuse the next PUT with 405 «Base branch was modified. Review and try the merge again.», a
  // transient answer that asks for a retry. `notMerged` reads every 405 as `not_mergeable` and the
  // merge settles for good: the pull request waits for a person who has nothing to do.
  it("fix-forward: a 405 «Base branch was modified» is retried, not settled as not_mergeable", async () => {
    const moved = json({ message: "Base branch was modified. Review and try the merge again.", documentation_url: "https://docs.github.com/rest/pulls/pulls#merge-a-pull-request" }, 405);
    const { gh, deps, id } = await accepting(false, [moved]);
    await judgeTick(store, deps, h.clock.now());
    expect(store.submission("alice", id)?.verdict).toBe("ACCEPTED");
    expect(mergeOutcome(id)).toBeNull();
    await judgeTick(store, deps, h.clock.now());
    expect(gh.puts).toHaveLength(1);
    expect(mergeOutcome(id)).toBe("merged");
  });
});
