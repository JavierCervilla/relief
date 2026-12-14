/**
 * Adversarial pass on RELE-22, round 2 (diff 990fae5..48d84ea). The promise (CHANGELOG): check
 * conclusions come from one listing of the commit's check runs, «páginas de 100, hasta 10», and «un
 * commit con más de 10 páginas lanza un error».
 *
 * H3 (A2, boundary): a commit with exactly 1 000 latest check runs has exactly 10 pages. The loop
 * stops only on a short page, so after a full page 10 it throws «more than 10 pages» without asking
 * whether an 11th exists: a commit within the cap is read as one past it.
 *
 * Triage: ENDURECIMIENTO. Exactly 1 000 runs is a count one has to aim for, the failure is closed (a
 * throw, never a wrong conclusion), and at 48d84ea nothing builds `GithubChecks` into a running desk.
 *
 * Fixed in RELE-56: a full page 10 asks for page 11, and an empty one ends the listing. H3 passes and
 * stays as a permanent gate (ratchet).
 */

import { describe, expect, it } from "vitest";

import { GithubApi } from "../../../../src/desk/github/api.js";
import { GithubChecks, MAX_CHECK_PAGES } from "../../../../src/desk/github/checks.js";

const TOKEN = "ghs_0123456789abcdefghijABCDEFGHIJ";
const SHA = "9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d";
const PAGE = 100;

/** GitHub listing `total` latest runs, 100 a page, `build` (success) among them on page 3. */
function listing(total: number): { checks: GithubChecks; pages: string[] } {
  const runs = Array.from({ length: total }, (_, i) => ({
    id: total - i,
    name: i === 250 ? "build" : `job-${i}`,
    status: "completed",
    conclusion: "success",
  }));
  const pages: string[] = [];
  const fetch = (input: string | URL | Request): Promise<Response> => {
    const page = Number(new URL(String(input)).searchParams.get("page") ?? "1");
    pages.push(String(page));
    const body = { total_count: total, check_runs: runs.slice((page - 1) * PAGE, page * PAGE) };
    return Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
  };
  return { checks: new GithubChecks(new GithubApi({ token: TOKEN, fetch })), pages };
}

describe("A2 · the page cap at its exact edge", () => {
  it("control: 999 runs (10 pages, the last one short) are read", async () => {
    const { checks } = listing(MAX_CHECK_PAGES * PAGE - 1);
    expect(await checks.conclusions("javiercervilla/relief", SHA, ["build"])).toEqual({ build: "success" });
  });

  it("H3: exactly 1 000 runs are 10 pages, within the cap, and are read", async () => {
    const { checks } = listing(MAX_CHECK_PAGES * PAGE);
    expect(await checks.conclusions("javiercervilla/relief", SHA, ["build"])).toEqual({ build: "success" });
  });
});
