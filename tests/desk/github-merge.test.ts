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

interface Call {
  url: string;
  method: string;
  body: unknown;
  auth: string | undefined;
}

function forgeAnswering(res: () => Response): { forge: GithubForge; calls: Call[] } {
  const calls: Call[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? JSON.parse(init.body) : undefined,
      auth: headers.authorization,
    });
    return res();
  };
  return { forge: new GithubForge(new GithubApi({ token: TOKEN, fetch })), calls };
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

describe("GithubForge.merge", () => {
  it("squash-merges with the judged head as the expected sha, and returns the merge commit", async () => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED, message: "Pull Request successfully merged" }));
    await expect(forge.merge(PR, SHA)).resolves.toEqual({ merged: true, sha: MERGED });
    expect(calls).toEqual([{
      url: "https://api.github.com/repos/javiercervilla/relief/pulls/7/merge",
      method: "PUT",
      body: { merge_method: "squash", sha: SHA },
      auth: `Bearer ${TOKEN}`,
    }]);
  });

  it("409, the head is no longer the one judged: head_moved, nothing merged", async () => {
    const { forge } = forgeAnswering(() => json({ message: "Head branch was modified. Review and try the merge again." }, 409));
    await expect(forge.merge(PR, SHA)).resolves.toEqual({ merged: false, reason: "head_moved" });
  });

  it.each([405, 422])("%i, GitHub will not merge it (conflict, protection, already merged): not_mergeable", async (status) => {
    const { forge } = forgeAnswering(() => json({ message: "Pull Request is not mergeable" }, status));
    await expect(forge.merge(PR, SHA)).resolves.toEqual({ merged: false, reason: "not_mergeable" });
  });

  it.each([403, 404])("%i without a rate limit, the credential may not merge: forbidden", async (status) => {
    const { forge } = forgeAnswering(() => json({ message: "Resource not accessible by integration" }, status));
    await expect(forge.merge(PR, SHA)).resolves.toEqual({ merged: false, reason: "forbidden" });
  });

  it.each([
    ["403 rate limited", () => json({ message: "API rate limit exceeded" }, 403, { "x-ratelimit-remaining": "0" })],
    ["429", () => json({ message: "slow down" }, 429)],
    ["500", () => json({ message: "boom" }, 500)],
    ["200 that says it did not merge", () => json({ merged: false, sha: MERGED })],
    ["200 without a sha", () => json({ merged: true })],
    ["200 with a sha that is not a commit id", () => json({ merged: true, sha: "main" })],
  ])("%s: throws, so the next pass tries again", async (_name, res) => {
    const { forge } = forgeAnswering(res);
    await expect(forge.merge(PR, SHA)).rejects.toThrow(/github: merge/);
  });

  it.each([
    "https://github.com/javiercervilla/relief/issues/7",
    "https://example.com/javiercervilla/relief/pull/7",
    "https://github.com/../relief/pull/7",
  ])("a URL that is not a GitHub pull request (%s) is not_mergeable and calls nothing", async (url) => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }));
    await expect(forge.merge(url, SHA)).resolves.toEqual({ merged: false, reason: "not_mergeable" });
    expect(calls).toEqual([]);
  });

  it("a head that is not a full commit id is refused before any call", async () => {
    const { forge, calls } = forgeAnswering(() => json({ merged: true, sha: MERGED }));
    await expect(forge.merge(PR, "main")).rejects.toThrow(/head/);
    expect(calls).toEqual([]);
  });
});
