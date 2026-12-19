/**
 * J6 on fakes (RELE-13): the `relevo.repro-report/v1` parser, and `adversarialStep` on a submission
 * whose J5 passed, with a forge, the `relevo-repro` check run and its report answered per commit.
 * Only what reproduces counts (`repro-or-drop`), and only base green + head red rejects on its own.
 */

import { readFileSync } from "node:fs";

import { beforeEach, describe, expect, it } from "vitest";

import { adversarialStep, DISPUTED, type AdversarialDecision } from "../../../src/desk/judge/adversarial-step.js";
import { accepted, HEAD_MOVED, type JudgeDeps } from "../../../src/desk/judge/judge.js";
import { MAX_REPORT_CHARS } from "../../../src/desk/judge/report.js";
import { MAX_CASE_FAILURE_CHARS, parseReproReport, REPRO_REPORT_SCHEMA } from "../../../src/desk/judge/repro-report.js";
import { SubmissionResponseSchema, unreviewedFor } from "../../../src/desk/protocol.js";
import type { PendingAdversarial } from "../../../src/desk/store/desk-store.js";
import {
  ancestryGit,
  BASE,
  MAIN_SIDE,
  GREEN3,
  HEAD,
  kept,
  RED3,
  REPRO,
  REPRO_COMMIT,
  REPRO_ID,
  reproReportOf,
  stored,
  waitingFor,
} from "./repro-fakes.js";
import { unitFixture, redOf } from "../store/helpers.js";
import { FakeForge, FakeJudgeChecks, PR_URL } from "./scenarios.js";

const FIXTURE = readFileSync("tests/desk/judge/fixtures/repro-report.v1.json", "utf8");
const FIXTURE_COMMIT = "89abcdef0123456789abcdef0123456789abcdef";

let forge: FakeForge;
let checks: FakeJudgeChecks;
let deps: JudgeDeps;
beforeEach(() => {
  forge = new FakeForge();
  forge.open(PR_URL, "alice", HEAD);
  checks = new FakeJudgeChecks();
  deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: ancestryGit(), forge, checks, runs: checks };
});

async function j6(p: PendingAdversarial): Promise<AdversarialDecision | null> {
  const decision = await adversarialStep(p, deps);
  if (decision !== null) {
    const wire = SubmissionResponseSchema.safeParse({
      ...decision.judgement,
      head_sha: HEAD,
      unreviewed: unreviewedFor(decision.judgement.verdict),
    });
    expect(wire.error?.issues ?? []).toEqual([]);
  }
  return decision;
}

const verdictOf = (d: AdversarialDecision | null): string =>
  d === null ? "waiting" : `${d.judgement.verdict ?? "judging"} ${d.judgement.reason ?? ""}`.trim();
const j6Step = (d: AdversarialDecision | null) => d?.judgement.steps.find((s) => s.step === "J6");
const statuses = (d: AdversarialDecision | null) => d?.repros.map((r) => r.status);

