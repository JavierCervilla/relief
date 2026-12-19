/**
 * The judge's poller (RELE-12): one pass judges every pending submission on J4-J5 and records what
 * decided; past the deadline a submission still waiting is FAULT runner_lost; a forge that throws on
 * one submission does not stop the others; two passes at once record once; the loop runs only on a
 * server with a judge.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { JudgeDeps } from "../../../src/desk/judge/judge.js";
import { judgeTick, startJudgeLoop } from "../../../src/desk/judge/tick.js";
import type { PullRequestFacts } from "../../../src/desk/ports.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { SqliteTokenStore } from "../../../src/desk/store/token-store.js";
import { createDeskHttpServer } from "../../../src/http/server.js";
import { Harness, leaseId, next, unitFixture } from "../store/helpers.js";
import { FakeForge, FakeJudgeChecks, PR_URL, reportOf } from "./scenarios.js";

/** Runs the runner lost: a FAULT decided at once, on J4. */
const LOST = { lost: "a run on the runner did not end on its own" };

const PR_9 = "https://github.com/javiercervilla/relief/pull/9";
const HEAD = "a".repeat(40);
const HEAD_2 = "c".repeat(40);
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
  deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: {} as JudgeDeps["git"], forge, checks, runs: checks };
});
afterEach(() => h.dispose());

let keys = 0;
/** `handle` takes unit `n` and sends a submission of `pr` at `head` whose J1-J3 passed. */
function judging(handle: string, n: number, pr = PR_URL, head = HEAD): string {
  store.seed(unitFixture(n));
  const lease = leaseId(next(store, handle, { another: true }));
  keys += 1;
  const result = store.submit({ handle, idempotencyKey: `tick-${keys}`, request: { lease_id: lease, pr_url: pr, head_sha: head } });
  if ("error" in result) throw new Error(result.error);
  store.recordJudgement(result.submission.id, PASSED);
  forge.open(pr, handle, head);
  return result.submission.id;
}

const tick = () => judgeTick(store, deps, h.clock.now());
const verdict = (handle: string, id: string): string => {
  const s = store.submission(handle, id);
  return `${s?.verdict ?? "judging"} ${s?.reason ?? ""}`.trim();
};

describe("a pass", () => {
  it("records a decided verdict, and J4-J5 green keeps judging with J6 pending and the unit submitted", async () => {
    const red = judging("alice", 1);
    const green = judging("bob", 2, PR_9, HEAD_2);
    checks.reports.set(HEAD, reportOf(HEAD, ["failed", "failed", "failed"]));
    await tick();
    expect(verdict("alice", red)).toBe("REJECTED red_still_red");
    expect(verdict("bob", green)).toBe("judging");
    expect(store.submission("bob", green)?.steps.map((s) => s.status)).toEqual(["pass", "pass", "pass", "pass", "pass", "pending"]);
    expect(store.unit("U-relief-0002")?.state).toBe("submitted");
  });

  it("a forge that throws on one submission does not stop the others", async () => {
    const stuck = judging("alice", 1);
    const fine = judging("bob", 2, PR_9, HEAD_2);
    checks.redRuns.set(HEAD_2, LOST);
    const real = forge.pullRequest.bind(forge);
    forge.pullRequest = async (url: string): Promise<PullRequestFacts | null> => {
      if (url === PR_URL) throw new Error("forge unreachable");
      return real(url);
    };
    await tick();
    expect(verdict("alice", stuck)).toBe("judging");
    expect(verdict("bob", fine)).toBe("FAULT runner_lost");
  });

  it("two passes at once record one verdict", async () => {
    const id = judging("alice", 1);
    checks.redRuns.set(HEAD, LOST);
    await Promise.all([tick(), tick()]);
    expect(verdict("alice", id)).toBe("FAULT runner_lost");
    expect(store.unit("U-relief-0001")?.state).toBe("leased");
  });
});

