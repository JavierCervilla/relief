/**
 * `GithubForge.merge` (RELE-63) against a fake `fetch`, no network: the desk squash-merges a pull
 * request only at the head it judged, and every answer GitHub can give becomes a closed outcome
 * («merged», «head moved», «not mergeable», «forbidden»), or a throw the judge's next pass retries
 * (unreachable, rate limited, an answer out of contract). Never a merge of the branch as it is.
 */

import { describe, expect, it } from "vitest";

import { GithubApi } from "../../src/desk/github/api.js";
import { GithubForge } from "../../src/desk/github/forge.js";

const TOKEN = "ghs_0123456789abcdefghijABCDEFGHIJ";
const SHA = "9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d";
const MERGED = "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b";
const PR = "https://github.com/javiercervilla/relief/pull/7";
const BASE = "4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f";

interface Call {
  url: string;
  method: string;
  body: unknown;
  auth: string | undefined;
}

interface PullOptions {
  state?: string;
  merged?: boolean;
  mergeCommit?: string | null;
  head?: string;
  base?: string;
  defaultBranch?: string;
}

/** GitHub's pull request as the desk reads it before a merge: open, at SHA, into main by default. */
const pull = (o: PullOptions = {}): Response =>
  json({
    state: o.state ?? "open",
    merged: o.merged ?? false,
    merge_commit_sha: o.mergeCommit ?? null,
    head: { sha: o.head ?? SHA },
    base: { ref: o.base ?? "main", repo: { default_branch: o.defaultBranch ?? "main" } },
  });

/** A GitHub that answers the pull request's GETs from `pulls` (the last repeats) and its PUT with `put`. */
function forgeAnswering(
  put: () => Response,
  pulls: Array<() => Response> = [() => pull()],
  compare: () => Response = () => json({ status: "behind" }),
): { forge: GithubForge; calls: Call[] } {
  const calls: Call[] = [];
  let gets = 0;
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const method = init?.method ?? "GET";
    calls.push({ url: String(input), method, body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined, auth: headers.authorization });
    if (method === "PUT") return put();
    if (String(input).includes("/compare/")) return compare();
    const answer = pulls[Math.min(gets, pulls.length - 1)] ?? (() => pull());
    gets += 1;
    return answer();
  };
  return { forge: new GithubForge(new GithubApi({ token: TOKEN, fetch })), calls };
}

const PULL_API = "https://api.github.com/repos/javiercervilla/relief/pulls/7";
const COMPARE_API = `https://api.github.com/repos/javiercervilla/relief/compare/main...${BASE}?per_page=1`;
const puts = (calls: Call[]) => calls.filter((c) => c.method === "PUT");

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