describe("the repro report relevo.repro-report/v1", () => {
  it("the fixture the relevo-repro workflow must produce parses, and only for its own repro_commit", () => {
    const report = parseReproReport(FIXTURE, FIXTURE_COMMIT);
    expect(report?.head_runs).toHaveLength(3);
    expect(report?.base_runs).toHaveLength(3);
    expect(parseReproReport(FIXTURE, REPRO_COMMIT)).toBeNull();
  });

  it("2 runs on either side, an unknown key, not JSON or over MAX_REPORT_CHARS: no report", () => {
    const report = JSON.parse(FIXTURE) as Record<string, unknown[]>;
    expect(parseReproReport(JSON.stringify({ ...report, head_runs: report.head_runs?.slice(0, 2) }), FIXTURE_COMMIT)).toBeNull();
    expect(parseReproReport(JSON.stringify({ ...report, base_runs: report.base_runs?.slice(0, 2) }), FIXTURE_COMMIT)).toBeNull();
    expect(parseReproReport(JSON.stringify({ ...report, extra: 1 }), FIXTURE_COMMIT)).toBeNull();
    expect(parseReproReport("{", FIXTURE_COMMIT)).toBeNull();
    expect(parseReproReport(null, FIXTURE_COMMIT)).toBeNull();
    const padded = `${FIXTURE.trimEnd()}${" ".repeat(MAX_REPORT_CHARS)}`;
    expect(parseReproReport(padded, FIXTURE_COMMIT)).toBeNull();
    expect(parseReproReport(`${FIXTURE.trimEnd()} `, FIXTURE_COMMIT)).not.toBeNull();
  });

  it("a case may carry its duration and the head of its failure (RELE-30); anything else in a case is no report", () => {
    const report = JSON.parse(FIXTURE) as { head_runs: Array<{ cases: Array<Record<string, unknown>> }> };
    const first = report.head_runs[0]?.cases[0] ?? {};
    Object.assign(first, { duration_ms: 12.5, failure: "AssertionError: expected 1 to be 2" });
    expect(parseReproReport(JSON.stringify(report), FIXTURE_COMMIT)?.head_runs[0]?.cases[0]).toMatchObject({ duration_ms: 12.5 });
    for (const bad of [{ duration_ms: -1 }, { duration_ms: 86_400_001 }, { failure: "x".repeat(MAX_CASE_FAILURE_CHARS + 1) }, { stack: "x" }]) {
      const copy = structuredClone(report);
      Object.assign(copy.head_runs[0]?.cases[0] ?? {}, bad);
      expect(parseReproReport(JSON.stringify(copy), FIXTURE_COMMIT)).toBeNull();
    }
    Object.assign(first, { failure: "x".repeat(MAX_CASE_FAILURE_CHARS) });
    expect(parseReproReport(JSON.stringify(report), FIXTURE_COMMIT)).not.toBeNull();
  });

  it("names its own schema", () => {
    expect(JSON.parse(FIXTURE).schema).toBe(REPRO_REPORT_SCHEMA);
  });
});

