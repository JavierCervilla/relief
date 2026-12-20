/**
 * J6 adversary repro for U-relief-0008, second submission: a chore at rest in the J6 queue (a row
 * from before RELE-84) whose pull request moved to another head must end as I8 says, REJECTED
 * lease_invalid at J1. The fix accepts a chore at rest whatever J6 decided, so the head nobody
 * judged any more gets an ACCEPTED instead.
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { JudgeDeps } from "../../../src/desk/judge/judge.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { choreOf } from "../chore-fixtures.js";
import { leaseBranch } from "../../../src/desk/store/desk-store.js";
import { Harness, leaseId, next, unitFixture } from "../store/helpers.js";
import { ancestryGit, MAIN_SIDE } from "./repro-fakes.js";
import { FakeForge, FakeJudgeChecks } from "./scenarios.js";

type Name = "J1" | "J2" | "J3" | "J4" | "J5" | "J6";
type Status = "pass" | "pending" | "not_applicable";
const step = (name: Name, status: Status) => ({ step: name, status });
const EARLY = [step("J1", "pass"), step("J2", "pass"), step("J3", "pass")];
const JUDGING: Judgement = {
  verdict: null,
  reason: null,
  steps: [...EARLY, step("J4", "not_applicable"), step("J5", "pending"), step("J6", "not_applicable")],
};
const GREEN = [...EARLY, step("J4", "not_applicable"), step("J5", "pass"), step("J6", "not_applicable")];
const PR = "https://github.com/javiercervilla/relief/pull/7";
const HEAD = "1".repeat(40);

let h: Harness;
let store: SqliteDeskStore;
let deps: JudgeDeps;
let forge: FakeForge;
beforeEach(() => {
  h = new Harness();
  store = h.open();
  const checks = new FakeJudgeChecks();
  forge = new FakeForge();
  deps = {
    config: { repo: "javiercervilla/relief" } as JudgeDeps["config"],
    git: ancestryGit([...MAIN_SIDE]),
    forge,
    checks,
    runs: checks,
  };
});
afterEach(() => h.dispose());

/** A chore with a green J5 and no verdict, written straight into the store file. */
function choreAtRest(): { id: string; lease: string } {
  store.seed(choreOf(unitFixture(1)));
  const lease = leaseId(next(store, "alice"));
  const sent = store.submit({ handle: "alice", idempotencyKey: "k", request: { lease_id: lease, pr_url: PR, head_sha: HEAD } });
  if ("error" in sent) throw new Error(sent.error);
  const id = sent.submission.id;
  store.recordJudgement(id, JUDGING);
  const raw = new DatabaseSync(h.path);
  try {
    raw.prepare("UPDATE submissions SET steps = ?, j6_since = ? WHERE id = ?")
      .run(JSON.stringify(GREEN), h.clock.now().getTime(), id);
  } finally {
    raw.close();
  }
  return { id, lease };
}

describe("U-relief-0008 adversary: a chore at rest in J6 whose pull request moved", () => {
  it("ends REJECTED lease_invalid, not ACCEPTED on the old head", async () => {
    const { id, lease } = choreAtRest();
    forge.open(PR, leaseBranch(lease), "2".repeat(40));
    await judgeTick(store, deps, h.clock.now());
    const s = store.submission("alice", id);
    expect(s?.verdict ?? null).toBe("REJECTED");
    expect(s?.reason ?? null).toBe("lease_invalid");
  });
});
