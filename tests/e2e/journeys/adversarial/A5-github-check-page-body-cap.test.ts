/**
 * Adversarial pass on RELE-22, round 2 (diff 990fae5..48d84ea). The promise (CHANGELOG): check
 * conclusions come from one listing of the commit's check runs, 100 a page, «cada una con su tiempo
 * límite y su tope de tamaño»; a commit is refused only past 10 pages.
 *
 * H4 (A5, N-large body): a check run in GitHub's listing carries its `output`, whose `summary` and
 * `text` take up to 65 535 characters each (GitHub's documented limit; test and coverage reporters
 * fill them). Before the round, a request filtered by `check_name` brought the runs of one name; now
 * one page brings 100 runs of every name, and the 8 MiB JSON cap of `GithubApi.json` was sized for
 * «a page of 100 workflow runs». About 64 runs at the limit fill it: a commit of one page throws
 * «the answer is too large» and no required check is ever read.
 *
 * Triage: ENDURECIMIENTO. The input is a real repo's (a reporter per matrix job), but uncommon, the
 * failure is closed (a throw, then FAULT at the judge's deadline), and at 48d84ea nothing builds
 * `GithubChecks` into a running desk.
 *
 * Fixed in RELE-56: a page of check runs is read under its own budget (`MAX_CHECK_PAGE_BYTES`, sized
 * for 100 runs with outputs at the limit). H4 passes and stays as a permanent gate (ratchet).
 */

import { describe, expect, it } from "vitest";

import { GithubApi } from "../../../../src/desk/github/api.js";
import { GithubChecks } from "../../../../src/desk/github/checks.js";

const TOKEN = "ghs_0123456789abcdefghijABCDEFGHIJ";
const SHA = "9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d";
/** GitHub's limit for a check run's `output.summary` and `output.text`. */
const OUTPUT_LIMIT = 65_535;
const line = "  ✓ suite › case passes in 12 ms\n";
const full = line.repeat(Math.ceil(OUTPUT_LIMIT / line.length)).slice(0, OUTPUT_LIMIT);

/** One page of `count` runs (`build` among them), each reporter run with its output at the limit. */
function onePage(count: number, reported: boolean): GithubChecks {
  const runs = Array.from({ length: count }, (_, i) => ({
    id: i + 1,
    name: i === 0 ? "build" : `tests (shard ${i})`,
    status: "completed",
    conclusion: "success",
    output: { title: "Test results", summary: reported ? full : null, text: reported ? full : null, annotations_count: 0 },
  }));
  const body = JSON.stringify({ total_count: count, check_runs: runs });
  const fetch = (): Promise<Response> => Promise.resolve(new Response(body, { status: 200 }));
  return new GithubChecks(new GithubApi({ token: TOKEN, fetch }));
}

describe("A5 · a page of check runs with their outputs against the JSON cap", () => {
  it("control: the same 70 runs without outputs are read", async () => {
    expect(await onePage(70, false).conclusions("javiercervilla/relief", SHA, ["build"])).toEqual({ build: "success" });
  });

  it("H4: 70 reporter runs with outputs at GitHub's limit, one page, are read", async () => {
    expect(await onePage(70, true).conclusions("javiercervilla/relief", SHA, ["build"])).toEqual({ build: "success" });
  });
});