describe("J6: what reproduces counts", () => {
  it("red 3/3 on the head and green 3/3 on the base: REJECTED adversarial_break, the repro is kept", async () => {
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: GREEN3 }]));
    const decision = await j6(waitingFor([stored(1)]));
    expect(verdictOf(decision)).toBe("REJECTED adversarial_break");
    expect(statuses(decision)).toEqual(["kept"]);
    expect(j6Step(decision)).toEqual({ step: "J6", status: "fail", detail: `adversarial break: fetch relevo/repros/S-0123456789: ${REPRO}` });
    expect(decision?.judgement.steps.slice(0, 5).every((s) => s.status === "pass")).toBe(true);
  });

  it("red 3/3 on the head and on the base: disputed, J6 pending, no verdict", async () => {
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }]));
    const decision = await j6(waitingFor([stored(1)]));
    expect(verdictOf(decision)).toBe("judging");
    expect(statuses(decision)).toEqual(["disputed"]);
    expect(j6Step(decision)).toEqual({ step: "J6", status: "pending", detail: DISPUTED });
  });

  it("skipped on the base is not green on the base: disputed", async () => {
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: ["passed", "skipped", "passed"] }]));
    expect(statuses(await j6(waitingFor([stored(1)])))).toEqual(["disputed"]);
  });

  it("missing from a base run is not green on the base: disputed", async () => {
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: ["passed", null, "passed"] }]));
    expect(statuses(await j6(waitingFor([stored(1)])))).toEqual(["disputed"]);
  });

  it.each([
    ["red 2 of 3 on the head", { head: ["failed", "passed", "failed"], base: GREEN3 }, []],
    ["skipped in a head run", { head: ["failed", "skipped", "failed"], base: GREEN3 }, []],
    ["missing from a head run", { head: ["failed", null, "failed"], base: GREEN3 }, []],
    ["its file not loading in one head run, passed in the others", { head: GREEN3, base: GREEN3 }, [1]],
  ] as const)("%s: dropped, and J6 passes", async (_name, runs, loadError) => {
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: [...runs.head], base: [...runs.base] }], { headLoadError: [...loadError] }));
    const decision = await j6(waitingFor([stored(1)]));
    expect(statuses(decision)).toEqual(["dropped"]);
    expect(verdictOf(decision)).toBe("ACCEPTED");
  });

  it("red on the head where its file loads and not loading where it does not: disputed, never a break", async () => {
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: GREEN3 }], { headLoadError: [1] }));
    expect(statuses(await j6(waitingFor([stored(1)])))).toEqual(["disputed"]);
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: GREEN3 }], { headLoadError: [0, 1, 2] }));
    expect(statuses(await j6(waitingFor([stored(1)])))).toEqual(["disputed"]);
  });

  it("not loading on the base is not green on the base: disputed", async () => {
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: GREEN3 }], { baseLoadError: [2] }));
    expect(statuses(await j6(waitingFor([stored(1)])))).toEqual(["disputed"]);
  });

  it("another file that does not load leaves this repro's reading alone (H1)", async () => {
    const r2 = stored(2);
    const report = JSON.parse(reproReportOf([{ path: r2.path, head: RED3, base: GREEN3 }])) as { head_runs: Array<{ load_errors: string[] }> };
    for (const run of report.head_runs) run.load_errors = ["tests/desk/unrelated.test.ts"];
    checks.reproReports.set(REPRO_COMMIT, JSON.stringify(report));
    expect(verdictOf(await j6(waitingFor([r2])))).toBe("REJECTED adversarial_break");
  });

  it("the same case path in another file does not match: dropped", async () => {
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ path: "tests/desk/other.test.ts", head: RED3, base: GREEN3 }]));
    expect(statuses(await j6(waitingFor([stored(1)])))).toEqual(["dropped"]);
  });

  it("every case with the repro's path and case path must fail on the head", async () => {
    const both = [
      { head: RED3, base: GREEN3 },
      { head: ["passed", "passed", "passed"] as const, base: GREEN3 },
    ].map((r) => ({ head: [...r.head], base: [...r.base] }));
    checks.reproReports.set(REPRO_COMMIT, reproReportOf(both));
    expect(statuses(await j6(waitingFor([stored(1)])))).toEqual(["dropped"]);
  });

  it("the class the adversary declares decides nothing", async () => {
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }]));
    expect(statuses(await j6(waitingFor([stored(1, { class: "security" })])))).toEqual(["disputed"]);
  });

  it("a break and a dispute together: REJECTED, each repro with its own decision", async () => {
    const r2 = stored(2);
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }, { path: r2.path, head: RED3, base: GREEN3 }]));
    const decision = await j6(waitingFor([stored(1), r2]));
    expect(verdictOf(decision)).toBe("REJECTED adversarial_break");
    expect(statuses(decision)).toEqual(["disputed", "kept"]);
    expect(j6Step(decision)?.detail).toBe(`adversarial break: fetch relevo/repros/S-0123456789: ${r2.path}`);
  });

  it("a long list of broken paths is cut at 600 characters", async () => {
    const long = Array.from({ length: 10 }, (_, i) => stored(i + 1, { path: `tests/${String(i).repeat(100)}/${"x".repeat(80)}.test.ts` }));
    checks.reproReports.set(REPRO_COMMIT, reproReportOf(long.map((r) => ({ path: r.path, head: RED3, base: GREEN3 }))));
    const decision = await j6(waitingFor(long));
    expect(j6Step(decision)?.detail).toHaveLength(600);
  });
});

