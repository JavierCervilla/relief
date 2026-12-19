/**
 * A person's decision on a dispute, followed through the judge (RELE-30): J6 keeps the runs it read,
 * and its next pass after the decision emits the verdict. `sustain` is a break, `dismiss` takes the
 * repro out and the submission is resolved as usual once no dispute is left.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { JudgeDeps } from "../../../src/desk/judge/judge.js";
import { WITHHELD } from "../../../src/desk/judge/repro-reading.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "../store/helpers.js";
import { ancestryGit, GREEN3, HEAD, RED3, REPRO, REPRO_COMMIT, REPRO_ID, reproReportOf, type ReproRuns } from "./repro-fakes.js";
import { FakeForge, FakeJudgeChecks, PR_URL } from "./scenarios.js";

const R2 = "tests/desk/repro-2.test.ts";
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const PASSED: Judgement = {
  verdict: null,
  reason: null,
  steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))],
};
const PERSON = { by: "alice", sub: "user_01PERSON" };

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
  deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: ancestryGit(), forge, checks, runs: checks };
});
afterEach(() => h.dispose());

const tick = () => judgeTick(store, deps, h.clock.now());

/** bob takes unit 1 and sends a submission; the first tick greens J4-J5; the adversary delivers `paths`. */
async function delivered(paths: string[] = [REPRO]): Promise<string> {
  store.seed(unitFixture(1));
  const lease = leaseId(next(store, "bob"));
  const sent = store.submit({ handle: "bob", idempotencyKey: "dt-1", request: { lease_id: lease, pr_url: PR_URL, head_sha: HEAD } });
  if ("error" in sent) throw new Error(sent.error);
  store.recordJudgement(sent.submission.id, PASSED);
  forge.open(PR_URL, "bob", HEAD);
  await tick();
  const delivery = {
    schema: "relevo.desk.repros/v1" as const,
    submission_id: sent.submission.id,
    head_sha: HEAD,
    repro_commit: REPRO_COMMIT,
    repros: paths.map((path) => ({ path, test_id: REPRO_ID, class: "spec" as const, claim: "the spec says otherwise" })),
  };
  const blobs = Object.fromEntries(paths.map((p) => [p, "f".repeat(40)]));
  expect(store.deliverRepros({ adversary: "eve", delivery, blobs })).toBe("recorded");
  return sent.submission.id;
}

const verdict = (id: string): string => {
  const s = store.submission("bob", id);
  return `${s?.verdict ?? "judging"} ${s?.reason ?? ""}`.trim();
};
const disputes = () => store.disputes({}).disputes;
const decide = (n: number, kind: "sustain" | "dismiss") => store.decideRepro(disputes()[n]?.repro_id ?? "", { kind, ...PERSON });

/** A report where every case of the first repro also carries a duration and a failure output. */
function detailed(repros: ReproRuns[], failure: string, headLoadError: number[] = []): string {
  const report = JSON.parse(reproReportOf(repros, { headLoadError })) as Record<string, Array<{ cases: Array<Record<string, unknown>> }>>;
  for (const run of [...(report.head_runs ?? []), ...(report.base_runs ?? [])]) {
    for (const c of run.cases) {
      if (c.file !== REPRO) continue;
      c.duration_ms = 12.4;
      if (c.status === "failed") c.failure = failure;
    }
  }
  return JSON.stringify(report);
}

describe("J6 keeps the runs of a dispute", () => {
  it("result, duration and the head of the failure, per run, head then base", async () => {
    const id = await delivered();
    checks.reproReports.set(REPRO_COMMIT, detailed([{ head: RED3, base: ["failed", "passed", null] }], "AssertionError: expected 1 to be 2"));
    await tick();
    expect(verdict(id)).toBe("judging");
    const [dispute] = disputes();
    expect(dispute?.claim).toBe("the spec says otherwise");
    expect(dispute?.runs.map((r) => [r.side, r.result, r.duration_ms, r.failure])).toEqual([
      ["head", "failed", 12, "AssertionError: expected 1 to be 2"],
      ["head", "failed", 12, "AssertionError: expected 1 to be 2"],
      ["head", "failed", 12, "AssertionError: expected 1 to be 2"],
      ["base", "failed", 12, "AssertionError: expected 1 to be 2"],
      ["base", "passed", 12, null],
      ["base", "not_run", null, null],
    ]);
  });

  it("a file that did not load is load_error; a report with no detail keeps nulls", async () => {
    await delivered();
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: GREEN3 }], { headLoadError: [1] }));
    await tick();
    expect(disputes()[0]?.runs.map((r) => [r.result, r.duration_ms, r.failure])).toEqual([
      ["failed", null, null],
      ["load_error", null, null],
      ["failed", null, null],
      ["passed", null, null],
      ["passed", null, null],
      ["passed", null, null],
    ]);
  });

  it("the failure is cut to 1 KiB, hidden codepoints replaced, and one that looks like a credential withheld", async () => {
    await delivered();
    const hidden = `boom\u202e${"\u00e9".repeat(600)}`;
    checks.reproReports.set(REPRO_COMMIT, detailed([{ head: RED3, base: RED3 }], hidden));
    await tick();
    const failure = disputes()[0]?.runs[0]?.failure ?? "";
    expect(failure.startsWith("boom\ufffd")).toBe(true);
    expect(Buffer.byteLength(failure, "utf8")).toBeLessThanOrEqual(1024);
    expect(Buffer.byteLength(failure, "utf8")).toBeGreaterThan(1000);
    checks.reproReports.set(REPRO_COMMIT, detailed([{ head: RED3, base: RED3 }], `token ghp_${"a".repeat(30)}`));
    const other = await deliveredAgain();
    await tick();
    expect(disputes().find((d) => d.submission_id === other)?.runs[0]?.failure).toBe(WITHHELD);
  });
});

