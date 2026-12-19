/**
 * J6 in the poller (RELE-13): the second round of `judgeTick` runs J6 on every submission whose J5
 * passed, records what decided, and keeps J6's deadlines: 45 min to deliver, 90 min for CI on a
 * delivery, none while a person decides a dispute.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { JudgeDeps } from "../../../src/desk/judge/judge.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { AdversarialReading, Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "../store/helpers.js";
import { ancestryGit, BASE, GREEN3, HEAD, RED3, REPRO, REPRO_COMMIT, REPRO_ID, MAIN_SIDE, reproReportOf } from "./repro-fakes.js";
import { FakeForge, FakeJudgeChecks, PR_URL } from "./scenarios.js";

/** Runs the runner lost: a FAULT decided at once, on J6. */
const LOST = { lost: "a run on the runner did not end on its own" };

const PR_9 = "https://github.com/javiercervilla/relief/pull/9";
const HEAD_2 = "c".repeat(40);
const COMMIT_2 = "9".repeat(40);
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const PASSED: Judgement = { verdict: null, reason: null, steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))] };

let h: Harness;
let store: SqliteDeskStore;
let forge: FakeForge;
let checks: FakeJudgeChecks;
let deps: JudgeDeps;
beforeEach(() => {
  h = new Harness();
  store = h.open();
  forge = new FakeForge();
  checks = new FakeJudgeChecks();
  deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: ancestryGit([...MAIN_SIDE, [BASE, HEAD_2]]), forge, checks, runs: checks };
});
afterEach(() => h.dispose());

const tick = (limitMs?: number) => judgeTick(store, deps, h.clock.now(), limitMs);

let keys = 0;
/** `handle` takes unit `n` and sends a submission whose J1-J3 passed; the first tick greens J4-J5. */
function judging(handle: string, n: number, pr = PR_URL, head = HEAD): string {
  store.seed(unitFixture(n));
  const lease = leaseId(next(store, handle, { another: true }));
  keys += 1;
  const result = store.submit({ handle, idempotencyKey: `j6-${keys}`, request: { lease_id: lease, pr_url: pr, head_sha: head } });
  if ("error" in result) throw new Error(result.error);
  store.recordJudgement(result.submission.id, PASSED);
  forge.open(pr, handle, head);
  return result.submission.id;
}

function deliver(id: string, head = HEAD, commit = REPRO_COMMIT): void {
  const delivery = {
    schema: "relevo.desk.repros/v1" as const,
    submission_id: id,
    head_sha: head,
    repro_commit: commit,
    repros: [{ path: REPRO, test_id: REPRO_ID, class: "regression" as const, claim: "it breaks" }],
  };
  expect(store.deliverRepros({ adversary: "eve", delivery, blobs: { [REPRO]: "f".repeat(40) } })).toBe("recorded");
}

const verdict = (handle: string, id: string): string => {
  const s = store.submission(handle, id);
  return `${s?.verdict ?? "judging"} ${s?.reason ?? ""}`.trim();
};
const j6 = (id: string, handle = "alice") => store.submission(handle, id)?.steps.find((s) => s.step === "J6");