describe("J6: the ratchet", () => {
  it("a ratchet repro that fails on the head breaks it, even with the base red", async () => {
    const path = "tests/desk/ratchet.test.ts";
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ path, head: RED3, base: RED3 }]));
    const decision = await j6(waitingFor([], [kept(path)]));
    expect(verdictOf(decision)).toBe("REJECTED adversarial_break");
    expect(j6Step(decision)?.detail).toBe(`adversarial break: fetch relevo/repros/S-0123456789: ${path}`);
  });

  it("a ratchet repro whose file does not load on the head, even once: FAULT no_test_report", async () => {
    const path = "tests/desk/ratchet.test.ts";
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ path, head: GREEN3, base: GREEN3 }], { headLoadError: [2] }));
    const decision = await j6(waitingFor([], [kept(path)]));
    expect(verdictOf(decision)).toBe("FAULT no_test_report");
    expect(j6Step(decision)?.detail).toBe(`not your code: a ratchet repro did not load or did not run on the head: ${path}`);
  });

  it("a ratchet repro a head run does not carry, in any run: FAULT no_test_report; flaky but carried, it is read", async () => {
    const path = "tests/desk/ratchet.test.ts";
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ path, head: [null, null, null], base: GREEN3 }]));
    expect(verdictOf(await j6(waitingFor([], [kept(path)])))).toBe("FAULT no_test_report");
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ path, head: ["passed", "passed", null], base: GREEN3 }]));
    expect(verdictOf(await j6(waitingFor([], [kept(path)])))).toBe("FAULT no_test_report");
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ path, head: ["failed", "passed", "failed"], base: GREEN3 }]));
    expect(verdictOf(await j6(waitingFor([], [kept(path)])))).toBe("ACCEPTED");
  });

  it("a FAULT on the ratchet still records the new repros' decisions", async () => {
    const path = "tests/desk/ratchet.test.ts";
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }, { path, head: [null, null, null], base: GREEN3 }]));
    const decision = await j6(waitingFor([stored(1)], [kept(path)]));
    expect(verdictOf(decision)).toBe("FAULT no_test_report");
    expect(statuses(decision)).toEqual(["disputed"]);
  });

  it("a ratchet repro that passes on the head: ACCEPTED", async () => {
    const path = "tests/desk/ratchet.test.ts";
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ path, head: GREEN3, base: RED3 }]));
    expect(verdictOf(await j6(waitingFor([], [kept(path)])))).toBe("ACCEPTED");
  });
});

