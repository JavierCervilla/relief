/**
 * RELE-73: which units the desk merges by itself is a policy per kind in `desk.config.json`, never
 * something a unit or an agent says. `auto_merge` may name each kind: `{ "fix": true, "feature": false }`
 * merges a fix's ACCEPTED pull request and leaves a feature's for a person, and the other way round.
 * A chore is never a key and never merged by the desk (RELE-82).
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

/** Unit 1 of `kind`, ACCEPTED on HEAD under the policy `autoMerge`; returns the merge calls. */
async function acceptedUnder(kind: "fix" | "feature", autoMerge: Record<string, boolean>): Promise<Array<[string, string]>> {
  const merger = new RecordingMerger();
  const config = { repo: "javiercervilla/relief", auto_merge: autoMerge } as unknown as JudgeDeps["config"];
  const deps: JudgeDeps = { config, git: ancestryGit(MAIN_SIDE), forge, checks, runs: checks, merger };
  store.seed({ ...unitFixture(1), kind });
  const lease = leaseId(next(store, "alice"));
  const sent = store.submit({ handle: "alice", idempotencyKey: `policy-${kind}`, request: { lease_id: lease, pr_url: PR_URL, head_sha: HEAD } });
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
  return merger.calls;
}

describe("auto_merge as a policy per kind", () => {
  it("merges a feature when the policy turns feature on and fix off", async () => {
    expect(await acceptedUnder("feature", { fix: false, feature: true })).toEqual([[PR_URL, HEAD]]);
  });
});