describe("a port or a record that misbehaves on one submission (fix round 1)", () => {
  it("a forge that never answers is cut off at the call limit: the others are judged, and at 60 min it is runner_lost", async () => {
    const hung = judging("alice", 1);
    const fine = judging("bob", 2, PR_9, HEAD_2);
    checks.redRuns.set(HEAD_2, LOST);
    const real = forge.pullRequest.bind(forge);
    forge.pullRequest = (url: string) => (url === PR_URL ? new Promise(() => undefined) : real(url));
    const done = (limitMs: number) =>
      Promise.race([judgeTick(store, deps, h.clock.now(), limitMs).then(() => true), new Promise((r) => setTimeout(() => r(false), 500))]);
    expect(await done(20)).toBe(true);
    expect(verdict("bob", fine)).toBe("FAULT runner_lost");
    h.clock.advance(60);
    expect(await done(20)).toBe(true);
    expect(verdict("alice", hung)).toBe("FAULT runner_lost");
  });

  it("a record that throws on one submission does not stop the pass", async () => {
    const bad = judging("alice", 1);
    const fine = judging("bob", 2, PR_9, HEAD_2);
    checks.redRuns.set(HEAD, LOST).set(HEAD_2, LOST);
    const record = store.recordVerdict.bind(store);
    const flaky = new Proxy(store, {
      get: (target, key) =>
        key === "recordVerdict"
          ? (id: string, j: Judgement) => {
              if (id === bad) throw new Error("bad row");
              record(id, j);
            }
          : (Reflect.get(target, key, target) as () => unknown).bind(target),
    });
    await judgeTick(flaky, deps, h.clock.now());
    expect(verdict("alice", bad)).toBe("judging");
    expect(verdict("bob", fine)).toBe("FAULT runner_lost");
  });
});

describe("the deadline: 60 min from J1-J3", () => {
  it("J4 still pending at 59 min keeps judging; at 60 min it is FAULT runner_lost on J4", async () => {
    const id = judging("alice", 1);
    checks.redRuns.set(HEAD, "running");
    h.clock.advance(59);
    await tick();
    expect(verdict("alice", id)).toBe("judging");
    h.clock.advance(1);
    await tick();
    expect(verdict("alice", id)).toBe("FAULT runner_lost");
    expect(store.submission("alice", id)?.steps[3]).toMatchObject({ step: "J4", status: "fail", detail: expect.stringMatching(/^not your code: /) });
  });

  it("J5 still pending past the deadline: FAULT runner_lost on J5", async () => {
    const id = judging("alice", 1);
    checks.set(HEAD, "Gate · typecheck + lint + tests", null);
    h.clock.advance(60);
    await tick();
    expect(verdict("alice", id)).toBe("FAULT runner_lost");
    expect(store.submission("alice", id)?.steps.map((s) => s.status)).toEqual(["pass", "pass", "pass", "pass", "fail", "skipped"]);
  });

  it("a forge that does not answer until the deadline: FAULT runner_lost, and the lapsed unit goes back to open", async () => {
    const id = judging("alice", 1);
    forge.down = true;
    h.clock.advance(60);
    await tick();
    expect(verdict("alice", id)).toBe("FAULT runner_lost");
    expect(store.unit("U-relief-0001")?.state).toBe("open");
  });
});

describe("the loop", () => {
  afterEach(() => vi.useRealTimers());

  it("runs one pass at a time", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    judging("alice", 1);
    let calls = 0;
    forge.pullRequest = () => {
      calls += 1;
      return new Promise(() => undefined);
    };
    const stop = startJudgeLoop(store, deps, h.clock.now, 1000);
    for (let i = 0; i < 3; i++) await vi.advanceTimersByTimeAsync(1000);
    stop();
    expect(calls).toBe(1);
  });

  it("a server with a judge runs it every 60 s; one without a judge never does", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let passes = 0;
    const counted = new Proxy(store, {
      get: (target, key) => (key === "pendingVerdicts" ? () => (passes += 1, []) : Reflect.get(target, key, target)),
    });
    const tokens = new SqliteTokenStore({ path: ":memory:", clock: h.clock.now });
    const base = { store: counted, tokens, join: { text: "", sha256: "" }, clock: h.clock.now };
    const without = createDeskHttpServer(base);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(passes).toBe(0);
    const withJudge = createDeskHttpServer({ ...base, judge: deps });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(passes).toBe(1);
    for (const server of [without, withJudge]) server.close();
    tokens.close();
  });
});
