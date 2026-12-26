/**
 * The GitHub adapters of `ForgePort` and `ChecksPort` (RELE-22) against a fake `fetch`, no network:
 * what each answer of GitHub becomes (facts, null or a throw the judge does not record), that every
 * call aborts its request past its own time limit, and that the token goes only to the API.
 */

import { describe, expect, it } from "vitest";

import { GithubApi, GithubError, MAX_JSON_BYTES } from "../../src/desk/github/api.js";
import { GithubChecks, MAX_CHECK_PAGE_BYTES, MAX_CHECK_PAGES, MAX_RUN_PAGE_BYTES, MAX_RUN_PAGES } from "../../src/desk/github/checks.js";
import { GithubForge } from "../../src/desk/github/forge.js";

const TOKEN = "ghs_0123456789abcdefghijABCDEFGHIJ";
const SHA = "9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d";
const PR = "https://github.com/javiercervilla/relief/pull/7";
const API = "https://api.github.com/repos/javiercervilla/relief";

interface Seen {
  url: string;
  method: string;
  headers: Record<string, string>;
  signal: AbortSignal | undefined;
}

type Answer = Response | ((seen: Seen) => Promise<Response>);

/** A fetch that answers by URL prefix (the first route that matches), and records every request. */
class FakeFetch {
  readonly seen: Seen[] = [];
  readonly routes: Array<[string, Answer]> = [];

  on(prefix: string, answer: Answer): this {
    this.routes.push([prefix, answer]);
    return this;
  }

  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const seen = { url, method: init?.method ?? "GET", headers: { ...(init?.headers as Record<string, string>) }, signal: init?.signal ?? undefined };
    this.seen.push(seen);
    const route = this.routes.find(([prefix]) => url.startsWith(prefix));
    if (route === undefined) return new Response("{}", { status: 599 });
    const [, answer] = route;
    // Each answer is read once: a clone would tee its body, and a tee's cancel waits for both halves.
    return typeof answer === "function" ? answer(seen) : answer;
  };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function ports(fake: FakeFetch, timeoutMs?: number) {
  const api = new GithubApi({ token: TOKEN, fetch: fake.fetch, ...(timeoutMs === undefined ? {} : { timeoutMs }) });
  return { forge: new GithubForge(api), checks: new GithubChecks(api) };
}

const pull = (over: Record<string, unknown> = {}) => ({
  head: { ref: "relevo/leases/L-0123456789", sha: SHA, repo: { full_name: "javiercervilla/relief" } },
  base: { repo: { full_name: "javiercervilla/relief" } },
  ...over,
});

