/**
 * qa-adversario, RELE-30 round 3: attacks on the round-2 fixes only (`3e48aec..7a0fd8a`): the
 * ratchet a delivery was checked against (store v8, `repro_deliveries.ratchet`) and the failure
 * excerpt checked whole before its cut. A plain `it` that is green is a probe the desk held;
 * `it.fails` is an open hardening (its body asserts the promise, and goes red once it is kept).
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { JudgeDeps } from "../../../src/desk/judge/judge.js";
import { runsOf } from "../../../src/desk/judge/repro-reading.js";
import { MAX_CASE_FAILURE_CHARS, type ReproReport } from "../../../src/desk/judge/repro-report.js";
import { judgeTick } from "../../../src/desk/judge/tick.js";
import type { Judgement, KeptRepro } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "../store/helpers.js";
import { ancestryGit, BASE, GREEN3, HEAD, MAIN_SIDE, RED3, REPRO, REPRO_COMMIT, REPRO_ID, reproReportOf } from "./repro-fakes.js";
import { FakeForge, FakeJudgeChecks, PR_URL } from "./scenarios.js";

const HEAD2 = "b".repeat(40);
const HEAD3 = "9".repeat(40);
const REPRO_COMMIT2 = "c".repeat(40);
const REPRO_COMMIT3 = "8".repeat(40);
const R2 = "tests/desk/repro-2.test.ts";
const R3 = "tests/desk/repro-3.test.ts";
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
  const git = ancestryGit([...MAIN_SIDE, [BASE, HEAD2], [BASE, HEAD3]]);
  deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git, forge, checks, runs: checks };
});
afterEach(() => h.dispose());

const tick = () => judgeTick(store, deps, h.clock.now());
const verdict = (id: string): string => {
  const s = store.submission("bob", id);
  return `${s?.verdict ?? "judging"} ${s?.reason ?? ""}`.trim();
};

async function sent(lease: string, head: string, key: string): Promise<string> {
  const s = store.submit({ handle: "bob", idempotencyKey: key, request: { lease_id: lease, pr_url: PR_URL, head_sha: head } });
  if ("error" in s) throw new Error(s.error);
  store.recordJudgement(s.submission.id, PASSED);
  forge.open(PR_URL, "bob", head);
  await tick();
  return s.submission.id;
}

/** The adversary's delivery, with the ratchet the handler read for it (as `adversary-handlers.ts` passes). */
function deliver(id: string, head: string, commit: string, path: string, kept: KeptRepro[] = []): void {
  const delivery = {
    schema: "relevo.desk.repros/v1" as const,
    submission_id: id,
    head_sha: head,
    repro_commit: commit,
    repros: [{ path, test_id: REPRO_ID, class: "spec" as const, claim: "the spec says otherwise" }],
  };
  expect(store.deliverRepros({ adversary: "eve", delivery, blobs: { [path]: "f".repeat(40) }, kept })).toBe("recorded");
}

/** Round 2's A3 path: s1's repro disputed, bob pushes HEAD2 (s1 lease_invalid), s2 delivered, s1's repro sustained. */
async function sustainedAfterDelivery(): Promise<{ lease: string; s2: string }> {
  store.seed(unitFixture(1));
  const lease = leaseId(next(store, "bob"));
  const s1 = await sent(lease, HEAD, "r3-1");
  deliver(s1, HEAD, REPRO_COMMIT, REPRO);
  checks.reproReports.set(REPRO_COMMIT, reproReportOf([{ head: RED3, base: RED3 }]));
  await tick();
  forge.open(PR_URL, "bob", HEAD2);
  await tick();
  expect(verdict(s1)).toBe("REJECTED lease_invalid");
  const s2 = await sent(lease, HEAD2, "r3-2");
  deliver(s2, HEAD2, REPRO_COMMIT2, R2);
  return { lease, s2 };
}

