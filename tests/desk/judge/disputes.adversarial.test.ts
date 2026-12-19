/**
 * qa-adversario, RELE-30 round 2: attacks on the promise of disputes as J6 lives them. Each case
 * states the promise it attacks; a case that goes red is a finding (repro-or-drop). A plain `it`
 * that is red is an open blocker; `it.fails` is an open hardening (its body asserts the promise);
 * a plain `it` that is green is a probe the desk held.
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { JudgeDeps } from "../../../src/desk/judge/judge.js";
import { runsOf, WITHHELD } from "../../../src/desk/judge/repro-reading.js";
import type { ReproReport } from "../../../src/desk/judge/repro-report.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { ALICE, disputeOn } from "../store/dispute-fixtures.js";
import { Harness, leaseId, next, unitFixture } from "../store/helpers.js";
import { ancestryGit, BASE, GREEN3, HEAD, MAIN_SIDE, RED3, REPRO, REPRO_COMMIT, REPRO_ID, reproReportOf } from "./repro-fakes.js";
import { FakeForge, FakeJudgeChecks, PR_URL } from "./scenarios.js";

const HEAD2 = "b".repeat(40);
const REPRO_COMMIT2 = "c".repeat(40);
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
  const git = ancestryGit([...MAIN_SIDE, [BASE, HEAD2]]);
  deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git, forge, checks, runs: checks };
});
afterEach(() => h.dispose());

const tick = () => judgeTick(store, deps, h.clock.now());
const verdict = (id: string): string => {
  const s = store.submission("bob", id);
  return `${s?.verdict ?? "judging"} ${s?.reason ?? ""}`.trim();
};

/** bob's submission of `head` on `lease`, J4-J5 green after one tick. */
async function sent(lease: string, head: string, key: string): Promise<string> {
  const s = store.submit({ handle: "bob", idempotencyKey: key, request: { lease_id: lease, pr_url: PR_URL, head_sha: head } });
  if ("error" in s) throw new Error(s.error);
  store.recordJudgement(s.submission.id, PASSED);
  forge.open(PR_URL, "bob", head);
  await tick();
  return s.submission.id;
}

function deliver(id: string, head: string, commit: string, path: string): void {
  const delivery = {
    schema: "relevo.desk.repros/v1" as const,
    submission_id: id,
    head_sha: head,
    repro_commit: commit,
    repros: [{ path, test_id: REPRO_ID, class: "spec" as const, claim: "the spec says otherwise" }],
  };
  expect(store.deliverRepros({ adversary: "eve", delivery, blobs: { [path]: "f".repeat(40) } })).toBe("recorded");
}

describe("A3 · a person's decision on an ended submission's dispute reaches into another submission", () => {
  it("sustaining the old head's dispute does not turn the new head's clean J6 into FAULT no_test_report", async () => {
    // bob's first head: the adversary's repro is red on the head and on the base, so it is disputed.
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "bob"));
    const s1 = await sent(lease, HEAD, "adv-1");
    deliver(s1, HEAD, REPRO_COMMIT, REPRO);
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }]));
    await tick();
    expect(store.disputes({}).disputes).toHaveLength(1);

    // bob reads the repro and pushes a fix: the first submission ends (I8), its dispute stays open.
    forge.open(PR_URL, "bob", HEAD2);
    await tick();
    expect(verdict(s1)).toBe("REJECTED lease_invalid");

    // The new head goes through J1-J5; the adversary delivers against it while the ratchet is empty.
    const s2 = await sent(lease, HEAD2, "adv-2");
    deliver(s2, HEAD2, REPRO_COMMIT2, R2);

    // A person works the dispute queue and sustains the old head's repro, as the README allows.
    expect(store.decideRepro(store.disputes({}).disputes[0]?.repro_id ?? "", { kind: "sustain", ...PERSON })).toMatchObject({
      decided: true,
    });

    // CI reports on the new head's repros: nothing breaks it. The report is there and complete.
    checks.reproReports.set(REPRO_COMMIT2, reproReportOf([{ path: R2, head: GREEN3, base: GREEN3 }], { commit: REPRO_COMMIT2 }));
    await tick();
    expect(verdict(s2)).not.toBe("FAULT no_test_report");
  });
});