/** A second unit with its own submission and delivery on the same report. */
async function deliveredAgain(): Promise<string> {
  store.seed(unitFixture(2));
  const lease = leaseId(next(store, "carol"));
  const pr = "https://github.com/javiercervilla/relief/pull/9";
  const sent = store.submit({ handle: "carol", idempotencyKey: "dt-2", request: { lease_id: lease, pr_url: pr, head_sha: HEAD } });
  if ("error" in sent) throw new Error(sent.error);
  store.recordJudgement(sent.submission.id, PASSED);
  forge.open(pr, "carol", HEAD);
  await tick();
  const delivery = {
    schema: "relevo.desk.repros/v1" as const,
    submission_id: sent.submission.id,
    head_sha: HEAD,
    repro_commit: REPRO_COMMIT,
    repros: [{ path: REPRO, test_id: REPRO_ID, class: "crash" as const, claim: "crashes" }],
  };
  expect(store.deliverRepros({ adversary: "eve", delivery, blobs: { [REPRO]: "f".repeat(40) } })).toBe("recorded");
  return sent.submission.id;
}

describe("after a person decides, J6's next pass emits the verdict", () => {
  it("sustain: REJECTED adversarial_break, the unit back to the lease, the repro in the ratchet", async () => {
    const id = await delivered();
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }]));
    await tick();
    expect(decide(0, "sustain")).toMatchObject({ decided: true, status: "kept" });
    expect(verdict(id)).toBe("judging");
    await tick();
    expect(verdict(id)).toBe("REJECTED adversarial_break");
    const j6 = store.submission("bob", id)?.steps.find((s) => s.step === "J6");
    expect(j6).toEqual({ step: "J6", status: "fail", detail: `adversarial break: fetch relevo/repros/${id}: ${REPRO}` });
    expect(store.unit("U-relief-0001")?.state).toBe("leased");
  });

  it("sustain of a repro red on the head without loading cleanly: still a break, never FAULT", async () => {
    const id = await delivered();
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: GREEN3 }], { headLoadError: [2] }));
    await tick();
    decide(0, "sustain");
    await tick();
    expect(verdict(id)).toBe("REJECTED adversarial_break");
  });

  it("dismiss: J6 no longer counts it, and with nothing else breaking the submission is ACCEPTED", async () => {
    const id = await delivered();
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }]));
    await tick();
    expect(decide(0, "dismiss")).toMatchObject({ decided: true, status: "dismissed" });
    await tick();
    expect(verdict(id)).toBe("ACCEPTED");
    expect(store.unit("U-relief-0001")?.state).toBe("accepted");
  });

  it("dismiss with another dispute of the submission open: it keeps waiting; the last one decides", async () => {
    const id = await delivered([REPRO, R2]);
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }, { path: R2, head: RED3, base: RED3 }]));
    await tick();
    expect(disputes()).toHaveLength(2);
    decide(0, "dismiss");
    await tick();
    expect(verdict(id)).toBe("judging");
    decide(0, "dismiss");
    await tick();
    expect(verdict(id)).toBe("ACCEPTED");
  });

  it("a dismissed repro and a dropped one of the same delivery do not come back as disputes", async () => {
    const id = await delivered([REPRO, R2]);
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }, { path: R2, head: GREEN3, base: GREEN3 }]));
    await tick();
    expect(disputes()).toHaveLength(1);
    decide(0, "dismiss");
    await tick();
    expect(verdict(id)).toBe("ACCEPTED");
    expect(disputes()).toEqual([]);
  });

  it("a decision hours after J4-J5 went green: a pass whose ports fail is not FAULT, the next one decides", async () => {
    const id = await delivered();
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }]));
    await tick();
    h.clock.advance(300);
    decide(0, "dismiss");
    checks.down = true;
    await tick();
    expect(verdict(id)).toBe("judging");
    checks.down = false;
    await tick();
    expect(verdict(id)).toBe("ACCEPTED");
  });
});

describe("a decision that lands while a J6 pass is in flight (verificador, round 1)", () => {
  /** The pass reads the submission with its dispute open; the person decides before it records. */
  async function racingPass(kind: "sustain" | "dismiss"): Promise<string> {
    const id = await delivered();
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }]));
    await tick();
    h.clock.advance(300);
    const real = forge.pullRequest.bind(forge);
    let decided = false;
    forge.pullRequest = async (url: string) => {
      if (!decided) {
        decided = true;
        expect(decide(0, kind)).toMatchObject({ decided: true });
      }
      return real(url);
    };
    await tick();
    expect(decided).toBe(true);
    return id;
  }

  it.each([
    ["sustain", "REJECTED adversarial_break"],
    ["dismiss", "ACCEPTED"],
  ] as const)("%s past J6's deadline: the stale pass writes nothing, the next one emits %s", async (kind, wanted) => {
    const id = await racingPass(kind);
    expect(verdict(id)).toBe("judging");
    await tick();
    expect(verdict(id)).toBe(wanted);
  });
});
