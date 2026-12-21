/**
 * J6 adversary repro for U-relief-0030: the policy per kind decides only what is queued, not what is
 * merged. A feature ACCEPTED while the policy merged features stays queued when its first merge does
 * not go through (the forge throws); once the policy is `{ fix: true, feature: false }` the merge
 * round still merges that feature, because `pendingMerges` is read whatever the unit's kind.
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

const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const LATER = (["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }));
const PASSED: Judgement = { verdict: null, reason: null, steps: [...EARLY, ...LATER] };

/** A merge port that merges every call and records it. */
class RecordingMerger implements MergePort {
  readonly calls: Array<[string, string]> = [];
  merge(url: string, headSha: string): Promise<MergeOutcome> {
    this.calls.push([url, headSha]);
    return Promise.resolve({ merged: true, sha: "b".repeat(40) });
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

/** A merge port whose forge cannot be reached: the merge stays queued for the next pass. */
class DownMerger implements MergePort {
  merge(): Promise<MergeOutcome> {
    return Promise.reject(new Error("github: HTTP 502"));
  }
}

function depsUnder(autoMerge: unknown, merger: MergePort): JudgeDeps {
  const config = { repo: "javiercervilla/relief", auto_merge: autoMerge } as unknown as JudgeDeps["config"];
  return { config, git: ancestryGit(MAIN_SIDE), forge, checks, runs: checks, merger };
}

describe("U-relief-0030 adversary: a feature queued before the policy turned features off", () => {
  it("is never merged by the desk once the policy says feature: false", async () => {
    const before = depsUnder(true, new DownMerger());
    store.seed({ ...unitFixture(1), kind: "feature" });
    const lease = leaseId(next(store, "alice"));
    const sent = store.submit({ handle: "alice", idempotencyKey: "policy-late", request: { lease_id: lease, pr_url: PR_URL, head_sha: HEAD } });
    if ("error" in sent) throw new Error(sent.error);
    store.recordJudgement(sent.submission.id, PASSED);
    forge.open(PR_URL, "alice", HEAD);
    await judgeTick(store, before, h.clock.now());
    const repros = [{ path: REPRO, test_id: REPRO_ID, class: "regression" as const, claim: "it breaks" }];
    const delivery = { schema: "relevo.desk.repros/v1" as const, submission_id: sent.submission.id, head_sha: HEAD, repro_commit: REPRO_COMMIT, repros };
    expect(store.deliverRepros({ adversary: "eve", delivery, blobs: { [REPRO]: "f".repeat(40) } })).toBe("recorded");
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: GREEN3, base: GREEN3 }]));
    await judgeTick(store, before, h.clock.now());
    expect(store.submission("alice", sent.submission.id)?.verdict).toBe("ACCEPTED");
    const merger = new RecordingMerger();
    await judgeTick(store, depsUnder({ fix: true, feature: false }, merger), h.clock.now());
    expect(merger.calls).toEqual([]);
  });
});