describe("GithubForge.merge", () => {
  it("squash-merges with the judged head as the expected sha, and returns the merge commit", async () => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED, message: "Pull Request successfully merged" }));
    await expect(forge.merge(PR, SHA, BASE)).resolves.toEqual({ merged: true, sha: MERGED });
    expect(calls.map((c) => [c.method, c.url])).toEqual([["GET", PULL_API], ["GET", COMPARE_API], ["PUT", `${PULL_API}/merge`]]);
    expect(puts(calls)).toEqual([{ url: `${PULL_API}/merge`, method: "PUT", body: { merge_method: "squash", sha: SHA }, auth: `Bearer ${TOKEN}` }]);
  });

  it("409, the head is no longer the one judged: head_moved, nothing merged", async () => {
    const { forge } = forgeAnswering(() => json({ message: "Head branch was modified. Review and try the merge again." }, 409));
    await expect(forge.merge(PR, SHA, BASE)).resolves.toEqual({ merged: false, reason: "head_moved" });
  });

  it.each([405, 422])("%i, GitHub will not merge it (a conflict, a protection): not_mergeable", async (status) => {
    const { forge } = forgeAnswering(() => json({ message: "Pull Request is not mergeable" }, status));
    await expect(forge.merge(PR, SHA, BASE)).resolves.toEqual({ merged: false, reason: "not_mergeable" });
  });

  it.each([403, 404])("%i without a rate limit, the credential may not merge: forbidden", async (status) => {
    const { forge } = forgeAnswering(() => json({ message: "Resource not accessible by integration" }, status));
    await expect(forge.merge(PR, SHA, BASE)).resolves.toEqual({ merged: false, reason: "forbidden" });
  });

  it.each([
    ["403 rate limited", () => json({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0" })],
    ["403 secondary rate limit with no header", () => json({ message: "You have exceeded a secondary rate limit." }, 403)],
    ["403 abuse detection, the older wording (RELE-69)", () => json({ message: "You have triggered an abuse detection mechanism." }, 403)],
    ["403 whose body is over 4 KiB, unreadable as a refusal (RELE-69)", () => json({ message: "x".repeat(5000) }, 403)],
    ["429", () => json({ message: "slow down" }, 429)],
    ["500", () => json({ message: "boom" }, 500)],
    ["200 that says it did not merge", () => json({ merged: false, sha: MERGED })],
    ["200 without a sha", () => json({ merged: true })],
    ["200 with a sha that is not a commit id", () => json({ merged: true, sha: "main" })],
  ])("%s: throws, so the next pass tries again", async (_name, res) => {
    const { forge } = forgeAnswering(res);
    await expect(forge.merge(PR, SHA, BASE)).rejects.toThrow(/github: merge/);
  });

  it.each([
    "https://github.com/javiercervilla/relief/issues/7",
    "https://example.com/javiercervilla/relief/pull/7",
    "https://github.com/../relief/pull/7",
  ])("a URL that is not a GitHub pull request (%s) is not_mergeable and calls nothing", async (url) => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }));
    await expect(forge.merge(url, SHA, BASE)).resolves.toEqual({ merged: false, reason: "not_mergeable" });
    expect(calls).toEqual([]);
  });

  // RELE-63 round 1 (qa-adversario A7): the PUT guards the head, never the branch it lands on.
  it.each([
    ["a base that is not the default branch", { base: "release" }, "wrong_base"],
    ["a base named like the default branch of another default", { base: "main", defaultBranch: "trunk" }, "wrong_base"],
    ["another head", { head: "c".repeat(40) }, "head_moved"],
    ["a closed pull request", { state: "closed" }, "not_mergeable"],
    ["merged at another head", { state: "closed", merged: true, mergeCommit: MERGED, head: "c".repeat(40) }, "not_mergeable"],
  ] as const)("the pull request read first, with %s, is not merged and no PUT is sent", async (_name, o, reason) => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }), [() => pull(o)]);
    await expect(forge.merge(PR, SHA, BASE)).resolves.toEqual({ merged: false, reason });
    expect(puts(calls)).toEqual([]);
  });

  it("a pull request GitHub says is gone (404), in a repo that answers, is not_mergeable, with no PUT", async () => {
    const gone = () => json({ message: "Not Found" }, 404);
    const repo = () => json({ full_name: "javiercervilla/relief" });
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }), [gone, repo]);
    await expect(forge.merge(PR, SHA, BASE)).resolves.toEqual({ merged: false, reason: "not_mergeable" });
    expect(puts(calls)).toEqual([]);
  });

  it("a 404 for the pull request of a repo the credential cannot see throws, with no PUT (RELE-69)", async () => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }), [() => json({ message: "Not Found" }, 404)]);
    await expect(forge.merge(PR, SHA, BASE)).rejects.toThrow(/repo/);
    expect(puts(calls)).toEqual([]);
  });

  it("a 404 for the compare of a repo the credential cannot see throws, with no PUT (RELE-69)", async () => {
    const gone = () => json({ message: "Not Found" }, 404);
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }), [() => pull(), gone], gone);
    await expect(forge.merge(PR, SHA, BASE)).rejects.toThrow(/repo/);
    expect(puts(calls)).toEqual([]);
  });

  it("a pull request that reads in an unexpected shape throws, with no PUT", async () => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }), [() => json({ state: "open" })]);
    await expect(forge.merge(PR, SHA, BASE)).rejects.toThrow(/pull request/);
    expect(puts(calls)).toEqual([]);
  });

  it("already merged at the judged head (an answer that was lost): merged, with its merge commit, no PUT", async () => {
    const done = () => pull({ state: "closed", merged: true, mergeCommit: MERGED });
    const { forge, calls } = forgeAnswering(() => json({ message: "Pull Request is not mergeable" }, 405), [done]);
    await expect(forge.merge(PR, SHA, BASE)).resolves.toEqual({ merged: true, sha: MERGED });
    expect(puts(calls)).toEqual([]);
  });

  it("a 405 for a pull request merged at the judged head in the meantime is merged", async () => {
    const done = () => pull({ state: "closed", merged: true, mergeCommit: MERGED });
    const { forge } = forgeAnswering(() => json({ message: "Pull Request is not mergeable" }, 405), [() => pull(), done]);
    await expect(forge.merge(PR, SHA, BASE)).resolves.toEqual({ merged: true, sha: MERGED });
  });

  it("a head that is not a full commit id is refused before any call", async () => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }));
    await expect(forge.merge(PR, "main", BASE)).rejects.toThrow(/head/);
    expect(calls).toEqual([]);
  });

  it("a base that is not a full commit id is refused before any call", async () => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }));
    await expect(forge.merge(PR, SHA, "main")).rejects.toThrow(/base/);
    expect(calls).toEqual([]);
  });
});

