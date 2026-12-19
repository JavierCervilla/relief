/**
 * Adversarial pass, RELE-12 round 2, on the fix of H1: `base_red` only when every red check is a
 * finished red on `main`; while main's run has not finished (or was cancelled) J5 waits, bounded by
 * the 60-min deadline. The promise attacked: a FAULT is "not your code", the second FAULT of a lease
 * sends the unit to a person, and a cancelled run on main is no lever for free attempts.
 * `it.fails` is an open finding (its body asserts the promise); `it` is a probe the desk held.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { judgeLater, type JudgeDeps } from "../../../src/desk/judge/judge.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { Judgement, PendingVerdict } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "../store/helpers.js";
import { FakeForge, FakeJudgeChecks, PR_URL, reportOf } from "./scenarios.js";

const HEAD = "a".repeat(40);
const GATE = "Gate · typecheck + lint + tests";
const JUDGE = "relevo-judge";
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const PASSED: Judgement = {
  verdict: null,
  reason: null,
  steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))],
};

let forge: FakeForge;
let checks: FakeJudgeChecks;
let deps: JudgeDeps;
beforeEach(() => {
  forge = new FakeForge();
  forge.open(PR_URL, "alice", HEAD);
  checks = new FakeJudgeChecks();
  deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: {} as JudgeDeps["git"], forge, checks, runs: checks };
});

const pending: PendingVerdict = { id: "S-0123456789", handle: "alice", pr_url: PR_URL, head_sha: HEAD, unit: unitFixture(1), judgedAt: 0 };
const verdictOf = (j: Judgement): string => `${j.verdict ?? "judging"} ${j.reason ?? ""}`.trim();

describe("H4 · A12/A3 · main's run never finishes: a known red head ends as FAULT", () => {
  let h: Harness;
  let store: SqliteDeskStore;
  beforeEach(() => {
    h = new Harness();
    store = h.open();
  });
  afterEach(() => h.dispose());

  // Alice's fix breaks the gate (a finished `failure` on her head, minute 10). The latest commit of
  // main has no finished run of that check for the next hour (a `[skip ci]` merge, a queued runner).
  // The deadline turns the known red into FAULT runner_lost, "not your code"; twice on the lease and
  // the unit goes to a person with no REJECTED and nothing in precision.
  it.fails("a red head with main unfinished until the deadline is never a FAULT, and never needs_review", async () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    const ids: string[] = [];
    for (const [i, head] of ["1".repeat(40), "2".repeat(40)].entries()) {
      const sent = store.submit({ handle: "alice", idempotencyKey: `h4-${i}`, request: { lease_id: lease, pr_url: PR_URL, head_sha: head } });
      if ("error" in sent) throw new Error(sent.error);
      store.recordJudgement(sent.submission.id, PASSED);
      forge.open(PR_URL, "alice", head);
      checks.set(head, GATE, "failure").set("main", GATE, null);
      for (let m = 0; m < 60; m += 10) {
        h.clock.advance(10);
        store.beat("alice", lease);
        await judgeTick(store, deps, h.clock.now());
      }
      ids.push(sent.submission.id);
    }
    expect(ids.map((id) => store.submission("alice", id)?.verdict)).not.toContain("FAULT");
    expect(store.unit("U-relief-0001")?.state).not.toBe("needs_review");
  });
});

describe("the H1 fix (held)", () => {
  it.each(["cancelled", "stale", null, "action_required"])("red on head, %s on main: pending, not a FAULT", async (c) => {
    checks.set(HEAD, GATE, "failure").set("main", GATE, c);
    expect(verdictOf(await judgeLater(pending, deps))).toBe("judging");
  });

  it("two reds: one finished red on main and one unfinished is pending; then green decides ci_red, red decides base_red", async () => {
    checks.set(HEAD, GATE, "failure").set(HEAD, JUDGE, "failure");
    checks.set("main", GATE, "failure").set("main", JUDGE, null);
    expect(verdictOf(await judgeLater(pending, deps))).toBe("judging");
    checks.set("main", JUDGE, "success");
    expect(verdictOf(await judgeLater(pending, deps))).toBe("REJECTED ci_red");
    checks.set("main", JUDGE, "timed_out");
    expect(verdictOf(await judgeLater(pending, deps))).toBe("FAULT base_red");
  });

  it("skipped or neutral on main counts as a finished red: base_red", async () => {
    for (const c of ["skipped", "neutral"]) {
      checks.set(HEAD, GATE, "failure").set("main", GATE, c);
      expect(verdictOf(await judgeLater(pending, deps))).toBe("FAULT base_red");
    }
  });

  it("a forge answer that arrives after the cut is never recorded later", async () => {
    const h = new Harness();
    const store = h.open();
    try {
      store.seed(unitFixture(1));
      const lease = leaseId(next(store, "alice"));
      const sent = store.submit({ handle: "alice", idempotencyKey: "h4-late", request: { lease_id: lease, pr_url: PR_URL, head_sha: HEAD } });
      if ("error" in sent) throw new Error(sent.error);
      store.recordJudgement(sent.submission.id, PASSED);
      checks.reports.set(HEAD, reportOf(HEAD, ["failed", "failed", "failed"]));
      const real = forge.pullRequest.bind(forge);
      forge.pullRequest = (url) => new Promise((resolve) => setTimeout(() => resolve(real(url)), 80));
      await judgeTick(store, deps, h.clock.now(), 20);
      await new Promise((r) => setTimeout(r, 150));
      expect(store.submission("alice", sent.submission.id)?.verdict).toBeNull();
      forge.pullRequest = real;
      await judgeTick(store, deps, h.clock.now(), 20);
      expect(store.submission("alice", sent.submission.id)?.reason).toBe("red_still_red");
    } finally {
      h.dispose();
    }
  });
});
