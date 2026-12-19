/**
 * Adversarial pass on RELE-13, round 2, on fix round 1 (5e2f576, c71412e): per-file `load_errors`,
 * the ratchet's FAULT, the store writing nothing over an open dispute, and the report's base on the
 * main side. `it.fails` is an open finding: its body asserts the promise and fails against the
 * current code; `it` is a probe the desk held.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { adversarialStep } from "../../../src/desk/judge/adversarial-step.js";
import type { JudgeDeps } from "../../../src/desk/judge/judge.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "../store/helpers.js";
import {
  ancestryGit,
  BASE,
  GREEN3,
  HEAD,
  kept,
  MAIN_SIDE,
  RED3,
  REPRO,
  REPRO_COMMIT,
  REPRO_ID,
  reproReportOf,
  stored,
  waitingFor,
} from "./repro-fakes.js";
import { FakeForge, FakeJudgeChecks, PR_URL } from "./scenarios.js";

const RATCHET = "tests/desk/ratchet.test.ts";

function depsWith(reportText: string, pairs = MAIN_SIDE): JudgeDeps {
  const forge = new FakeForge();
  forge.open(PR_URL, "alice", HEAD);
  const checks = new FakeJudgeChecks();
  checks.reproReports.set(REPRO_COMMIT, reportText);
  return { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: ancestryGit(pairs), forge, checks, runs: checks };
}

const verdictOf = (d: Awaited<ReturnType<typeof adversarialStep>>): string =>
  d === null ? "waiting" : `${d.judgement.verdict ?? "judging"} ${d.judgement.reason ?? ""}`.trim();

describe("A3/A6 · a ratchet repro that one head run lost", () => {
  // Failure bundle rele13-r2-ratchet-partly-absent: the ratchet repro failed in both head runs that
  // carried it; the third run lost its case without naming its file in `load_errors`. J6 FAULTs a
  // ratchet that no run carries, or that one run could not load, but a ratchet that one run lost
  // is "read" (`side().clean("failed")` is false, `unloaded` is false, `clean("absent")` is false):
  // no break, no FAULT, and the head is ACCEPTED although every reading of its acceptance test
  // says it is still broken. With a load error in place of the lost run it is FAULT no_test_report.
  // Red as `it`: expected 'ACCEPTED' not to be 'ACCEPTED'.
  it("a ratchet repro red in every head run that carried it never turns the head ACCEPTED", async () => {
    const report = reproReportOf([{ path: RATCHET, head: ["failed", "failed", null], base: GREEN3 }]);
    const decision = await adversarialStep(waitingFor([], [kept(RATCHET)]), depsWith(report));
    expect(verdictOf(decision)).not.toBe("ACCEPTED");
  });

  it("probe: the same ratchet with a load error in place of the lost run is FAULT no_test_report (held)", async () => {
    const report = reproReportOf([{ path: RATCHET, head: ["failed", "failed", null], base: GREEN3 }], { headLoadError: [2] });
    expect(verdictOf(await adversarialStep(waitingFor([], [kept(RATCHET)]), depsWith(report)))).toBe("FAULT no_test_report");
  });
});

describe("A6 · load_errors and precedence, probes (held)", () => {
  it("a ratchet file in load_errors on the base only does not stop its break on the head", async () => {
    const report = reproReportOf([{ path: RATCHET, head: RED3, base: [null, null, null] }], { baseLoadError: [0, 1, 2] });
    expect(verdictOf(await adversarialStep(waitingFor([], [kept(RATCHET)]), depsWith(report)))).toBe("REJECTED adversarial_break");
  });

  it("load_errors naming a file outside the delivery change nothing", async () => {
    const parsed = JSON.parse(reproReportOf([{ head: RED3, base: GREEN3 }])) as { head_runs: Array<{ load_errors: string[] }>; base_runs: Array<{ load_errors: string[] }> };
    for (const run of [...parsed.head_runs, ...parsed.base_runs]) run.load_errors = ["tests/old.test.ts"];
    expect(verdictOf(await adversarialStep(waitingFor([stored(1)]), depsWith(JSON.stringify(parsed))))).toBe("REJECTED adversarial_break");
  });

  it("a break wins over a ratchet that does not load", async () => {
    const report = reproReportOf([{ path: RATCHET, head: [null, null, null], base: GREEN3 }, { head: RED3, base: GREEN3 }], { headLoadError: [0, 1, 2] });
    expect(verdictOf(await adversarialStep(waitingFor([stored(1)], [kept(RATCHET)]), depsWith(report)))).toBe("REJECTED adversarial_break");
  });

  it("a load error listed for a file whose cases are also in the run reads as not loading", async () => {
    const parsed = JSON.parse(reproReportOf([{ path: RATCHET, head: RED3, base: GREEN3 }])) as { head_runs: Array<{ load_errors: string[] }> };
    const first = parsed.head_runs[0];
    if (first !== undefined) first.load_errors = [RATCHET];
    expect(verdictOf(await adversarialStep(waitingFor([], [kept(RATCHET)]), depsWith(JSON.stringify(parsed))))).toBe("FAULT no_test_report");
  });

  it("a base on the head's own side (it holds unit_commit) is no report", async () => {
    const unit = unitFixture(1);
    const pairs = [...MAIN_SIDE, [unit.unit_commit, BASE] as const];
    const report = reproReportOf([{ head: RED3, base: GREEN3 }]);
    expect(verdictOf(await adversarialStep(waitingFor([stored(1)]), depsWith(report, pairs)))).toBe("FAULT no_test_report");
  });
});

describe("A5/A8 · a push during an open dispute", () => {
  const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
  const PASSED: Judgement = { verdict: null, reason: null, steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))] };
  let h: Harness;
  let store: SqliteDeskStore;
  beforeEach(() => {
    h = new Harness();
    store = h.open();
  });
  afterEach(() => h.dispose());

  // Failure bundle rele13-r2-push-during-dispute: J6 is disputed on head A. The agent pushes head B
  // to its pull request. JOIN.md (step 4) promises "a new head makes the submission REJECTED
  // lease_invalid", and the plan's I8 says the same for every pass of J6. `adversarialStep` still
  // computes lease_invalid, but `admissible` (adversarial-ops.ts) now refuses every write while a
  // repro is disputed: the submission keeps judging a head that is no longer the pull request's, the
  // unit stays `submitted` (no giveBack), and the poller asks the forge again on every pass, forever,
  // until a person decides. Bounded only by that person (hija H, not shipped).
  // Red as `it`: expected 'judging' to be 'REJECTED lease_invalid'.
  it("a new head during a dispute makes the submission REJECTED lease_invalid, as JOIN says", async () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    const sent = store.submit({ handle: "alice", idempotencyKey: "push-1", request: { lease_id: lease, pr_url: PR_URL, head_sha: HEAD } });
    if ("error" in sent) throw new Error(sent.error);
    const id = sent.submission.id;
    store.recordJudgement(id, PASSED);
    const forge = new FakeForge();
    forge.open(PR_URL, "alice", HEAD);
    const checks = new FakeJudgeChecks();
    const deps: JudgeDeps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: ancestryGit(), forge, checks, runs: checks };
    await judgeTick(store, deps, h.clock.now());
    const delivery = {
      schema: "relevo.desk.repros/v1" as const,
      submission_id: id,
      head_sha: HEAD,
      repro_commit: REPRO_COMMIT,
      repros: [{ path: REPRO, test_id: REPRO_ID, class: "regression" as const, claim: "it breaks" }],
    };
    expect(store.deliverRepros({ adversary: "eve", delivery, blobs: { [REPRO]: "f".repeat(40) } })).toBe("recorded");
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }]));
    await judgeTick(store, deps, h.clock.now());
    expect(store.submission("alice", id)?.steps.find((s) => s.step === "J6")?.detail).toBe("disputed: waiting for a person");
    forge.open(PR_URL, "alice", "b".repeat(40));
    h.clock.advance(5);
    await judgeTick(store, deps, h.clock.now());
    const s = store.submission("alice", id);
    expect(`${s?.verdict ?? "judging"} ${s?.reason ?? ""}`.trim()).toBe("REJECTED lease_invalid");
    expect(store.unit("U-relief-0001")?.state).toBe("leased");
  });
});
