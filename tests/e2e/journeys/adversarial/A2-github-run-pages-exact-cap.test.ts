/**
 * Adversarial pass on RELE-22, round 4 (full pass on cb0f5cd). The promise (CHANGELOG): «los runs de
 * workflow del commit también se leen por páginas (de 100, hasta 10) [...]; pasado el tope, lanza un
 * error».
 *
 * H7 (A2, boundary), a sibling of round 2's H3 on the other paged loop: a commit with exactly 1 000
 * workflow runs has exactly 10 pages, within the cap, but the loop stops only on a short page, so after
 * a full page 10 `judgeReport` throws «more than 10 pages» and the `relevo-judge` run on page 3 is
 * never read.
 *
 * Triage: ENDURECIMIENTO. Exactly 1 000 runs on one commit is a count one has to aim for, the failure
 * is closed (a throw: the judge asks again, then FAULT at its deadline), and the class is H3's, already
 * in fix-forward: one fix for both loops.
 *
 * Fixed in RELE-56 with H3: H7 passes and stays as a permanent gate (ratchet). The desk no longer
 * reads that report (RELE-53), and its reader is gone; `retryRed` reads the same listing, so H7 asks
 * it to rerun the red check whose workflow run is on page 3.
 */

import { describe, expect, it } from "vitest";

import { GithubApi } from "../../../../src/desk/github/api.js";
import { GithubChecks, MAX_RUN_PAGES } from "../../../../src/desk/github/checks.js";

const TOKEN = "ghs_0123456789abcdefghijABCDEFGHIJ";
const SHA = "9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d";
const PAGE = 100;

/** GitHub with `total` workflow runs on the commit, 100 a page, the red check's (id 7000) on page 3. */
function github(total: number): GithubChecks {
  const runs = Array.from({ length: total }, (_, i) => ({
    id: i === 250 ? 7000 : 10_000 + total - i,
    name: `workflow-${i}`,
    head_sha: SHA,
    run_started_at: "2026-12-14T10:00:00Z",
    run_attempt: 1,
    status: "completed",
    check_suite_id: i === 250 ? 7 : 100 + i,
  }));
  const check = { id: 1, name: "Gate", status: "completed", conclusion: "failure", check_suite: { id: 7 } };
  const answer = (url: URL): Response => {
    if (url.pathname.endsWith("/check-runs")) return new Response(JSON.stringify({ check_runs: [check] }), { status: 200 });
    if (url.pathname.endsWith("/actions/runs/7000/rerun-failed-jobs")) return new Response(null, { status: 201 });
    if (!url.pathname.endsWith("/actions/runs")) return new Response("{}", { status: 500 });
    const page = Number(url.searchParams.get("page") ?? "1");
    return new Response(JSON.stringify({ total_count: total, workflow_runs: runs.slice((page - 1) * PAGE, page * PAGE) }), { status: 200 });
  };
  const fetch = (input: string | URL | Request): Promise<Response> => Promise.resolve(answer(new URL(String(input))));
  return new GithubChecks(new GithubApi({ token: TOKEN, fetch }));
}

describe("A2 · the workflow-run page cap at its exact edge", () => {
  it("control: 999 runs (10 pages, the last one short) are read", async () => {
    expect(await github(MAX_RUN_PAGES * PAGE - 1).retryRed("javiercervilla/relief", SHA, "Gate")).toBe("retried");
  });

  it("H7: exactly 1 000 runs are 10 pages, within the cap, and the check's run is found", async () => {
    expect(await github(MAX_RUN_PAGES * PAGE).retryRed("javiercervilla/relief", SHA, "Gate")).toBe("retried");
  });
});
