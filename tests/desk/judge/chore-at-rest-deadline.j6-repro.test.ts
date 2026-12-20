/**
 * J6 adversary repro for U-relief-0008: a chore already at rest in the J6 queue (a row from before
 * RELE-84) must leave the queue with a verdict once J6's delivery window closes. The poller's
 * deadline writes through `recordAdversarial`; if that write throws for a chore, the row stays in
 * the J6 queue with no verdict on every pass, for good.
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { JudgeDeps } from "../../../src/desk/judge/judge.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { choreOf } from "../chore-fixtures.js";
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
beforeEach(() => {
  h = new Harness();
  store = h.open();
  const checks = new FakeJudgeChecks();
  deps = {
    config: { repo: "javiercervilla/relief" } as JudgeDeps["config"],
    git: ancestryGit([...MAIN_SIDE]),
    forge: new FakeForge(),
    checks,
    runs: checks,
  };
});
afterEach(() => h.dispose());

/** A chore with a green J5 and no verdict, written straight into the store file. */
function choreAtRest(): string {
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
  return id;
}

describe("U-relief-0008 adversary: a chore at rest in J6 past its deadline", () => {
  it("leaves the J6 queue with a verdict once the delivery window closes", async () => {
    const id = choreAtRest();
    h.clock.advance(46);
    await judgeTick(store, deps, h.clock.now());
    await judgeTick(store, deps, h.clock.now());
    expect(store.pendingAdversarial().map((p) => p.id)).not.toContain(id);
    expect(store.submission("alice", id)?.verdict ?? null).not.toBeNull();
  });
});