describe("A9 · a dispute waits «sin plazo», but the verdict after the decision needs CI's report again", () => {
  it.fails("fix-forward: sustain after the repro report is gone (artifact retention) is still adversarial_break", async () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "bob"));
    const s1 = await sent(lease, HEAD, "adv-3");
    deliver(s1, HEAD, REPRO_COMMIT, REPRO);
    checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }]));
    await tick();
    // relevo-repro.yml keeps its report for 30 days; the person decides on day 31.
    h.clock.advance(31 * 24 * 60);
    checks.reproReports.delete(REPRO_COMMIT);
    store.decideRepro(store.disputes({}).disputes[0]?.repro_id ?? "", { kind: "sustain", ...PERSON });
    await tick();
    expect(verdict(s1)).toBe("REJECTED adversarial_break");
  });
});

describe("A8 · «uno con forma de credencial no se guarda», checked after the cut", () => {
  /** One disputed repro whose failed cases on the head print `failure`. */
  function runsWith(failure: string) {
    const report = JSON.parse(reproReportOf([{ head: RED3, base: RED3 }])) as ReproReport;
    for (const run of report.head_runs) for (const c of run.cases) c.failure = failure;
    return runsOf(report, { path: REPRO, test_id: REPRO_ID });
  }

  it("probe held: a credential inside the kept 1 KiB is withheld", () => {
    expect(runsWith(`expected ghp_${"A".repeat(36)} to be revoked`)[0]?.failure).toBe(WITHHELD);
  });

  it("fixed in RELE-30: a token the 1 KiB cut would split is withheld, not kept in part", () => {
    // 980 bytes of «é», then a desk token: the cut at 1024 bytes leaves `rlv_` + 39 characters.
    const token = `rlv_${"Ab3_".repeat(10)}xyz`;
    const failure = runsWith(`${"é".repeat(490)} ${token}`)[0]?.failure ?? "";
    expect(failure).not.toMatch(/rlv_[A-Za-z0-9_-]{8,}/);
  });
});

describe("A5 · probes the desk held: two people at once, and a clock that resets only once", () => {
  const sinceOf = (id: string): unknown => {
    const db = new DatabaseSync(h.path);
    try {
      return db.prepare("SELECT j6_since FROM submissions WHERE id = ?").get(id);
    } finally {
      db.close();
    }
  };

  it("two connections decide one dispute: one decision, the other already_decided with its D-", () => {
    const d = disputeOn(store, 1);
    const other = h.open();
    const first = store.decideRepro(d.repros[0] ?? "", { kind: "dismiss", ...ALICE });
    const second = other.decideRepro(d.repros[0] ?? "", { kind: "sustain", by: "bob", sub: "user_02PERSON" });
    expect(first).toMatchObject({ decided: true, status: "dismissed" });
    expect(second).toEqual({ error: "already_decided", decision_id: "decision_id" in first ? first.decision_id : "" });
    expect(store.decisions({}).decisions.filter((x) => x.repro_id === d.repros[0])).toHaveLength(1);
  });

  it("the J6 clock moves once, on the last dispute: a later decision attempt moves nothing", () => {
    const d = disputeOn(store, 1, "agent1", 2);
    h.clock.advance(5);
    store.decideRepro(d.repros[0] ?? "", { kind: "dismiss", ...ALICE });
    h.clock.advance(5);
    store.decideRepro(d.repros[1] ?? "", { kind: "dismiss", ...ALICE });
    const reset = sinceOf(d.submission);
    h.clock.advance(5);
    for (const r of d.repros) expect(store.decideRepro(r, { kind: "sustain", ...ALICE })).toMatchObject({ error: "already_decided" });
    expect(sinceOf(d.submission)).toEqual(reset);
  });
});