describe("GithubForge", () => {
  it("reads the head branch bare, the head's repo and the base's repo", async () => {
    const fake = new FakeFetch().on(`${API}/pulls/7`, json(pull({ head: { ref: "relevo/leases/L-0123456789", sha: SHA, repo: { full_name: "someone/relief" } } })));
    expect(await ports(fake).forge.pullRequest(PR)).toEqual({
      headRef: "relevo/leases/L-0123456789",
      headRepo: "someone/relief",
      repo: "javiercervilla/relief",
      headSha: SHA,
    });
    expect(fake.seen[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it("a fork that was deleted has no head repo: it matches no unit", async () => {
    const fake = new FakeFetch().on(`${API}/pulls/7`, json(pull({ head: { ref: "x", sha: SHA, repo: null } })));
    expect((await ports(fake).forge.pullRequest(PR))?.headRepo).toBe("");
  });

  it("404 on the pull request of a repo the credential sees: there is no such pull request", async () => {
    const fake = new FakeFetch().on(`${API}/pulls/7`, json({ message: "Not Found" }, 404)).on(API, json({ full_name: "javiercervilla/relief" }));
    expect(await ports(fake).forge.pullRequest(PR)).toBeNull();
    expect(fake.seen.map((s) => s.url)).toEqual([`${API}/pulls/7`, API]);
  });

  it("404 on the repo too (a credential that cannot see it): throws, never null", async () => {
    const fake = new FakeFetch().on(API, json({ message: "Not Found" }, 404));
    await expect(ports(fake).forge.pullRequest(PR)).rejects.toThrow("github: repo: HTTP 404");
  });

  it.each([
    [401, {}, "HTTP 401"],
    [403, {}, "HTTP 403"],
    [403, { "x-ratelimit-remaining": "0" }, "HTTP 403 (rate limited)"],
    [403, { "retry-after": "60" }, "HTTP 403 (rate limited)"],
    [429, {}, "HTTP 429 (rate limited)"],
    [500, {}, "HTTP 500"],
  ] as const)("%i %o throws %s, without the token", async (status, headers, message) => {
    const fake = new FakeFetch().on(API, json({ message: `bad ${TOKEN}` }, status, headers));
    const error = await ports(fake).forge.pullRequest(PR).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(GithubError);
    expect((error as Error).message).toBe(`github: pull request: ${message}`);
    expect((error as Error).message).not.toContain(TOKEN);
  });

  it("an answer of another shape throws", async () => {
    const fake = new FakeFetch().on(API, json({ head: {} }));
    await expect(ports(fake).forge.pullRequest(PR)).rejects.toThrow(GithubError);
  });

  it("a URL that is not a GitHub pull request asks nothing: there is none", async () => {
    const fake = new FakeFetch();
    for (const url of ["https://gitlab.com/a/b/pull/1", "https://github.com/a/../pull/1", "https://github.com/a/b/pull/0"]) {
      expect(await ports(fake).forge.pullRequest(url)).toBeNull();
    }
    expect(fake.seen).toEqual([]);
  });

  it("aborts the request past its time limit: the call throws and the signal fired", async () => {
    let aborted = false;
    const fake = new FakeFetch().on(API, (seen) => new Promise<Response>((_, reject) => {
      seen.signal?.addEventListener("abort", () => {
        aborted = true;
        reject(seen.signal?.reason as Error);
      });
    }));
    await expect(ports(fake, 30).forge.pullRequest(PR)).rejects.toThrow();
    expect(aborted).toBe(true);
  });
});

const checkRuns = (runs: Array<{ id: number; name: string; status: string; conclusion: string | null }>) => json({ total_count: runs.length, check_runs: runs });

describe("GithubChecks.conclusions", () => {
  it("the latest run of each name; a run not completed is null, a name with no run null", async () => {
    const fake = new FakeFetch().on(`${API}/commits/${SHA}/check-runs?`, checkRuns([
      { id: 1, name: "build", status: "completed", conclusion: "failure" },
      { id: 3, name: "build", status: "completed", conclusion: "success" },
      { id: 4, name: "e2e", status: "in_progress", conclusion: null },
      { id: 2, name: "build", status: "completed", conclusion: "failure" },
      { id: 5, name: "lint-other", status: "completed", conclusion: "success" },
    ]));
    expect(await ports(fake).checks.conclusions("javiercervilla/relief", SHA, ["build", "e2e", "lint"])).toEqual({ build: "success", e2e: null, lint: null });
  });

  it("one listing of the commit's latest runs answers every name: one request, not one per name", async () => {
    const fake = new FakeFetch().on(API, checkRuns([{ id: 1, name: "build", status: "completed", conclusion: "success" }]));
    const names = Array.from({ length: 62 }, (_, i) => `check-${i}`);
    await ports(fake).checks.conclusions("javiercervilla/relief", SHA, names);
    expect(fake.seen).toHaveLength(1);
    const url = new URL(fake.seen[0]?.url ?? "");
    expect(url.pathname).toBe(`/repos/javiercervilla/relief/commits/${SHA}/check-runs`);
    expect(Object.fromEntries(url.searchParams)).toEqual({ filter: "latest", per_page: "100", page: "1" });
  });

  it("follows the pages: a full page asks for the next, and a run on page 2 decides", async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ id: 10 + i, name: `other-${i}`, status: "completed", conclusion: "success" }));
    const fake = new FakeFetch()
      .on(`${API}/commits/${SHA}/check-runs?filter=latest&per_page=100&page=1`, async () => checkRuns([{ id: 1, name: "build", status: "completed", conclusion: "failure" }, ...full.slice(1)]))
      .on(`${API}/commits/${SHA}/check-runs?filter=latest&per_page=100&page=2`, checkRuns([{ id: 500, name: "build", status: "completed", conclusion: "success" }]));
    expect(await ports(fake).checks.conclusions("javiercervilla/relief", SHA, ["build"])).toEqual({ build: "success" });
    // Two pages, then page 1 again to see that nothing moved between them.
    expect(fake.seen.map((s) => new URL(s.url).searchParams.get("page"))).toEqual(["1", "2", "1"]);
  });

  it(`a commit with more than ${MAX_CHECK_PAGES} full pages throws once page ${MAX_CHECK_PAGES + 1} says so`, async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ id: i, name: `other-${i}`, status: "completed", conclusion: "success" }));
    const fake = new FakeFetch().on(API, async () => checkRuns(full));
    await expect(ports(fake).checks.conclusions("javiercervilla/relief", SHA, ["build"])).rejects.toThrow(`more than ${MAX_CHECK_PAGES} pages`);
    expect(fake.seen).toHaveLength(MAX_CHECK_PAGES + 1);
  });

  it(`exactly ${MAX_CHECK_PAGES} full pages are within the cap: an empty page ${MAX_CHECK_PAGES + 1} ends the listing`, async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ id: i, name: i === 7 ? "build" : `other-${i}`, status: "completed", conclusion: "success" }));
    const fake = new FakeFetch()
      .on(`${API}/commits/${SHA}/check-runs?filter=latest&per_page=100&page=${MAX_CHECK_PAGES + 1}`, checkRuns([]))
      .on(API, async () => checkRuns(full));
    expect(await ports(fake).checks.conclusions("javiercervilla/relief", SHA, ["build"])).toEqual({ build: "success" });
    const pages = fake.seen.map((s) => new URL(s.url).searchParams.get("page"));
    expect(pages.slice(0, MAX_CHECK_PAGES + 1)).toEqual(Array.from({ length: MAX_CHECK_PAGES + 1 }, (_, i) => String(i + 1)));
  });

  it("one deadline for every page of the listing: pages that each fit the limit but not together throw", async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ id: 10 + i, name: `other-${i}`, status: "completed", conclusion: "success" }));
    const slow = (body: () => Response) => (seen: Seen) => new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => resolve(body()), 60);
      const abort = () => {
        clearTimeout(timer);
        reject(seen.signal?.reason as Error);
      };
      if (seen.signal?.aborted === true) abort();
      seen.signal?.addEventListener("abort", abort);
    });
    const fake = new FakeFetch()
      .on(`${API}/commits/${SHA}/check-runs?filter=latest&per_page=100&page=3`, slow(() => checkRuns([{ id: 1, name: "build", status: "completed", conclusion: "success" }])))
      .on(API, slow(() => checkRuns(full)));
    await expect(ports(fake, 150).checks.conclusions("javiercervilla/relief", SHA, ["build"])).rejects.toThrow();
  });

  it("a listing of several pages reads page 1 again: if it moved, the whole listing is read again", async () => {
    const full = (first: number) => Array.from({ length: 100 }, (_, i) => ({ id: first - i, name: `other-${i}`, status: "completed", conclusion: "success" }));
    let firstPages = 0;
    const fake = new FakeFetch()
      // A re-run of `build` lands on page 1 after it was read: the old run leaves page 2.
      .on(`${API}/commits/${SHA}/check-runs?filter=latest&per_page=100&page=1`, async () => checkRuns(firstPages++ === 0 ? full(1000) : [{ id: 2000, name: "build", status: "in_progress", conclusion: null }, ...full(1000).slice(0, 99)]))
      .on(`${API}/commits/${SHA}/check-runs?filter=latest&per_page=100&page=2`, async () => checkRuns(firstPages <= 1 ? [{ id: 5, name: "build", status: "completed", conclusion: "failure" }] : full(1000).slice(99)));
    expect(await ports(fake).checks.conclusions("javiercervilla/relief", SHA, ["build"])).toEqual({ build: null });
    expect(fake.seen.map((s) => new URL(s.url).searchParams.get("page"))).toEqual(["1", "2", "1", "1", "2", "1"]);
  });

  it("a listing that keeps moving while it is read throws, never a reading of two instants", async () => {
    let id = 1000;
    const page = () => Array.from({ length: 100 }, (_, i) => ({ id: id - i, name: `other-${i}`, status: "completed", conclusion: "success" }));
    const fake = new FakeFetch()
      .on(`${API}/commits/${SHA}/check-runs?filter=latest&per_page=100&page=1`, async () => {
        id += 1;
        return checkRuns(page());
      })
      .on(API, async () => checkRuns([]));
    await expect(ports(fake).checks.conclusions("javiercervilla/relief", SHA, ["build"])).rejects.toThrow("check runs: the listing changed while it was read");
  });

  it("a page of check runs is read under its own budget, past the 8 MiB of other answers, and throws past it", async () => {
    const text = "x".repeat(65_535);
    const runs = Array.from({ length: 70 }, (_, i) => ({ id: i + 1, name: i === 0 ? "build" : `shard-${i}`, status: "completed", conclusion: "success", output: { summary: text, text } }));
    const big = new FakeFetch().on(API, json({ check_runs: runs }));
    expect(JSON.stringify({ check_runs: runs }).length).toBeGreaterThan(MAX_JSON_BYTES);
    expect(await ports(big).checks.conclusions("javiercervilla/relief", SHA, ["build"])).toEqual({ build: "success" });
    // Finite (one byte past the budget), so a mutant without the budget fails here instead of exhausting memory.
    const head = '{"check_runs":[],"pad":"';
    const over = head + "x".repeat(MAX_CHECK_PAGE_BYTES + 1 - head.length - 2) + '"}';
    const huge = new FakeFetch().on(API, new Response(over, { status: 200 }));
    await expect(ports(huge).checks.conclusions("javiercervilla/relief", SHA, ["build"])).rejects.toThrow("check runs: the answer is too large");
  });

  it("a failed page after a good one throws: a partial listing is never read as «no run»", async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ id: i, name: `other-${i}`, status: "completed", conclusion: "success" }));
    const fake = new FakeFetch()
      .on(`${API}/commits/${SHA}/check-runs?filter=latest&per_page=100&page=1`, checkRuns(full))
      .on(API, json({}, 502));
    await expect(ports(fake).checks.conclusions("javiercervilla/relief", SHA, ["build"])).rejects.toThrow("HTTP 502");
  });

  it("a check named __proto__ is an own entry with its conclusion, like any other name", async () => {
    const fake = new FakeFetch().on(API, checkRuns([{ id: 1, name: "__proto__", status: "completed", conclusion: "success" }]));
    const got = await ports(fake).checks.conclusions("javiercervilla/relief", SHA, ["__proto__", "constructor"]);
    expect(Object.hasOwn(got, "__proto__")).toBe(true);
    expect(got["__proto__"]).toBe("success");
    expect(got["constructor"]).toBeNull();
  });

  it("no names, no request", async () => {
    const fake = new FakeFetch();
    expect(await ports(fake).checks.conclusions("javiercervilla/relief", SHA, [])).toEqual({});
    expect(fake.seen).toEqual([]);
  });

  it("a run not completed is null, whatever conclusion it carries", async () => {
    const fake = new FakeFetch().on(API, checkRuns([{ id: 1, name: "build", status: "queued", conclusion: "success" }]));
    expect(await ports(fake).checks.conclusions("javiercervilla/relief", SHA, ["build"])).toEqual({ build: null });
  });

  it("asks for a branch by its name (main)", async () => {
    const fake = new FakeFetch().on(`${API}/commits/main/check-runs`, checkRuns([{ id: 1, name: "build", status: "completed", conclusion: "success" }]));
    expect(await ports(fake).checks.conclusions("javiercervilla/relief", "main", ["build"])).toEqual({ build: "success" });
  });

  it.each([404, 401, 403, 422, 429])("%i throws: no answer is read as «no runs»", async (status) => {
    const fake = new FakeFetch().on(API, json({}, status));
    await expect(ports(fake).checks.conclusions("javiercervilla/relief", SHA, ["build"])).rejects.toThrow(`HTTP ${status}`);
  });

  it("a ref or repo that would change the path throws before any request", async () => {
    const fake = new FakeFetch();
    await expect(ports(fake).checks.conclusions("javiercervilla/relief", "../x", ["build"])).rejects.toThrow(GithubError);
    await expect(ports(fake).checks.conclusions("a/b/c", SHA, ["build"])).rejects.toThrow(GithubError);
    expect(fake.seen).toEqual([]);
  });
});

