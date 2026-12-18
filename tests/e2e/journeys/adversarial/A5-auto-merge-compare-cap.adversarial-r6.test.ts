/**
 * qa-adversario, RELE-69 round 1 (the sixth on RELE-63's auto_merge). The promise: the desk merges
 * an open pull request at the judged head into the default branch when the unit's base is on that
 * branch, and a settled reason never blames the pull request for something that is not so.
 *
 * RELE-69 reads `compare/{default_branch}...{base}?per_page=1` under a 256 KiB cap and settles any
 * answer over it as `wrong_base`, on the reasoning that a base on the branch lists no commit and no
 * file. That holds for `commits` and `files`, but every compare answer also carries two full commit
 * objects, `base_commit` (the branch tip) and `merge_base_commit` (here the base itself), each with
 * its message, and for a signed commit the message again inside `verification.payload`. A squash
 * merge made on github.com is signed by web-flow, and its default message lists every commit of the
 * pull request it squashed. When the unit's base is that tip (`identical`), the message is in the
 * answer four times: a 65 KiB squash message is enough to cross the cap.
 *
 * Fixed in the same trajectory: the cap is now MAX_JSON_BYTES; the case stays as a gate.
 */

import { describe, expect, it } from "vitest";

import { GithubApi } from "../../../../src/desk/github/api.js";
import { GithubForge, MAX_COMPARE_BYTES } from "../../../../src/desk/github/forge.js";

const SHA = "9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d";
const BASE = "4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f";
const MERGED = "1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b";
const PR = "https://github.com/javiercervilla/relief/pull/7";
const PULL_API = "https://api.github.com/repos/javiercervilla/relief/pulls/7";
const API = "https://api.github.com/repos/javiercervilla/relief";

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const user = (login: string) => ({
  login,
  id: 1,
  node_id: "MDQ6VXNlcjE=",
  avatar_url: "https://avatars.githubusercontent.com/u/1?v=4",
  url: `https://api.github.com/users/${login}`,
  html_url: `https://github.com/${login}`,
  type: "User",
  site_admin: false,
});

/** GitHub's default squash message of a pull request with `n` commits: title, then each commit. */
function squashMessage(n: number): string {
  const items = Array.from(
    { length: n },
    (_, i) => `* feat(app): step ${i} of the storage migration\n\nMoves table ${i} to the new layout and keeps the old reader until the backfill ends.`,
  );
  return `Migrate the storage layer to the new layout (#412)\n\n${items.join("\n\n")}`;
}

/** A commit object as `compare` embeds it, signed by web-flow (a squash merge made on github.com). */
function signedCommit(sha: string, message: string) {
  const payload = `tree ${"c".repeat(40)}\nparent ${"d".repeat(40)}\nauthor dev <dev@example.com> 1765000000 +0000\ncommitter GitHub <noreply@github.com> 1765000000 +0000\n\n${message}\n`;
  return {
    sha,
    node_id: "C_kwDOAAAAAA",
    commit: {
      author: { name: "dev", email: "dev@example.com", date: "2026-12-06T00:00:00Z" },
      committer: { name: "GitHub", email: "noreply@github.com", date: "2026-12-06T00:00:00Z" },
      message,
      tree: { sha: "c".repeat(40), url: `${API}/git/trees/${"c".repeat(40)}` },
      url: `${API}/git/commits/${sha}`,
      comment_count: 0,
      verification: {
        verified: true,
        reason: "valid",
        signature: `-----BEGIN PGP SIGNATURE-----\n\n${"wsBcBAABCAAQBQJnAAAACRBK7hj4Ov3rIwAA".repeat(12)}\n-----END PGP SIGNATURE-----\n`,
        payload,
        verified_at: "2026-12-06T00:00:01Z",
      },
    },
    url: `${API}/commits/${sha}`,
    html_url: `https://github.com/javiercervilla/relief/commit/${sha}`,
    comments_url: `${API}/commits/${sha}/comments`,
    author: user("dev"),
    committer: user("web-flow"),
    parents: [{ sha: "d".repeat(40), url: `${API}/commits/${"d".repeat(40)}`, html_url: `https://github.com/javiercervilla/relief/commit/${"d".repeat(40)}` }],
  };
}

/** `compare/main...BASE` when BASE is main's tip: `identical`, no commit, no file. */
function identicalCompare(message: string): string {
  const tip = signedCommit(BASE, message);
  return JSON.stringify({
    url: `${API}/compare/main...${BASE}`,
    html_url: `https://github.com/javiercervilla/relief/compare/main...${BASE}`,
    permalink_url: `https://github.com/javiercervilla/relief/compare/javiercervilla:${BASE.slice(0, 7)}...javiercervilla:${BASE.slice(0, 7)}`,
    diff_url: `https://github.com/javiercervilla/relief/compare/main...${BASE}.diff`,
    patch_url: `https://github.com/javiercervilla/relief/compare/main...${BASE}.patch`,
    base_commit: tip,
    merge_base_commit: tip,
    status: "identical",
    ahead_by: 0,
    behind_by: 0,
    total_commits: 0,
    commits: [],
    files: [],
  });
}

describe("A5 · a base on the default branch whose tip is a large squash merge (RELE-69 round 1)", () => {
  it("fixed in RELE-69 round 1: merges, not wrong_base, when the base is main's tip and the compare answer is only its commit", async () => {
    // A pull request of 500 commits squashed on github.com: about 65 KiB of message.
    const message = squashMessage(500);
    const body = identicalCompare(message);
    expect(Buffer.byteLength(message)).toBeLessThan(80 * 1024);
    // Over the round-1 cap (256 KiB); the cap is now MAX_JSON_BYTES, which this answer stays under.
    expect(Buffer.byteLength(body)).toBeGreaterThan(256 * 1024);
    expect(Buffer.byteLength(body)).toBeLessThan(MAX_COMPARE_BYTES);
    const puts: string[] = [];
    const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      if (init?.method === "PUT") {
        puts.push(url);
        return json({ merged: true, sha: MERGED });
      }
      if (url.startsWith(`${API}/compare/main...${BASE}`)) return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
      if (url === PULL_API) {
        return json({ state: "open", merged: false, merge_commit_sha: null, head: { sha: SHA }, base: { ref: "main", repo: { default_branch: "main" } } });
      }
      return json({ message: "Not Found" }, 404);
    };
    const forge = new GithubForge(new GithubApi({ token: "ghs_test", fetch, timeoutMs: 10_000 }));
    // Today: { merged: false, reason: "wrong_base" }, settled, with the base on main.
    await expect(forge.merge(PR, SHA, BASE)).resolves.toEqual({ merged: true, sha: MERGED });
    expect(puts).toHaveLength(1);
  });
});