describe("GithubForge.merge: the unit's base must be on the default branch (RELE-63 round 4)", () => {
  it.each(["behind", "identical"])("compare says %s: the base is on main, and the desk merges", async (status) => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }), undefined, () => json({ status }));
    await expect(forge.merge(PR, SHA, BASE)).resolves.toEqual({ merged: true, sha: MERGED });
    expect(calls.map((c) => [c.method, c.url])).toEqual([["GET", PULL_API], ["GET", COMPARE_API], ["PUT", `${PULL_API}/merge`]]);
  });

  it.each(["ahead", "diverged"])("compare says %s: the base is off main, wrong_base and no PUT", async (status) => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }), undefined, () => json({ status }));
    await expect(forge.merge(PR, SHA, BASE)).resolves.toEqual({ merged: false, reason: "wrong_base" });
    expect(puts(calls)).toEqual([]);
  });

  it("a base GitHub does not know (404) is wrong_base and no PUT", async () => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }), undefined, () => json({ message: "Not Found" }, 404));
    await expect(forge.merge(PR, SHA, BASE)).resolves.toEqual({ merged: false, reason: "wrong_base" });
    expect(puts(calls)).toEqual([]);
  });

  it("a compare answer of an unexpected shape throws, and no PUT", async () => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }), undefined, () => json({ nope: 1 }));
    await expect(forge.merge(PR, SHA, BASE)).rejects.toThrow(/compare/);
    expect(puts(calls)).toEqual([]);
  });

  it("a compare that fails (500) throws, and no PUT", async () => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }), undefined, () => json({ message: "boom" }, 500));
    await expect(forge.merge(PR, SHA, BASE)).rejects.toThrow();
    expect(puts(calls)).toEqual([]);
  });

  it("compares from the repo's default branch to the unit's base, whatever the branch's name", async () => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }), [() => pull({ base: "trunk", defaultBranch: "trunk" })]);
    await forge.merge(PR, SHA, BASE);
    expect(calls.some((c) => c.url.endsWith(`/compare/trunk...${BASE}?per_page=1`))).toBe(true);
  });
});

describe("GithubForge.merge: a 405 «Base branch was modified» is retried (RELE-63 round 4, A4)", () => {
  it("throws, so the next pass tries again", async () => {
    const { forge } = forgeAnswering(() => json({ message: "Base branch was modified. Review and try the merge again." }, 405));
    await expect(forge.merge(PR, SHA, BASE)).rejects.toThrow();
  });

  it("any other 405 still settles as not_mergeable", async () => {
    const { forge } = forgeAnswering(() => json({ message: "Pull Request is not mergeable" }, 405));
    await expect(forge.merge(PR, SHA, BASE)).resolves.toEqual({ merged: false, reason: "not_mergeable" });
  });
});
