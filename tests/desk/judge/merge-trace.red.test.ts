/**
 * RELE-73, the trace: each merge the desk makes keeps the unit's `kind` and `policy_sha`, the sha256 of
 * the `auto_merge` it merged under, as canonical JSON (keys sorted). So the desk's history says which
 * kind merged by itself and under which policy. A store written before the trace keeps its merges.
 */

import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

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
const sha256 = (text: string): string => createHash("sha256").update(text).digest("hex");

const merger: MergePort = {
  merge: (): Promise<MergeOutcome> => Promise.resolve({ merged: true, sha: "b".repeat(40) }),
};

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

function raw<T>(read: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(h.path);
  try {
    return read(db);
  } finally {
    db.close();
  }
}

/** Unit 1 of `kind`, ACCEPTED on HEAD and merged under `autoMerge`; returns its submission id. */
async function mergedUnder(kind: "fix" | "feature", autoMerge: unknown): Promise<string> {
  const forge = new FakeForge();
  const checks = new FakeJudgeChecks();
  const config = { repo: "javiercervilla/relief", auto_merge: autoMerge } as unknown as JudgeDeps["config"];
  const deps: JudgeDeps = { config, git: ancestryGit(MAIN_SIDE), forge, checks, runs: checks, merger };
  store.seed({ ...unitFixture(1), kind });
  const lease = leaseId(next(store, "alice"));
  const sent = store.submit({ handle: "alice", idempotencyKey: `trace-${kind}`, request: { lease_id: lease, pr_url: PR_URL, head_sha: HEAD } });
  if ("error" in sent) throw new Error(sent.error);
  store.recordJudgement(sent.submission.id, PASSED);
  forge.open(PR_URL, "alice", HEAD);
  await judgeTick(store, deps, h.clock.now());
  const repros = [{ path: REPRO, test_id: REPRO_ID, class: "regression" as const, claim: "it breaks" }];
  const delivery = { schema: "relevo.desk.repros/v1" as const, submission_id: sent.submission.id, head_sha: HEAD, repro_commit: REPRO_COMMIT, repros };
  expect(store.deliverRepros({ adversary: "eve", delivery, blobs: { [REPRO]: "f".repeat(40) } })).toBe("recorded");
  checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: GREEN3, base: GREEN3 }]));
  await judgeTick(store, deps, h.clock.now());
  return sent.submission.id;
}

const traceOf = (id: string): unknown =>
  raw((db) => db.prepare("SELECT outcome, kind, policy_sha FROM merges WHERE submission_id = ?").get(id));

describe("the trace of the desk's merges", () => {
  it("keeps the kind and the sha256 of the canonical policy it merged under", async () => {
    const id = await mergedUnder("fix", { fix: true, feature: false });
    expect(traceOf(id)).toEqual({ outcome: "merged", kind: "fix", policy_sha: sha256('{"feature":false,"fix":true}') });
  });

  it("hashes the boolean policy as it is written", async () => {
    const id = await mergedUnder("feature", true);
    expect(traceOf(id)).toEqual({ outcome: "merged", kind: "feature", policy_sha: sha256("true") });
  });

  it("a store written before the trace gets its columns and keeps its merges, with no trace", async () => {
    const id = await mergedUnder("fix", { fix: true });
    // As a version-13 desk wrote it: the store stays open, idle, as a restarted desk would find the file.
    raw((db) => db.exec("ALTER TABLE merges DROP COLUMN kind; ALTER TABLE merges DROP COLUMN policy_sha; PRAGMA user_version = 13"));
    h.open();
    expect(traceOf(id)).toEqual({ outcome: "merged", kind: null, policy_sha: null });
  });
});
