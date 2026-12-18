/**
 * qa-adversario, round 5 of RELE-63 (auto_merge). Attacks only the round 5 fix: before the PUT the
 * forge asks GitHub `compare/{base_sha}...{default_branch}` and merges only on `ahead` or
 * `identical`; any other failure of that call throws and the next pass retries.
 *
 * A compare answer carries, next to `status`, up to 250 commits and 300 files with their patches.
 * When the unit's base is far behind the default branch (a busy repo, a unit that waited), that
 * answer outgrows `MAX_JSON_BYTES` and `api.json` throws «too large». The base only falls further
 * behind, so every later pass throws the same: the merge is never tried and never settled.
 *
 * Fixed in RELE-69: the forge now asks `compare/{default_branch}...{base_sha}`. For a base on the
 * branch the merge base is the base itself, so GitHub lists no commit and no file and the answer is
 * small; the large answer is the other direction's. The fake answers each direction as GitHub does.
 */

import { describe, expect, it } from "vitest";

import { GithubApi, MAX_JSON_BYTES } from "../../../../src/desk/github/api.js";
import { GithubForge } from "../../../../src/desk/github/forge.js";

const SHA = "9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d";
const BASE = "4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f";
const MERGED = "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b";
const PR = "https://github.com/javiercervilla/relief/pull/7";
const PULL_API = "https://api.github.com/repos/javiercervilla/relief/pulls/7";

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** A user as GitHub embeds it in a commit of a compare answer. */
const user = (login: string) => ({
  login,
  id: 1,
  avatar_url: `https://avatars.githubusercontent.com/u/1?v=4`,
  url: `https://api.github.com/users/${login}`,
  html_url: `https://github.com/${login}`,
  type: "User",
});

/** GitHub's compare answer for a base `ahead_by` commits behind main: `status` is `ahead`. */
function bigCompare(): string {
  const commits = Array.from({ length: 250 }, (_, i) => ({
    sha: i.toString(16).padStart(40, "0"),
    commit: { message: `feat: change ${i}\n\n${"Body line of a real commit message.\n".repeat(20)}`, author: { name: "dev", date: "2026-12-01T00:00:00Z" } },
    author: user("dev"),
    committer: user("web-flow"),
    parents: [{ sha: (i + 1).toString(16).padStart(40, "0") }],
  }));
  const files = Array.from({ length: 300 }, (_, i) => ({
    filename: `packages/app/src/generated/schema-${i}.ts`,
    status: "modified",
    additions: 400,
    deletions: 380,
    patch: `@@ -1,380 +1,400 @@\n${"+export const field = { type: 'string', nullable: false };\n".repeat(450)}`,
  }));
  return JSON.stringify({ status: "ahead", ahead_by: 1200, behind_by: 0, total_commits: 1200, commits, files });
}

describe("A5 · the compare answer of a base far behind the default branch", () => {
  it("fixed in RELE-69: a base on main merges even when the compare answer is large", async () => {
    const body = bigCompare();
    expect(Buffer.byteLength(body)).toBeGreaterThan(MAX_JSON_BYTES);
    const puts: string[] = [];
    const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      if (init?.method === "PUT") {
        puts.push(url);
        return json({ merged: true, sha: MERGED });
      }
      // From the base to main: the 1200 commits and their files. From main to the base: nothing to list.
      if (url.includes(`/compare/${BASE}...main`)) return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
      if (url.includes(`/compare/main...${BASE}`)) return json({ status: "behind", ahead_by: 0, behind_by: 1200, total_commits: 0, commits: [], files: [] });
      if (url === PULL_API) {
        return json({ state: "open", merged: false, merge_commit_sha: null, head: { sha: SHA }, base: { ref: "main", repo: { default_branch: "main" } } });
      }
      return json({ message: "Not Found" }, 404);
    };
    const forge = new GithubForge(new GithubApi({ token: "ghs_test", fetch, timeoutMs: 10_000 }));
    // Three passes at most: before RELE-69 each one threw «compare: the answer is too large».
    for (let pass = 0; pass < 3; pass += 1) {
      const outcome = await forge.merge(PR, SHA, BASE).catch((e: unknown) => String(e));
      if (typeof outcome !== "string") break;
    }
    expect(puts).toHaveLength(1);
  });
});

describe("A5 · a compare answer too large to read (RELE-69)", () => {
  it("settles as wrong_base instead of throwing on every pass: only a base off the branch lists commits", async () => {
    const puts: string[] = [];
    const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      if (init?.method === "PUT") {
        puts.push(url);
        return json({ merged: true, sha: MERGED });
      }
      if (url.includes("/compare/")) return new Response(bigCompare(), { status: 200, headers: { "content-type": "application/json" } });
      if (url === PULL_API) {
        return json({ state: "open", merged: false, merge_commit_sha: null, head: { sha: SHA }, base: { ref: "main", repo: { default_branch: "main" } } });
      }
      return json({ message: "Not Found" }, 404);
    };
    const forge = new GithubForge(new GithubApi({ token: "ghs_test", fetch, timeoutMs: 10_000 }));
    await expect(forge.merge(PR, SHA, BASE)).resolves.toEqual({ merged: false, reason: "wrong_base" });
    expect(puts).toEqual([]);
  });
});
