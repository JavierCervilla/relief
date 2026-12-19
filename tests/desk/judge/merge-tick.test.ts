/**
 * The desk's merge in the poller (RELE-63): with `auto_merge` on, an ACCEPTED queues its merge and
 * the same pass tries it, at the head the judge accepted. A forge that throws or does not answer
 * records nothing and the next pass tries again; an outcome is recorded once and never tried again.
 * With `auto_merge` off, or no merge port wired, nothing is queued and nothing is merged.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { JudgeDeps } from "../../../src/desk/judge/judge.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { MergeOutcome, MergePort } from "../../../src/desk/ports.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "../store/helpers.js";
import { ancestryGit, GREEN3, HEAD, MAIN_SIDE, REPRO, REPRO_COMMIT, REPRO_ID, reproReportOf } from "./repro-fakes.js";
import { FakeForge, FakeJudgeChecks, PR_URL } from "./scenarios.js";

const MERGED = "b".repeat(40);
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const LATER = (["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }));
const PASSED: Judgement = { verdict: null, reason: null, steps: [...EARLY, ...LATER] };

/** A merge port that answers from a script, one answer per call, and records each call. */
class FakeMerger implements MergePort {
  readonly calls: Array<[string, string]> = [];
  constructor(private readonly answers: Array<MergeOutcome | Error | "hang">) {}

  merge(url: string, headSha: string): Promise<MergeOutcome> {
    this.calls.push([url, headSha]);
    const answer = this.answers.shift() ?? new Error("no answer scripted");
    if (answer === "hang") return new Promise(() => undefined);
    return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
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

function depsWith(autoMerge: boolean, merger?: MergePort): JudgeDeps {
  const config = { repo: "javiercervilla/relief", auto_merge: autoMerge } as JudgeDeps["config"];
  return { config, git: ancestryGit(MAIN_SIDE), forge, checks, runs: checks, ...(merger === undefined ? {} : { merger }) };
}

/** A submission on unit 1 with J1-J3 passed, a delivery whose repro does not reproduce. */
async function readyToAccept(deps: JudgeDeps): Promise<string> {
  store.seed(unitFixture(1));
  const lease = leaseId(next(store, "alice"));
  const sent = store.submit({ handle: "alice", idempotencyKey: "merge-1", request: { lease_id: lease, pr_url: PR_URL, head_sha: HEAD } });
  if ("error" in sent) throw new Error(sent.error);
  store.recordJudgement(sent.submission.id, PASSED);
  forge.open(PR_URL, "alice", HEAD);
  await judgeTick(store, deps, h.clock.now());
  const repros = [{ path: REPRO, test_id: REPRO_ID, class: "regression" as const, claim: "it breaks" }];
  const delivery = { schema: "relevo.desk.repros/v1" as const, submission_id: sent.submission.id, head_sha: HEAD, repro_commit: REPRO_COMMIT, repros };
  expect(store.deliverRepros({ adversary: "eve", delivery, blobs: { [REPRO]: "f".repeat(40) } })).toBe("recorded");
  checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: GREEN3, base: GREEN3 }]));
  return sent.submission.id;
}

const tick = (deps: JudgeDeps, limitMs?: number) => judgeTick(store, deps, h.clock.now(), limitMs);
const verdictOf = (id: string) => store.submission("alice", id)?.verdict ?? null;

describe("the merge round", () => {
  it("auto_merge on: the pass that records ACCEPTED merges the judged head", async () => {
    const merger = new FakeMerger([{ merged: true, sha: MERGED }]);
    const deps = depsWith(true, merger);
    const id = await readyToAccept(deps);
    await tick(deps);
    expect(verdictOf(id)).toBe("ACCEPTED");
    expect(merger.calls).toEqual([[PR_URL, HEAD]]);
    expect(store.pendingMerges()).toEqual([]);
    await tick(deps);
    expect(merger.calls).toHaveLength(1);
  });

  it("auto_merge off: ACCEPTED, nothing queued, nothing merged", async () => {
    const merger = new FakeMerger([{ merged: true, sha: MERGED }]);
    const deps = depsWith(false, merger);
    const id = await readyToAccept(deps);
    await tick(deps);
    expect(verdictOf(id)).toBe("ACCEPTED");
    expect(merger.calls).toEqual([]);
    expect(store.pendingMerges()).toEqual([]);
  });

  it("auto_merge on with no merge port wired: nothing queued that nobody would settle", async () => {
    const deps = depsWith(true);
    const id = await readyToAccept(deps);
    await tick(deps);
    expect(verdictOf(id)).toBe("ACCEPTED");
    expect(store.pendingMerges()).toEqual([]);
  });

  it("a forge that throws records nothing; the next pass tries again", async () => {
    const merger = new FakeMerger([new Error("github: merge: HTTP 502"), { merged: true, sha: MERGED }]);
    const deps = depsWith(true, merger);
    const id = await readyToAccept(deps);
    await tick(deps);
    expect(store.pendingMerges().map((m) => m.id)).toEqual([id]);
    await tick(deps);
    expect(merger.calls).toEqual([[PR_URL, HEAD], [PR_URL, HEAD]]);
    expect(store.pendingMerges()).toEqual([]);
  });

  it("a forge that never answers is cut at the call limit and tried again", async () => {
    const merger = new FakeMerger(["hang", { merged: false, reason: "not_mergeable" }]);
    const deps = depsWith(true, merger);
    const id = await readyToAccept(deps);
    await tick(deps, 20);
    expect(store.pendingMerges().map((m) => m.id)).toEqual([id]);
    await tick(deps, 20);
    expect(store.pendingMerges()).toEqual([]);
  });

  it("not merged is recorded once: the submission stays ACCEPTED and is not tried again", async () => {
    const merger = new FakeMerger([{ merged: false, reason: "head_moved" }]);
    const deps = depsWith(true, merger);
    const id = await readyToAccept(deps);
    await tick(deps);
    await tick(deps);
    expect(merger.calls).toEqual([[PR_URL, HEAD]]);
    expect(verdictOf(id)).toBe("ACCEPTED");
    expect(store.unit("U-relief-0001")?.state).toBe("accepted");
  });

  it("auto_merge turned off after a merge was queued: the queued merge is not tried", async () => {
    const merger = new FakeMerger([new Error("down"), { merged: true, sha: MERGED }]);
    const id = await readyToAccept(depsWith(true, merger));
    await tick(depsWith(true, merger));
    expect(store.pendingMerges().map((m) => m.id)).toEqual([id]);
    await tick(depsWith(false, merger));
    expect(merger.calls).toHaveLength(1);
  });
});