describe("GithubChecks.baseBranch (RELE-62)", () => {
  it("is the repo's default branch, read once", async () => {
    const fake = new FakeFetch().on(API, json({ full_name: "javiercervilla/relief", default_branch: "trunk" }));
    const { checks } = ports(fake);
    expect([await checks.baseBranch("javiercervilla/relief"), await checks.baseBranch("javiercervilla/relief")]).toEqual(["trunk", "trunk"]);
    expect(fake.seen.map((s) => s.url)).toEqual([API]);
  });

  it("refuses a default branch that is not a branch name", async () => {
    const fake = new FakeFetch().on(API, json({ default_branch: "../../x y" }));
    await expect(ports(fake).checks.baseBranch("javiercervilla/relief")).rejects.toThrow(/default branch/);
  });

  it("takes a default branch with `/` and reads its checks with the name encoded", async () => {
    const fake = new FakeFetch()
      .on(`${API}/commits/release%2F2026/check-runs?`, checkRuns([{ id: 1, name: "build", status: "completed", conclusion: "success" }]))
      .on(API, json({ default_branch: "release/2026" }));
    const { checks } = ports(fake);
    const base = await checks.baseBranch("javiercervilla/relief");
    expect(await checks.conclusions("javiercervilla/relief", base, ["build"])).toEqual({ build: "success" });
  });

  it.each(["release/2026+hotfix", "feat/@scope", "v1,2", "a-b_c.d/e"])("takes the default branch %j (RELE-67: what git takes)", async (name) => {
    const fake = new FakeFetch().on(API, json({ default_branch: name }));
    await expect(ports(fake).checks.baseBranch("javiercervilla/relief")).resolves.toBe(name);
  });

  it("reads the checks of `release/2026+hotfix` with the name encoded", async () => {
    const fake = new FakeFetch()
      .on(`${API}/commits/release%2F2026%2Bhotfix/check-runs?`, checkRuns([{ id: 1, name: "build", status: "completed", conclusion: "success" }]))
      .on(API, json({ default_branch: "release/2026+hotfix" }));
    const { checks } = ports(fake);
    const base = await checks.baseBranch("javiercervilla/relief");
    expect(await checks.conclusions("javiercervilla/relief", base, ["build"])).toEqual({ build: "success" });
  });

  it.each(["a/../b", "a//b", "/a", "a/", "a/.b", "-a", "a b", "a.lock", "a/b.lock/c", "a@{1}", "@", "a.", "a~1", "a^", "a:b", "a?", "a*", "a[b", "a\\b", "a\tb"])("refuses the default branch %j", async (name) => {
    const fake = new FakeFetch().on(API, json({ default_branch: name }));
    await expect(ports(fake).checks.baseBranch("javiercervilla/relief")).rejects.toThrow(/default branch/);
  });
});

