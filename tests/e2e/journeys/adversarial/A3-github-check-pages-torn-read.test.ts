/**
 * Adversarial pass on RELE-22, round 2 (diff 990fae5..48d84ea). The promise (CHANGELOG, `checks.ts`):
 * the conclusion of each name is that of «the latest run of each name»; a run that has not completed is
 * null, and J5 judges REJECTED ci_red only on a red check that is green on `main`.
 *
 * H5 (A3, partial read): the listing is now several requests, and nothing ties page 2 to page 1. A
 * workflow on both `push` and `pull_request` leaves two runs named `test` on the same commit (two
 * check suites, both «latest»). Model (an assumption, not verified against GitHub offline): the
 * listing is newest first, and a re-run replaces its run in the latest set. If `test` of the newer
 * suite is re-run between page 1 and page 2, the new run lands on page 1 (already read) and the old
 * one leaves page 2: only the older suite's `test` is seen, and its `failure` decides. No snapshot of
 * the commit ever said that: before the re-run the newest `test` was `success`, after it `in_progress`.
 * One request per name (before the round) could not tear a name across two instants.
 *
 * Triage: ENDURECIMIENTO. The inputs are real (a dual-trigger workflow, a re-run, a commit of more
 * than 100 runs) but the re-run has to land in the gap between two requests, the ordering is a model,
 * and at 48d84ea nothing builds `GithubChecks` into a running desk. It would be a wrong verdict, not a
 * closed failure: the orchestrator may weigh it higher the day the judge is wired.
 *
 * Fixed in RELE-56: a listing of several pages reads page 1 again at the end, and reads the whole
 * listing once more if it moved (a second move throws). H5 passes and stays as a permanent gate
 * (ratchet). The fake now re-runs `test` once, the first time page 1 is served: it re-ran it on every
 * serve of page 1, which models a listing that never stops moving, not one re-run. Against the code
 * before the fix H5 still fails the same way (the older suite's failure decides).
 */

import { describe, expect, it } from "vitest";

import { GithubApi } from "../../../../src/desk/github/api.js";
import { GithubChecks } from "../../../../src/desk/github/checks.js";
import { checksStep } from "../../../../src/desk/judge/checks-step.js";
import type { Unit } from "../../../../src/desk/unit.js";

const TOKEN = "ghs_0123456789abcdefghijABCDEFGHIJ";
const SHA = "9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d";
const PAGE = 100;

interface Run {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
}

/**
 * The head's 150 latest runs, newest first: `test` of the `pull_request` suite (id 880, success) at
 * position 120 and `test` of the `push` suite (id 870, failure) at 130. With `rerunBetweenPages`, the
 * PR suite's `test` is re-run right after page 1 is served. `main` lists `test` green.
 */
function github(rerunBetweenPages: boolean): GithubChecks {
  const head: Run[] = Array.from({ length: 150 }, (_, i) => ({ id: 1_000 - i, name: `job-${i}`, status: "completed", conclusion: "success" }));
  head[120] = { id: 880, name: "test", status: "completed", conclusion: "success" };
  head[130] = { id: 870, name: "test", status: "completed", conclusion: "failure" };
  let listing = head;
  let rerun = rerunBetweenPages;
  const fetch = (input: string | URL | Request): Promise<Response> => {
    const url = new URL(String(input));
    const page = Number(url.searchParams.get("page") ?? "1");
    const onMain = url.pathname.includes("/commits/main/");
    const runs = onMain ? [{ id: 5, name: "test", status: "completed", conclusion: "success" }] : listing.slice((page - 1) * PAGE, page * PAGE);
    if (!onMain && page === 1 && rerun) {
      rerun = false;
      listing = [{ id: 2_000, name: "test", status: "in_progress", conclusion: null }, ...listing.filter((r) => r.id !== 880)];
    }
    return Promise.resolve(new Response(JSON.stringify({ total_count: runs.length, check_runs: runs }), { status: 200 }));
  };
  return new GithubChecks(new GithubApi({ token: TOKEN, fetch }));
}

const unit = { repo: "javiercervilla/relief", acceptance: { checks: ["test"] } } as unknown as Unit;

describe("A3 · a name torn across two pages read at two instants", () => {
  it("control: with nothing re-run, the newest `test` (success) decides and J5 passes", async () => {
    expect(await github(false).conclusions(unit.repo, SHA, ["test"])).toEqual({ test: "success" });
    expect(await checksStep(unit, SHA, github(false))).toBe("pass");
  });

  it("H5: a re-run between pages never lets the older suite's failure decide `test`", async () => {
    const got = await github(true).conclusions(unit.repo, SHA, ["test"]);
    expect(["success", null]).toContain(got.test);
  });

  it("H5 end to end: J5 does not reject ci_red a submission whose newest `test` passed and is re-running", async () => {
    expect(await checksStep(unit, SHA, github(true))).not.toMatchObject({ reason: "ci_red" });
  });
});