describe("the J6 round", () => {
  it("runs in the same pass that greens J4-J5, and waits for the delivery", async () => {
    const id = judging("alice", 1);
    await tick();
    expect(verdict("alice", id)).toBe("judging");
    expect(store.pendingAdversarial().map((p) => [p.id, p.j6Since])).toEqual([[id, h.clock.now().getTime()]]);
  });

  it("a repro that breaks the head: REJECTED adversarial_break, the unit back to the lease", async () => {
    const id = judging("alice", 1);
    await tick();
    deliver(id);
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: GREEN3 }]));
    await tick();
    expect(verdict("alice", id)).toBe("REJECTED adversarial_break");
    expect(store.unit("U-relief-0001")?.state).toBe("leased");
  });

  it("nothing reproduces: ACCEPTED, the unit accepted", async () => {
    const id = judging("alice", 1);
    await tick();
    deliver(id);
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: GREEN3, base: GREEN3 }]));
    await tick();
    expect(verdict("alice", id)).toBe("ACCEPTED");
    expect(store.unit("U-relief-0001")?.state).toBe("accepted");
  });

  it("a dispute keeps the submission judging and the unit submitted, and is recorded once", async () => {
    const id = judging("alice", 1);
    await tick();
    deliver(id);
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }]));
    await tick();
    expect(verdict("alice", id)).toBe("judging");
    expect(j6(id)).toMatchObject({ status: "pending", detail: "disputed: waiting for a person" });
    expect(store.unit("U-relief-0001")?.state).toBe("submitted");
    checks.down = true;
    await tick();
    expect(store.pendingAdversarial()[0]?.delivery?.repros.map((r) => r.status)).toEqual(["disputed"]);
  });

  it("a forge that throws on one submission does not stop the others", async () => {
    const stuck = judging("alice", 1);
    const fine = judging("bob", 2, PR_9, HEAD_2);
    await tick();
    deliver(stuck);
    deliver(fine, HEAD_2, COMMIT_2);
    checks.reproReports.set(COMMIT_2, reproReportOf([{ head: GREEN3, base: GREEN3 }], { commit: COMMIT_2 }));
    const real = forge.pullRequest.bind(forge);
    forge.pullRequest = async (url: string) => {
      if (url === PR_URL) throw new Error("forge unreachable");
      return real(url);
    };
    await tick();
    expect(verdict("alice", stuck)).toBe("judging");
    expect(verdict("bob", fine)).toBe("ACCEPTED");
  });

  it("a forge that never answers is cut off at the call limit, and the others are judged", async () => {
    const hung = judging("alice", 1);
    const fine = judging("bob", 2, PR_9, HEAD_2);
    await tick();
    deliver(fine, HEAD_2, COMMIT_2);
    checks.reproRuns.set(COMMIT_2, LOST);
    const real = forge.pullRequest.bind(forge);
    forge.pullRequest = (url: string) => (url === PR_URL ? new Promise(() => undefined) : real(url));
    const done = await Promise.race([tick(20).then(() => true), new Promise((r) => setTimeout(() => r(false), 500))]);
    expect(done).toBe(true);
    expect(verdict("bob", fine)).toBe("FAULT runner_lost");
    expect(verdict("alice", hung)).toBe("judging");
  });

  it("a record that throws on one submission does not stop the round", async () => {
    const bad = judging("alice", 1);
    const fine = judging("bob", 2, PR_9, HEAD_2);
    await tick();
    deliver(bad);
    deliver(fine, HEAD_2, COMMIT_2);
    checks.reproRuns.set(REPRO_COMMIT, LOST).set(COMMIT_2, LOST);
    const record = store.recordAdversarial.bind(store);
    const flaky = new Proxy(store, {
      get: (target, key) =>
        key === "recordAdversarial"
          ? (id: string, j: Judgement, r: [], seen: AdversarialReading) => {
              if (id === bad) throw new Error("bad row");
              record(id, j, r, seen);
            }
          : (Reflect.get(target, key, target) as () => unknown).bind(target),
    });
    await judgeTick(flaky, deps, h.clock.now());
    expect(verdict("alice", bad)).toBe("judging");
    expect(verdict("bob", fine)).toBe("FAULT runner_lost");
  });

  it("two passes at once record one verdict", async () => {
    const id = judging("alice", 1);
    await tick();
    deliver(id);
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: GREEN3, base: GREEN3 }]));
    await Promise.all([tick(), tick()]);
    expect(verdict("alice", id)).toBe("ACCEPTED");
  });

  it("a push during J6: REJECTED lease_invalid", async () => {
    const id = judging("alice", 1);
    await tick();
    forge.open(PR_URL, "alice", "b".repeat(40));
    await tick();
    expect(verdict("alice", id)).toBe("REJECTED lease_invalid");
  });
});

describe("J6's deadlines", () => {
  it("no delivery at 44 min keeps judging; at 45 min it is FAULT runner_lost on J6", async () => {
    const id = judging("alice", 1);
    await tick();
    h.clock.advance(44);
    await tick();
    expect(verdict("alice", id)).toBe("judging");
    h.clock.advance(1);
    await tick();
    expect(verdict("alice", id)).toBe("FAULT runner_lost");
    expect(j6(id)).toEqual({ step: "J6", status: "fail", detail: "not your code: the adversarial pass did not deliver in time" });
  });

  it("a delivery whose report still waits at 89 min keeps judging; at 90 min it is FAULT runner_lost", async () => {
    const id = judging("alice", 1);
    await tick();
    deliver(id);
    checks.reproRuns.set(REPRO_COMMIT, "running");
    h.clock.advance(89);
    await tick();
    expect(verdict("alice", id)).toBe("judging");
    h.clock.advance(1);
    await tick();
    expect(verdict("alice", id)).toBe("FAULT runner_lost");
    expect(j6(id)?.detail).toBe("not your code: the repros' runs did not finish before the judge's deadline");
  });

  it("ports that do not answer: FAULT runner_lost at the deadline too", async () => {
    const id = judging("alice", 1);
    await tick();
    deliver(id);
    checks.down = true;
    h.clock.advance(90);
    await tick();
    expect(verdict("alice", id)).toBe("FAULT runner_lost");
  });

  it("a dispute has no deadline: at 200 min it still judges", async () => {
    const id = judging("alice", 1);
    await tick();
    deliver(id);
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }]));
    await tick();
    h.clock.advance(200);
    await tick();
    expect(verdict("alice", id)).toBe("judging");
  });
});
