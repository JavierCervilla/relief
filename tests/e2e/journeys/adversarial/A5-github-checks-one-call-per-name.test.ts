/**
 * Adversarial pass on RELE-22, round 1. The promise (README, CHANGELOG): `GithubChecks` is the desk's
 * `ChecksPort` over GitHub's REST API; intake has a 25 s budget under the 30 s `propose_unit` waits, and
 * «una propuesta queda guardada dentro del plazo o no queda»; J4-J5 are judged «en un sondeo cada 60 s,
 * con plazo de 60 min».
 *
 * H1 (A5, N-large): `conclusions` makes one GitHub request per check name, one after the other. The
 * repo's own `desk.config.json` has 62 `required_checks`, so intake's `baseChecksProblem` spends 62
 * round trips of the 25 s budget before the first red run starts. At ~350 ms a round trip and ~2 s a
 * Docker run (container, one vitest case, inspect, report, removal), 62 × 0.35 + 3 × 2 ≈ 27.7 s: an
 * honest proposal on the shipped config answers `503` with `Retry-After: 60` every time, and every
 * retry spends the same. Scaled 1/25 below (14 ms a round trip, 80 ms a run, a 1 s budget).
 *
 * H2 (A5, N-large): the same per-name cost in J5. One poll of one submission whose CI is still running
 * asks 62 check runs; at one poll a minute that is 3 720 requests an hour per submission, so two
 * submissions waiting on CI outrun GitHub's 5 000 requests an hour of a token, every call then throws
 * «rate limited», and both end `FAULT runner_lost` at the 60 min deadline instead of being judged.
 *
 * Triage: ENDURECIMIENTO for both. The input is real (the shipped config, a normal GitHub latency and
 * quota), but at 990fae5 nothing builds `GithubChecks` into a running desk: the judge and intake's
 * GitHub port are not wired yet (README «Qué no hay todavía»). It becomes a blocker the day they are.
 *
 * Fixed in RELE-22 round 1: `conclusions` reads the commit's check runs in one paged listing and
 * resolves every name from it, so H1 and H2 now pass and stay as permanent gates (ratchet).
 *
 * RELE-61 made the battery one required check (three in all), so the ratchet keeps its N-large
 * input itself: the 62 names the config required until then.
 */

import { setTimeout as sleep } from "node:timers/promises";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GithubApi } from "../../../../src/desk/github/api.js";
import { GithubChecks } from "../../../../src/desk/github/checks.js";
import { intake } from "../../../../src/desk/intake.js";
import { checksStep } from "../../../../src/desk/judge/checks-step.js";
import { JUDGE_EVERY_MS } from "../../../../src/desk/judge/tick.js";
import type { Unit } from "../../../../src/desk/unit.js";
import { proposal, world, type World } from "../../../desk/intake-fakes.js";

const TOKEN = "ghs_0123456789abcdefghijABCDEFGHIJ";
const SHA = "9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d";
/** GitHub's documented primary limit for a personal access token or an app installation's base rate. */
const GITHUB_REQUESTS_PER_HOUR = 5_000;

/** 1/25 of real time: 350 ms a round trip, 2 s a run, the 25 s budget. */
const ROUND_TRIP_MS = 14;
const RUN_MS = 80;
const BUDGET_MS = 1_000;

/**
 * GitHub answering a check-runs query with one run per name: the name asked for (`check_name`) or,
 * for the commit's listing, every name in `names` on its first page (they fit one page of 100).
 */
function githubChecks(
  conclusion: string | null,
  names: readonly string[],
  delayMs = 0,
): { checks: GithubChecks; requests: string[] } {
  const requests: string[] = [];
  const fetch = async (input: string | URL | Request): Promise<Response> => {
    const url = new URL(String(input));
    requests.push(url.pathname);
    if (delayMs > 0) await sleep(delayMs);
    const asked = url.searchParams.get("check_name");
    const page = url.searchParams.get("page") ?? "1";
    const listed = asked !== null ? [asked] : page === "1" ? names : [];
    const status = conclusion === null ? "in_progress" : "completed";
    const body = { check_runs: listed.map((name, i) => ({ id: i + 1, name, status, conclusion })) };
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
  return { checks: new GithubChecks(new GithubApi({ token: TOKEN, fetch })), requests };
}

/** The 62 `required_checks` of `desk.config.json` before RELE-61. */
const REQUIRED_62 = [
  "Gate · typecheck + lint + tests",
  "Guardián · escalera de seguridad (secretos + SAST + deps)",
  ...Array.from({ length: 60 }, (_, i) => `Gate · la batería sabe ponerse roja (${String(i + 1)}/60)`),
];

let w: World;
beforeEach(() => {
  w = world();
  w.config = { ...w.config, required_checks: REQUIRED_62 };
  w.runner.hold = () => sleep(RUN_MS);
});
afterEach(() => w.store.close());

describe("A5 · one GitHub request per check name, against 62 required checks", () => {
  it("control: the same proposal and the same runs fit the budget when the checks answer at once", async () => {
    expect(w.config.required_checks).toHaveLength(62);
    const result = await intake(proposal(), w, AbortSignal.timeout(BUDGET_MS));
    expect(result.accepted).toBe(true);
  });

  it("H1: an honest proposal is stored within intake's budget with GithubChecks at a normal latency", async () => {
    const { checks } = githubChecks("success", w.config.required_checks, ROUND_TRIP_MS);
    const result = await intake(proposal(), { ...w, checks }, AbortSignal.timeout(BUDGET_MS));
    expect(result.accepted).toBe(true);
  });

  it("H2: two submissions waiting on CI stay under GitHub's hourly quota at one J5 poll a minute", async () => {
    const { checks, requests } = githubChecks(null, w.config.required_checks);
    const unit = { repo: w.config.repo, acceptance: { checks: [...w.config.required_checks] } } as unknown as Unit;
    expect(await checksStep(unit, SHA, checks)).toBe("pending");
    const pollsPerHour = 3_600_000 / JUDGE_EVERY_MS;
    expect(requests.length * pollsPerHour * 2).toBeLessThanOrEqual(GITHUB_REQUESTS_PER_HOUR);
  });
});