describe("GithubChecks.retryRed (RELE-61)", () => {
  const CHECKS = `${API}/commits/${SHA}/check-runs`;
  const RERUN = `${API}/actions/runs/41/rerun-failed-jobs`;
  const red = { id: 9, name: "Gate", status: "completed", conclusion: "failure", check_suite: { id: 7 } };
  const run = { id: 41, name: "CI", head_sha: SHA, run_attempt: 1, status: "completed", check_suite_id: 7 };

  function github(over: Record<string, unknown> = {}, rerun: Response = new Response(null, { status: 201 })) {
    return new FakeFetch()
      .on(CHECKS, json({ check_runs: [red] }))
      .on(RERUN, rerun)
      .on(`${API}/actions/runs?`, json({ workflow_runs: [{ id: 3, name: "Nightly", head_sha: SHA, check_suite_id: 8 }, { ...run, ...over }] }));
  }
  const posts = (fake: FakeFetch) => fake.seen.filter((s) => s.method === "POST");
  /** The check's newest run is the second attempt's, shaped by `over`. */
  const rerunAs = (over: Record<string, unknown>) =>
    new FakeFetch()
      .on(CHECKS, json({ check_runs: [{ ...red, id: 10, ...over }] }))
      .on(RERUN, new Response(null, { status: 201 }))
      .on(`${API}/actions/runs?`, json({ workflow_runs: [{ ...run, run_attempt: 2 }] }));

  it("a finished first attempt: one POST to rerun the failed jobs of the check's own run, with the token", async () => {
    const fake = github();
    expect(await ports(fake).checks.retryRed("javiercervilla/relief", SHA, "Gate")).toBe("retried");
    expect(posts(fake).map((s) => [s.url, s.headers.authorization])).toEqual([[RERUN, `Bearer ${TOKEN}`]]);
  });

  it("a run past its first attempt is spent, and a run still going is running: no POST", async () => {
    const again = github({ run_attempt: 2 });
    expect(await ports(again).checks.retryRed("javiercervilla/relief", SHA, "Gate")).toBe("spent");
    const going = github({ status: "in_progress" });
    expect(await ports(going).checks.retryRed("javiercervilla/relief", SHA, "Gate")).toBe("running");
    expect([...posts(again), ...posts(going)]).toEqual([]);
  });

  it("a second attempt that already passed is running, not spent: J5 rereads the head (RELE-65)", async () => {
    // CodeRabbit on #45: J5 read the check red, the rerun went green before this lookup, and
    // `spent` let the same tick charge ci_red on a red that the rerun had replaced.
    const passed = rerunAs({ conclusion: "success" });
    expect(await ports(passed).checks.retryRed("javiercervilla/relief", SHA, "Gate")).toBe("running");
    const going = rerunAs({ status: "in_progress", conclusion: null });
    expect(await ports(going).checks.retryRed("javiercervilla/relief", SHA, "Gate")).toBe("running");
    expect([...posts(passed), ...posts(going)]).toEqual([]);
  });

  it("no workflow run of the check's suite is spent: nothing to rerun", async () => {
    const fake = github({ check_suite_id: 99 });
    expect(await ports(fake).checks.retryRed("javiercervilla/relief", SHA, "Gate")).toBe("spent");
    expect(posts(fake)).toEqual([]);
  });

  it.each([403, 404])("%i without a rate limit (no actions: write) is spent: the red is charged as before", async (status) => {
    const fake = github({}, json({ message: "Resource not accessible" }, status));
    expect(await ports(fake).checks.retryRed("javiercervilla/relief", SHA, "Gate")).toBe("spent");
  });

  it("a rate limit or a server error throws: the judge asks again on its next pass", async () => {
    const limited = github({}, json({}, 403, { "x-ratelimit-remaining": "0" }));
    await expect(ports(limited).checks.retryRed("javiercervilla/relief", SHA, "Gate")).rejects.toThrow(/rate limited/);
    const down = github({}, json({}, 502));
    await expect(ports(down).checks.retryRed("javiercervilla/relief", SHA, "Gate")).rejects.toThrow(GithubError);
  });

  it("a ref that would change the path throws before any request", async () => {
    const fake = github();
    await expect(ports(fake).checks.retryRed("javiercervilla/relief", "../x", "Gate")).rejects.toThrow(GithubError);
    expect(fake.seen).toEqual([]);
  });

  const page = (n: number): string => `${API}/actions/runs?head_sha=${SHA}&per_page=100&page=${String(n)}`;
  const others = (count: number, extra: Record<string, unknown> = {}) =>
    Array.from({ length: count }, (_, i) => ({ id: 1000 + i, name: "other", head_sha: SHA, ...extra }));
  const redCheck = () => new FakeFetch().on(CHECKS, json({ check_runs: [red] })).on(RERUN, new Response(null, { status: 201 }));

  it("follows the pages of workflow runs: the check's run past 100 runs of other workflows is rerun", async () => {
    const fake = redCheck()
      .on(page(1), async () => json({ workflow_runs: others(100) }))
      .on(page(2), json({ workflow_runs: [run] }));
    expect(await ports(fake).checks.retryRed("javiercervilla/relief", SHA, "Gate")).toBe("retried");
    // Two pages, then page 1 again: it did not move, so nothing was torn between them.
    expect(fake.seen.filter((s) => s.url.includes("/actions/runs?"))).toHaveLength(3);
  });

  it("a rerun that moves the run's start while the pages are read is seen: the run is not rerun twice", async () => {
    let reads = 0;
    const fake = redCheck()
      .on(page(1), async () => {
        reads += 1;
        const now = reads === 1 ? { run_started_at: "2026-12-14T10:00:00Z" } : { run_started_at: "2026-12-14T11:00:00Z", run_attempt: 2 };
        return json({ workflow_runs: [{ ...run, ...now }, ...others(99)] });
      })
      .on(page(2), async () => json({ workflow_runs: [{ id: 999, name: "other", head_sha: SHA }] }));
    expect(await ports(fake).checks.retryRed("javiercervilla/relief", SHA, "Gate")).toBe("spent");
    // Read, re-read (moved), read again, re-read (still): four reads of page 1.
    expect(reads).toBe(4);
    expect(posts(fake)).toEqual([]);
  });

  it("a page of workflow runs has its own budget past the 8 MiB of other answers, and a page past it throws (RELE-58)", async () => {
    const head_commit = { message: "x".repeat(90_000) };
    const body = { workflow_runs: [{ ...run, head_commit }, ...others(99, { head_commit })] };
    expect(JSON.stringify(body).length).toBeGreaterThan(MAX_JSON_BYTES);
    const big = redCheck().on(page(1), async () => json(body)).on(page(2), async () => json({ workflow_runs: [] }));
    expect(await ports(big).checks.retryRed("javiercervilla/relief", SHA, "Gate")).toBe("retried");
    // Finite (one byte past the budget), so a mutant without the budget fails here instead of exhausting memory.
    const head = '{"workflow_runs":[],"pad":"';
    const over = head + "x".repeat(MAX_RUN_PAGE_BYTES + 1 - head.length - 2) + '"}';
    const huge = redCheck().on(page(1), new Response(over, { status: 200 }));
    await expect(ports(huge).checks.retryRed("javiercervilla/relief", SHA, "Gate")).rejects.toThrow("workflow runs: the answer is too large");
  });

  it(`a commit with more than ${MAX_RUN_PAGES} full pages of workflow runs throws, never «nothing to rerun»`, async () => {
    const fake = redCheck().on(`${API}/actions/runs?`, async () => json({ workflow_runs: others(100) }));
    await expect(ports(fake).checks.retryRed("javiercervilla/relief", SHA, "Gate")).rejects.toThrow(`more than ${MAX_RUN_PAGES} pages`);
    expect(fake.seen.filter((s) => s.url.includes("/actions/runs?"))).toHaveLength(MAX_RUN_PAGES + 1);
  });

  it.each([401, 403, 404, 429])("%i on the workflow runs throws (actions: read missing is not «nothing to rerun»)", async (status) => {
    const fake = redCheck().on(`${API}/actions/runs?`, json({}, status));
    await expect(ports(fake).checks.retryRed("javiercervilla/relief", SHA, "Gate")).rejects.toThrow(`HTTP ${status}`);
  });
});
