/**
 * A unit whose ACCEPTED pull request is merged is `merged`, whoever merged it: the desk with
 * `auto_merge`, or a person. The judge's pass asks the merge watch port, for each `accepted` unit,
 * whether its ACCEPTED submission's pull request is merged into the default branch at the judged
 * head, and records the unit as `merged` once it is. A port that throws or answers null leaves the
 * unit `accepted` for the next pass; a `merged` unit is never asked about again. Without this, no
 * unit of a desk that does not merge ever reaches `merged`: its dependants never open and the
 * migration signal (`state=merged`) counts nothing.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { JudgeDeps } from "../../../src/desk/judge/judge.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "../store/helpers.js";
import { ancestryGit, GREEN3, HEAD, MAIN_SIDE, REPRO, REPRO_COMMIT, REPRO_ID, reproReportOf } from "./repro-fakes.js";
import { FakeForge, FakeJudgeChecks, PR_URL } from "./scenarios.js";

const MERGED = "b".repeat(40);
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const LATER = (["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }));
const PASSED: Judgement = { verdict: null, reason: null, steps: [...EARLY, ...LATER] };

/** A merge watch that gives its current answer to every call, and records each call. */
class FakeWatch {
  readonly calls: Array<[string, string]> = [];
  answer: string | null | Error = null;

  mergedAt(url: string, headSha: string): Promise<string | null> {
    this.calls.push([url, headSha]);
    return this.answer instanceof Error ? Promise.reject(this.answer) : Promise.resolve(this.answer);
  }
}

let h: Harness;
let store: SqliteDeskStore;
let forge: FakeForge;
let checks: FakeJudgeChecks;
beforeEach(() => {
  h = new Harness();
  store = h.open();
  forge = new FakeForge();
  checks = new FakeJudgeChecks();
});
afterEach(() => h.dispose());

function depsWith(mergeWatch: FakeWatch): JudgeDeps {
  const config = { repo: "javiercervilla/relief", auto_merge: false } as JudgeDeps["config"];
  return { config, git: ancestryGit(MAIN_SIDE), forge, checks, runs: checks, mergeWatch };
}

/** Unit 1 ACCEPTED on HEAD, with `auto_merge` off: the desk does not merge it. */
async function accepted(deps: JudgeDeps): Promise<void> {
  store.seed(unitFixture(1));
  const lease = leaseId(next(store, "alice"));
  const sent = store.submit({ handle: "alice", idempotencyKey: "watch-1", request: { lease_id: lease, pr_url: PR_URL, head_sha: HEAD } });
  if ("error" in sent) throw new Error(sent.error);
  store.recordJudgement(sent.submission.id, PASSED);
  forge.open(PR_URL, "alice", HEAD);
  await judgeTick(store, deps, h.clock.now());
  const repros = [{ path: REPRO, test_id: REPRO_ID, class: "regression" as const, claim: "it breaks" }];
  const delivery = { schema: "relevo.desk.repros/v1" as const, submission_id: sent.submission.id, head_sha: HEAD, repro_commit: REPRO_COMMIT, repros };
  expect(store.deliverRepros({ adversary: "eve", delivery, blobs: { [REPRO]: "f".repeat(40) } })).toBe("recorded");
  checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: GREEN3, base: GREEN3 }]));
  await judgeTick(store, deps, h.clock.now());
  expect(store.submission("alice", sent.submission.id)?.verdict).toBe("ACCEPTED");
}

const stateOf = (): string | undefined => store.unit(unitFixture(1).id)?.state;

describe("an accepted unit whose pull request a person merged", () => {
  it("is merged once the watch sees its pull request merged at the judged head, and never asked again", async () => {
    const watch = new FakeWatch();
    const deps = depsWith(watch);
    await accepted(deps);
    await judgeTick(store, deps, h.clock.now());
    watch.answer = new Error("github: HTTP 502");
    await judgeTick(store, deps, h.clock.now());
    expect({ state: stateOf(), asked: watch.calls.length >= 2 }).toEqual({ state: "accepted", asked: true });
    watch.answer = MERGED;
    await judgeTick(store, deps, h.clock.now());
    expect({ state: stateOf(), last: watch.calls.at(-1) }).toEqual({ state: "merged", last: [PR_URL, HEAD] });
    const asked = watch.calls.length;
    await judgeTick(store, deps, h.clock.now());
    expect(watch.calls.length).toBe(asked);
  });
});
