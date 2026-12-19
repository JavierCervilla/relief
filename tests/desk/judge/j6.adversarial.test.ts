/**
 * Adversarial pass on RELE-13 (J6): the promise is that every repro is judged on its own ("por
 * repro", "cada caso aislado"), that a ratchet repro stays the unit's acceptance test for good, and
 * that a dispute has no deadline. `it.fails` is an open finding: its body asserts the promise and
 * fails against the current code; `it` is a probe the desk held.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { adversarialStep } from "../../../src/desk/judge/adversarial-step.js";
import type { JudgeDeps } from "../../../src/desk/judge/judge.js";
import { REPRO_REPORT_SCHEMA } from "../../../src/desk/judge/repro-report.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { ForgePort } from "../../../src/desk/ports.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, seen, unitFixture } from "../store/helpers.js";
import { ancestryGit, BASE, HEAD, kept, REPRO, REPRO_COMMIT, REPRO_ID, reproReportOf, RED3, stored, waitingFor } from "./repro-fakes.js";
import { FakeForge, FakeJudgeChecks, PR_URL } from "./scenarios.js";

const SECOND = "tests/desk/repro-2.test.ts";
const RATCHET = "tests/desk/ratchet.test.ts";
type Status = "passed" | "failed" | "skipped";
type Case = { path: string; status: Status };

/**
 * One run of the report. The contract had one `load_error` flag per run (as `judge-run.mjs` `oneRun`
 * reduces it); since fix round 1 a run names the files that failed to load (`load_errors`).
 */
function run(unloaded: string[], cases: Case[]) {
  const titles = REPRO_ID.split(" > ");
  return {
    load_errors: unloaded,
    cases: cases.map((c) => ({ file: c.path, ancestorTitles: titles.slice(0, -1), title: titles.at(-1) ?? "", status: c.status })),
  };
}

function report(head: ReturnType<typeof run>, base: ReturnType<typeof run>): string {
  return JSON.stringify({ schema: REPRO_REPORT_SCHEMA, repro_commit: REPRO_COMMIT, base_sha: BASE, head_runs: [head, head, head], base_runs: [base, base, base] });
}

function depsWith(reportText: string): JudgeDeps {
  const forge = new FakeForge();
  forge.open(PR_URL, "alice", HEAD);
  const checks = new FakeJudgeChecks();
  checks.reproReports.set(REPRO_COMMIT, reportText);
  return { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: ancestryGit(), forge, checks, runs: checks };
}

describe("A4/A6 · one repro that does not load drops every other repro of the delivery", () => {
  // Failure bundle rele13-j6-load-error-masks: the adversary delivers
  // two repros. REPRO is a real break: red 3/3 on the head, green 3/3 on the base. SECOND checks an
  // export the unit promised and the head never added, so its file does not load on the head. The
  // runner the hija W reuses (`judge-run.mjs` `oneRun`/`collect`) raises ONE `load_error` per run
  // when any file of the run fails to load, and `allRuns` in adversarial-step.ts drops a repro on
  // any run with `load_error`. Result: REPRO's break is dropped and the head is ACCEPTED.
  // Red as `it`: expected 'ACCEPTED' to be 'REJECTED'.
  it("a real break is still a break when another repro of the delivery does not load", async () => {
    const head = run([SECOND], [{ path: REPRO, status: "failed" }]);
    const base = run([], [{ path: REPRO, status: "passed" }, { path: SECOND, status: "passed" }]);
    const p = waitingFor([stored(1), stored(2, { path: SECOND })]);
    const decision = await adversarialStep(p, depsWith(report(head, base)));
    expect(decision?.judgement.verdict).toBe("REJECTED");
    expect(decision?.judgement.reason).toBe("adversarial_break");
  });

  // The same flag on the base side: a new repro that needs the code the head adds cannot load on
  // the base (that is the "disputed" case of the plan), and it turns every other repro's clean
  // break (green 3/3 on the base) into a dispute that waits for a person with no deadline.
  // Red as `it`: expected null to be 'adversarial_break' (J6 pending, disputed).
  it("a real break is not demoted to a dispute because another repro does not load on the base", async () => {
    const head = run([], [{ path: REPRO, status: "failed" }, { path: SECOND, status: "failed" }]);
    const base = run([SECOND], [{ path: REPRO, status: "passed" }]);
    const p = waitingFor([stored(1), stored(2, { path: SECOND })]);
    const decision = await adversarialStep(p, depsWith(report(head, base)));
    expect(decision?.judgement.reason).toBe("adversarial_break");
  });

  // The ratchet repro's file imports a module the head moved: it does not load, and it takes the
  // new repro (a real break) down with it. The ratchet never ran and the new break is dropped.
  // Red as `it`: expected 'ACCEPTED' not to be 'ACCEPTED'.
  it("a ratchet repro that does not load on the head does not turn the head ACCEPTED", async () => {
    const head = run([RATCHET], [{ path: REPRO, status: "failed" }]);
    const base = run([], [{ path: REPRO, status: "passed" }, { path: RATCHET, status: "passed" }]);
    const p = waitingFor([stored(1)], [kept(RATCHET)]);
    const decision = await adversarialStep(p, depsWith(report(head, base)));
    expect(decision?.judgement.verdict).not.toBe("ACCEPTED");
  });
});