describe("A3 · a repro sustained after a delivery binds the deliveries after it (probes)", () => {
  it("the next head's delivery must carry the sustained repro, and J6 breaks on it", async () => {
    const { lease, s2 } = await sustainedAfterDelivery();
    expect(store.decideRepro(store.disputes({}).disputes[0]?.repro_id ?? "", { kind: "sustain", ...PERSON })).toMatchObject({
      decided: true,
    });
    // bob pushes again before s2's CI ends: s2 ends, s3 goes through J1-J5.
    forge.open(PR_URL, "bob", HEAD3);
    await tick();
    expect(verdict(s2)).toBe("REJECTED lease_invalid");
    const s3 = await sent(lease, HEAD3, "r3-3");
    const queued = store.adversarialPending("eve").pending.find((p) => p.submission_id === s3);
    expect(queued?.kept.map((k) => k.path)).toEqual([REPRO]);
    const ratchet = store.adversarialTarget(s3)?.kept ?? [];
    expect(() => deliver(s3, HEAD3, REPRO_COMMIT3, R3)).toThrow();
    deliver(s3, HEAD3, REPRO_COMMIT3, R3, ratchet);
    // The sustained repro is still red on bob's third head; the new one is green.
    checks.reproReports.set(
      REPRO_COMMIT3,
      reproReportOf(
        [
          { path: R3, head: GREEN3, base: GREEN3 },
          { path: REPRO, head: RED3, base: RED3 },
        ],
        { commit: REPRO_COMMIT3 },
      ),
    );
    await tick();
    expect(verdict(s3)).toBe("REJECTED adversarial_break");
  });

  it("a report on the next head that lacks the sustained repro is FAULT no_test_report, not ACCEPTED", async () => {
    const { lease } = await sustainedAfterDelivery();
    store.decideRepro(store.disputes({}).disputes[0]?.repro_id ?? "", { kind: "sustain", ...PERSON });
    forge.open(PR_URL, "bob", HEAD3);
    await tick();
    const s3 = await sent(lease, HEAD3, "r3-4");
    deliver(s3, HEAD3, REPRO_COMMIT3, R3, store.adversarialTarget(s3)?.kept ?? []);
    checks.reproReports.set(REPRO_COMMIT3, reproReportOf([{ path: R3, head: GREEN3, base: GREEN3 }], { commit: REPRO_COMMIT3 }));
    await tick();
    expect(verdict(s3)).toBe("FAULT no_test_report");
  });
});

describe("A10 · a delivery recorded before store v8 has no snapshot", () => {
  it.fails("fix-forward: a sustain after the upgrade turns a pre-v8 delivery's clean J6 into FAULT no_test_report", async () => {
    const { s2 } = await sustainedAfterDelivery();
    // The same file as a version-7 desk left it: s2 delivered, its repro_commit checked against an
    // empty ratchet, and s1's dispute open. The desk is upgraded to v8.
    const raw = new DatabaseSync(h.path);
    raw.exec(`DROP INDEX decisions_by_repro; ALTER TABLE repros DROP COLUMN runs;
      ALTER TABLE repro_deliveries DROP COLUMN ratchet; PRAGMA user_version = 7`);
    raw.close();
    store = h.open();
    // A person works the dispute queue after the upgrade, as the README allows.
    expect(store.decideRepro(store.disputes({}).disputes[0]?.repro_id ?? "", { kind: "sustain", ...PERSON })).toMatchObject({
      decided: true,
    });
    checks.reproReports.set(REPRO_COMMIT2, reproReportOf([{ path: R2, head: GREEN3, base: GREEN3 }], { commit: REPRO_COMMIT2 }));
    await tick();
    expect(verdict(s2)).not.toBe("FAULT no_test_report");
  });
});

describe("A8 · a cut never leaves the head of a split credential", () => {
  function failureOf(failure: string): string {
    const report = JSON.parse(reproReportOf([{ head: RED3, base: RED3 }])) as ReproReport;
    for (const run of report.head_runs) for (const c of run.cases) c.failure = failure;
    return runsOf(report, { path: REPRO, test_id: REPRO_ID })[0]?.failure ?? "";
  }

  /** What `judge-run.mjs` sends: the failure messages joined and cut at MAX_FAILURE_CHARS. */
  const runnerCut = (text: string): string => text.slice(0, MAX_CASE_FAILURE_CHARS);

  it("probe held: a database URL whose password is only word characters loses it at the cut", () => {
    const line = "Error: connect ECONNREFUSED postgres://app:Hunter2Passw0rd@db.internal:5432/app";
    const pad = "y".repeat(MAX_CASE_FAILURE_CHARS - line.indexOf("Passw0rd"));
    const shown = failureOf(runnerCut(`${pad}${line}`));
    expect(shown).not.toContain("Hunter2");
  });

  it.fails("fix-forward: a URL password with a punctuation mark keeps its head when the runner's cut splits it", () => {
    // A connection error near the end of 1000 characters: the cut falls inside the password, so the
    // whole output has no `://user:pass@` shape, and only the run after the `!` is dropped.
    const line = "Error: connect ECONNREFUSED postgres://app:S3cr3t!Passw0rd@db.internal:5432/app";
    const pad = "y".repeat(MAX_CASE_FAILURE_CHARS - line.indexOf("Passw0rd") - 2);
    const shown = failureOf(runnerCut(`${pad}${line}`));
    expect(shown).not.toContain("S3cr3t");
  });
});
