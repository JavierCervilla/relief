/**
 * Adversarial pass, RELE-12 round 1, on J4-J5 (`judgeLater`) and the poller: forged and edge
 * reports, check conclusions, and `base_red`. The promise attacked: a FAULT is "not your code", so
 * `base_red` only when the check is red on `main` too (JOIN, design doc RELE-4 §4), and J4 green only
 * on a report of that very head that has the red test passed in 3 of 3 runs.
 * `it.fails` is an open finding (its body asserts the promise); `it` is a probe the desk held.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { judgeLater, type JudgeDeps } from "../../../src/desk/judge/judge.js";
import { JUDGE_CHECK } from "../../../src/desk/judge/red-step.js";
import { JUDGE_REPORT_SCHEMA } from "../../../src/desk/judge/report.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { Judgement, PendingVerdict } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import type { Unit } from "../../../src/desk/unit.js";
import { Harness, leaseId, next, unitFixture } from "../store/helpers.js";
import { FakeForge, FakeJudgeChecks, PR_URL, RED, redCase, reportOf } from "./scenarios.js";

const HEAD = "a".repeat(40);
const GATE = "Gate · typecheck + lint + tests";

let forge: FakeForge;
let checks: FakeJudgeChecks;
let deps: JudgeDeps;
beforeEach(() => {
  forge = new FakeForge();
  forge.open(PR_URL, "alice", HEAD);
  checks = new FakeJudgeChecks();
  deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: {} as JudgeDeps["git"], forge, checks };
});

const pendingOf = (unit: Unit = unitFixture(1)): PendingVerdict => ({
  id: "S-0123456789",
  handle: "alice",
  pr_url: PR_URL,
  head_sha: HEAD,
  unit,
  judgedAt: 0,
});
const verdictOf = (j: Judgement): string => `${j.verdict ?? "judging"} ${j.reason ?? ""}`.trim();
const runsWith = (...runs: Array<{ load_error: boolean; cases: unknown[] }>): string =>
  JSON.stringify({ schema: JUDGE_REPORT_SCHEMA, head_sha: HEAD, runs });

describe("H1 · A12/A3 · base_red while main's CI has not finished", () => {
  // The agent's code is red on head_sha and the same check is green on the last finished main; the
  // latest main commit (a merge a minute ago) has its run still going: `null` on main is not red.
  it("red on head_sha, main still running (null): not FAULT base_red", async () => {
    checks.set(HEAD, GATE, "failure").set("main", GATE, null);
    const result = await judgeLater(pendingOf(), deps);
    expect(result.verdict).not.toBe("FAULT");
    expect(verdictOf(result)).not.toBe("FAULT base_red");
  });

  it("red on head_sha, main waiting for approval (action_required): not FAULT base_red", async () => {
    checks.set(HEAD, GATE, "failure").set("main", GATE, "action_required");
    expect((await judgeLater(pendingOf(), deps)).verdict).not.toBe("FAULT");
  });

  it("probe: red on head_sha and red on main is FAULT base_red; green on main is REJECTED ci_red", async () => {
    checks.set(HEAD, GATE, "failure").set("main", GATE, "failure");
    expect(verdictOf(await judgeLater(pendingOf(), deps))).toBe("FAULT base_red");
    checks.set("main", GATE, "success");
    expect(verdictOf(await judgeLater(pendingOf(), deps))).toBe("REJECTED ci_red");
  });
});

describe("H1 end to end · two broken submissions while main's CI runs send the unit to a person", () => {
  let h: Harness;
  let store: SqliteDeskStore;
  beforeEach(() => {
    h = new Harness();
    store = h.open();
  });
  afterEach(() => h.dispose());

  const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
  const PASSED: Judgement = {
    verdict: null,
    reason: null,
    steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))],
  };

  // Alice's fix breaks the gate both times; each time a merge landed on main a minute before and
  // its run is still going. Before fix round 1 the desk said "not your code" twice and the unit left
  // circulation; now J5 waits while main's run is unfinished and says ci_red once main is green.
  it("the agent's own red CI twice: REJECTED ci_red and the unit stays in circulation", async () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    const ids: string[] = [];
    for (const [i, head] of ["1".repeat(40), "2".repeat(40)].entries()) {
      const sent = store.submit({ handle: "alice", idempotencyKey: `h1-${i}`, request: { lease_id: lease, pr_url: PR_URL, head_sha: head } });
      if ("error" in sent) throw new Error(sent.error);
      store.recordJudgement(sent.submission.id, PASSED);
      forge.open(PR_URL, "alice", head);
      checks.set(head, GATE, "failure").set("main", GATE, null);
      await judgeTick(store, deps, h.clock.now());
      // Fix round 1 (H1): while main's run has not finished J5 waits; it decides once main is green.
      expect(store.submission("alice", sent.submission.id)?.verdict).toBeNull();
      checks.set("main", GATE, "success");
      await judgeTick(store, deps, h.clock.now());
      ids.push(sent.submission.id);
    }
    expect(ids.map((id) => store.submission("alice", id)?.reason)).toEqual(["ci_red", "ci_red"]);
    expect(store.status("alice").precision.rejected).toBe(2);
    expect(store.unit("U-relief-0001")?.state).not.toBe("needs_review");
  });
});

describe("J4 probes: forged and edge reports (held)", () => {
  it("4 runs (an extra run), or 3 runs with one empty: never a pass", async () => {
    const ok = { load_error: false, cases: [redCase("passed")] };
    checks.reports.set(HEAD, runsWith(ok, ok, ok, ok));
    expect(verdictOf(await judgeLater(pendingOf(), deps))).toBe("FAULT no_test_report");
    checks.reports.set(HEAD, runsWith(ok, ok, { load_error: false, cases: [] }));
    expect(verdictOf(await judgeLater(pendingOf(), deps))).toBe("REJECTED unstable_green");
  });

  it("the same case twice in a run, one passed and one skipped: the run is not green", async () => {
    const run = { load_error: false, cases: [redCase("passed"), redCase("skipped")] };
    checks.reports.set(HEAD, runsWith(run, run, run));
    expect(verdictOf(await judgeLater(pendingOf(), deps))).toBe("REJECTED red_still_red");
  });

  it("the head_sha in upper case, or the report's sha with a trailing newline: no report", async () => {
    checks.reports.set(HEAD, reportOf(HEAD).replace(HEAD, HEAD.toUpperCase()));
    expect(verdictOf(await judgeLater(pendingOf(), deps))).toBe("FAULT no_test_report");
    checks.reports.set(HEAD, reportOf(HEAD).replace(HEAD, `${HEAD}\n`));
    expect(verdictOf(await judgeLater(pendingOf(), deps))).toBe("FAULT no_test_report");
  });

  it("NFD title against an NFC test_id, a path with ./ or a different case: never green", async () => {
    const unit = unitFixture(1);
    unit.red_test = { ...unit.red_test, test_id: "café > expires".normalize("NFC") };
    const nfd = { file: RED, ancestorTitles: ["café".normalize("NFD")], title: "expires", status: "passed" };
    checks.reports.set(HEAD, runsWith(...[1, 2, 3].map(() => ({ load_error: false, cases: [nfd] }))));
    expect((await judgeLater(pendingOf(unit), deps)).steps[3]?.status).toBe("fail");
    for (const file of [`./${RED}`, RED.toUpperCase()]) {
      checks.reports.set(HEAD, runsWith(...[1, 2, 3].map(() => ({ load_error: false, cases: [redCase("passed", file)] }))));
      expect((await judgeLater(pendingOf(), deps)).steps[3]?.status).toBe("fail");
    }
  });

  it("a red test title with ' > ' inside cannot be spoofed by a split one in another file", async () => {
    const unit = unitFixture(1);
    unit.red_test = { ...unit.red_test, test_id: "a > b" };
    const split = { file: "tests/desk/other.test.ts", ancestorTitles: ["a"], title: "b", status: "passed" };
    checks.reports.set(HEAD, runsWith(...[1, 2, 3].map(() => ({ load_error: false, cases: [split] }))));
    expect(verdictOf(await judgeLater(pendingOf(unit), deps))).toBe("FAULT no_test_report");
  });

  it("a report of the right head on a relevo-judge run that is still going: pending, the report is not read", async () => {
    checks.set(HEAD, JUDGE_CHECK, null);
    checks.reports.set(HEAD, reportOf(HEAD));
    expect(verdictOf(await judgeLater(pendingOf(), deps))).toBe("judging");
  });
});

describe("J5 probes: conclusions (held)", () => {
  it.each(["SUCCESS", "Success", "success ", "", "startup_failure", "timed_out", "neutral", "skipped"])(
    "%j on head_sha is never green",
    async (c) => {
      checks.set(HEAD, GATE, c);
      const result = await judgeLater(pendingOf(), deps);
      expect(result.steps[4]?.status).toBe("fail");
    },
  );

  it("stale on head_sha: FAULT job_cancelled; one red and one stale: the red decides", async () => {
    checks.set(HEAD, GATE, "stale");
    expect(verdictOf(await judgeLater(pendingOf(), deps))).toBe("FAULT job_cancelled");
    checks.set(HEAD, "relevo-judge", "failure");
    expect(verdictOf(await judgeLater(pendingOf(), deps))).toBe("REJECTED ci_red");
  });
});