describe("A3 · a ratchet repro the report does not carry", () => {
  // Failure bundle rele13-j6-ratchet-absent: repro_commit adds the ratchet file with
  // its blob unchanged (the delivery checks it), but no head run carries its case and none failed to
  // load. For the unit's own red test J4 calls this "the runner lost it" (FAULT no_test_report,
  // red-step.ts:39); for the unit's ratchet J6 calls it a pass, and the head is ACCEPTED without its
  // acceptance test ever running.
  // Red as `it`: expected 'ACCEPTED' not to be 'ACCEPTED'.
  it("a ratchet repro missing from every head run is not a pass", async () => {
    const head = run([], [{ path: REPRO, status: "passed" }]);
    const base = run([], [{ path: REPRO, status: "passed" }, { path: RATCHET, status: "passed" }]);
    const p = waitingFor([stored(1)], [kept(RATCHET)]);
    const decision = await adversarialStep(p, depsWith(report(head, base)));
    expect(decision?.judgement.verdict).not.toBe("ACCEPTED");
  });

  it("probe: the ratchet repro that fails 3/3 on the head breaks it (held)", async () => {
    const head = run([], [{ path: RATCHET, status: "failed" }]);
    const p = waitingFor([], [kept(RATCHET)]);
    const decision = await adversarialStep(p, depsWith(report(head, run([], []))));
    expect(decision?.judgement.reason).toBe("adversarial_break");
  });
});

describe("A5 · two passes at once: the deadline lands on an open dispute", () => {
  const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
  const PASSED: Judgement = { verdict: null, reason: null, steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))] };
  let h: Harness;
  let store: SqliteDeskStore;
  beforeEach(() => {
    h = new Harness();
    store = h.open();
  });
  afterEach(() => h.dispose());

  // Failure bundle rele13-j6-dispute-overwritten: two passes run at once (the case
  // the plan names, "dos pasadas a la vez registran una vez"), both at minute 90 of J6. Pass B reads
  // the submission (no dispute yet), and its forge call times out. Pass A reads CI and records the
  // dispute. Pass B then applies the deadline on its stale read (`disputed(p)` in tick.ts) and
  // recordAdversarialOp admits a FAULT on a submission whose repro is disputed: the dispute "with no
  // deadline" ends in FAULT runner_lost, and the person never gets to decide.
  // Red as `it`: expected 'FAULT runner_lost' to be 'judging'.
  it("an open dispute is never closed by the deadline of a pass that read it before", async () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    const sent = store.submit({ handle: "alice", idempotencyKey: "race-1", request: { lease_id: lease, pr_url: PR_URL, head_sha: HEAD } });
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
    h.clock.advance(90);
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slowForge: ForgePort = {
      pullRequest: async () => {
        await gate;
        throw new Error("forge timed out");
      },
    };
    const passB = judgeTick(store, { ...deps, forge: slowForge }, h.clock.now());
    await judgeTick(store, deps, h.clock.now());
    expect(store.submission("alice", id)?.steps.find((s) => s.step === "J6")?.detail).toBe("disputed: waiting for a person");
    release();
    await passB;
    const s = store.submission("alice", id);
    expect(`${s?.verdict ?? "judging"} ${s?.reason ?? ""}`.trim()).toBe("judging");
  });
});

describe("A1 · the store's own guard on ACCEPTED", () => {
  const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
  const PASSED: Judgement = { verdict: null, reason: null, steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))] };
  const GREEN: Judgement = { verdict: null, reason: null, steps: [...EARLY, { step: "J4", status: "pass" }, { step: "J5", status: "pass" }, { step: "J6", status: "pending" }] };
  let h: Harness;
  let store: SqliteDeskStore;
  beforeEach(() => {
    h = new Harness();
    store = h.open();
  });
  afterEach(() => h.dispose());

  function delivered(): string {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    const sent = store.submit({ handle: "alice", idempotencyKey: "guard-1", request: { lease_id: lease, pr_url: PR_URL, head_sha: HEAD } });
    if ("error" in sent) throw new Error(sent.error);
    const id = sent.submission.id;
    store.recordJudgement(id, PASSED);
    store.recordVerdict(id, GREEN);
    const delivery = { schema: "relevo.desk.repros/v1" as const, submission_id: id, head_sha: HEAD, repro_commit: null, repros: [] };
    expect(store.deliverRepros({ adversary: "eve", delivery, blobs: {} })).toBe("recorded");
    return id;
  }

  // Failure bundle rele13-accepted-guard-order: the plan holds ACCEPTED in three
  // places; `checkedJudgement` is the store's, and it only counts six `pass` (`allPass`,
  // sqlite-store.ts:77), never which steps. Six J1 passes are stored as ACCEPTED and the agent reads
  // a verdict with no J6 in it. Only `accepted()` checks the order; the store guard does not.
  // Red as `it`: expected [Function] to throw an error (stored as ACCEPTED).
  it("ACCEPTED whose steps are not J1-J6 in order is refused by the store", () => {
    const id = delivered();
    const forged: Judgement = { verdict: "ACCEPTED", reason: null, steps: Array.from({ length: 6 }, () => ({ step: "J1" as const, status: "pass" as const })) };
    expect(() => store.recordAdversarial(id, forged, [], seen(store, id))).toThrow();
    expect(store.submission("alice", id)?.verdict).toBeNull();
  });

  it("probe: ACCEPTED with J6 still pending is refused by the store (held)", () => {
    const id = delivered();
    const fiveThenPass = [...GREEN.steps.slice(0, 5), { step: "J6" as const, status: "pending" as const }];
    expect(() => store.recordAdversarial(id, { verdict: "ACCEPTED", reason: null, steps: fiveThenPass }, [], seen(store, id))).toThrow();
  });
});