describe("J6: the delivery, CI and the report", () => {
  it("no delivery: waiting", async () => {
    expect(await j6(waitingFor(null))).toBeNull();
  });

  it("a delivery with nothing to run (repro_commit null): ACCEPTED, J1-J6 all pass", async () => {
    const p = waitingFor([]);
    const decision = await j6({ ...p, delivery: { adversary: "eve", repro_commit: null, repros: [] } });
    expect(verdictOf(decision)).toBe("ACCEPTED");
    expect(decision?.judgement.steps.map((s) => `${s.step}:${s.status}`).join(" ")).toBe("J1:pass J2:pass J3:pass J4:pass J5:pass J6:pass");
  });

  it("the repros' runs still running: waiting", async () => {
    checks.reproRuns.set(REPRO_COMMIT, "running");
    expect(await j6(waitingFor([stored(1)]))).toBeNull();
  });

  it("runs the runner lost: FAULT runner_lost on J6, not the agent's code", async () => {
    checks.reproRuns.set(REPRO_COMMIT, { lost: "a run on the runner did not end on its own" });
    const decision = await j6(waitingFor([stored(1)]));
    expect(verdictOf(decision)).toBe("FAULT runner_lost");
    expect(j6Step(decision)).toMatchObject({ status: "fail", detail: expect.stringMatching(/^not your code: /) });
  });

  it("the repros run on repro_commit and on its merge base with the default branch, each repro once", async () => {
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: GREEN3, base: GREEN3 }]));
    const ratchet = kept("tests/desk/ratchet.adversarial.test.ts");
    await j6(waitingFor([stored(1), stored(2, { path: REPRO, test_id: REPRO_ID })], [ratchet]));
    expect(checks.calls).toEqual([]);
    expect(checks.reproRequests).toEqual([{
      repo: "javiercervilla/relief",
      command: redOf(unitFixture(1)).cmd,
      repro_commit: REPRO_COMMIT,
      base_sha: BASE,
      repros: [{ path: REPRO, test_id: REPRO_ID }, { path: ratchet.path, test_id: ratchet.test_id }],
      files: [REPRO, ratchet.path],
    }]);
  });

  it("no merge base with the default branch: FAULT no_test_report, nothing runs", async () => {
    deps = { ...deps, git: ancestryGit(MAIN_SIDE, null) };
    expect(verdictOf(await j6(waitingFor([stored(1)])))).toBe("FAULT no_test_report");
    expect(checks.reproRequests).toEqual([]);
  });

  it("no report, an invalid one or one of another commit: FAULT no_test_report", async () => {
    expect(verdictOf(await j6(waitingFor([stored(1)])))).toBe("FAULT no_test_report");
    checks.reproReports.set(REPRO_COMMIT, "{");
    expect(verdictOf(await j6(waitingFor([stored(1)])))).toBe("FAULT no_test_report");
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: GREEN3 }], { commit: "1".repeat(40) }));
    expect(verdictOf(await j6(waitingFor([stored(1)])))).toBe("FAULT no_test_report");
  });

  it("a base_sha off the main side of the head: FAULT no_test_report", async () => {
    const unit = waitingFor([stored(1)]).unit;
    const report = reproReportOf([{ head: RED3, base: GREEN3 }]);
    checks.reproReports.set(REPRO_COMMIT, report);
    // Not descending from the unit's base_sha.
    deps.git = ancestryGit([[BASE, HEAD]]);
    expect(verdictOf(await j6(waitingFor([stored(1)])))).toBe("FAULT no_test_report");
    // Holding unit_commit (the head's own history, the agent's commits).
    deps.git = ancestryGit([...MAIN_SIDE, [unit.unit_commit, BASE]]);
    expect(verdictOf(await j6(waitingFor([stored(1)])))).toBe("FAULT no_test_report");
    deps.git = ancestryGit();
    expect(verdictOf(await j6(waitingFor([stored(1)])))).toBe("REJECTED adversarial_break");
  });

  it("a merge base that is not an ancestor of head_sha: FAULT no_test_report, nothing runs", async () => {
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: GREEN3 }]));
    deps.git = ancestryGit(MAIN_SIDE, "2".repeat(40));
    expect(verdictOf(await j6(waitingFor([stored(1)])))).toBe("FAULT no_test_report");
    expect(checks.reproRequests).toEqual([]);
    deps.git = { ...ancestryGit(), isAncestor: async () => null };
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: GREEN3 }], { base: BASE }));
    expect(verdictOf(await j6(waitingFor([stored(1)])))).toBe("FAULT no_test_report");
  });

  it("a repro already disputed: waiting for a person, CI not even read", async () => {
    checks.down = true;
    expect(await j6(waitingFor([stored(1, { status: "disputed" })]))).toBeNull();
  });
});

describe("J6: I8 first", () => {
  it("a push during J6: REJECTED lease_invalid on J1", async () => {
    forge.open(PR_URL, "alice", "b".repeat(40));
    const decision = await j6(waitingFor([stored(1, { status: "disputed" })]));
    expect(verdictOf(decision)).toBe("REJECTED lease_invalid");
    expect(decision?.judgement.steps[0]).toEqual({ step: "J1", status: "fail", detail: HEAD_MOVED });
  });

  it("a pull request the forge no longer knows: REJECTED lease_invalid", async () => {
    forge.prs.clear();
    expect(verdictOf(await j6(waitingFor(null)))).toBe("REJECTED lease_invalid");
  });
});

describe("accepted", () => {
  const six = (["J1", "J2", "J3", "J4", "J5", "J6"] as const).map((step) => ({ step, status: "pass" as const }));

  it("builds ACCEPTED from J1-J6 passed, and from nothing else", () => {
    expect(accepted(six).verdict).toBe("ACCEPTED");
    expect(() => accepted(six.slice(0, 5))).toThrow();
    expect(() => accepted([...six.slice(0, 5), { step: "J6", status: "pending" }])).toThrow();
    expect(() => accepted([...six.slice(1), six[0]!])).toThrow();
  });
});
