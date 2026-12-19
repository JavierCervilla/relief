/**
 * Adversarial pass, round 1, on the chore lane (RELE-82, PR #62). The promise attacked: only a
 * chore reaches ACCEPTED without J4 and J6, `not_applicable` is a chore's alone and always on J4
 * and J6 together, and a chore still goes through J1-J3 and J5; a chore without criteria never
 * reaches `proposed`. `it.fails` is an open finding (its body asserts the promise, and goes red the
 * day the desk keeps it, so the fix-forward is noticed); `it` is a probe the desk held, or a finding
 * fixed in the same PR (`fixed:`), which stays as a gate.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { intake } from "../../../../src/desk/intake.js";
import { judgeLater, type JudgeDeps } from "../../../../src/desk/judge/judge.js";
import { ProposalRequestSchema } from "../../../../src/desk/protocol.js";
import type { Judgement, PendingVerdict } from "../../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../../src/desk/store/sqlite-store.js";
import { choreOf, CRITERIA } from "../../../desk/chore-fixtures.js";
import { proposal, world } from "../../../desk/intake-fakes.js";
import { FakeForge, FakeJudgeChecks, PR_URL } from "../../../desk/judge/scenarios.js";
import { Harness, leaseId, next, unitFixture } from "../../../desk/store/helpers.js";

type Name = "J1" | "J2" | "J3" | "J4" | "J5" | "J6";
type Status = "pass" | "pending" | "not_applicable";
const step = (name: Name, status: Status) => ({ step: name, status });
const EARLY = [step("J1", "pass"), step("J2", "pass"), step("J3", "pass")];
const CHORE_JUDGING: Judgement = {
  verdict: null,
  reason: null,
  steps: [...EARLY, step("J4", "not_applicable"), step("J5", "pending"), step("J6", "not_applicable")],
};
const PR = "https://github.com/javiercervilla/relief/pull/7";
const HEAD = "1".repeat(40);

function choreProposal(criteria: string[]): Record<string, unknown> {
  const p = proposal();
  return { ...p, kind: "chore", red_test: null, spec: { ...(p.spec as object), criteria } };
}

describe("store: a chore's ACCEPTED without J1-J3 and J5 (A2 forged state)", () => {
  let h: Harness;
  let store: SqliteDeskStore;
  beforeEach(() => {
    h = new Harness();
    store = h.open();
  });
  afterEach(() => h.dispose());

  function submitted(handle: string, key: string): string {
    const lease = leaseId(next(store, handle));
    const result = store.submit({ handle, idempotencyKey: key, request: { lease_id: lease, pr_url: PR, head_sha: HEAD } });
    if ("error" in result) throw new Error(result.error);
    return result.submission.id;
  }

  it("fixed: recordVerdict refuses a chore's ACCEPTED whose steps never name J1-J3 or J5", () => {
    store.seed(choreOf(unitFixture(1)));
    const id = submitted("alice", "chore-a");
    store.recordJudgement(id, CHORE_JUDGING);
    const forged: Judgement = { verdict: "ACCEPTED", reason: null, steps: [step("J4", "not_applicable"), step("J6", "not_applicable")] };
    let threw = false;
    try {
      store.recordVerdict(id, forged);
    } catch {
      threw = true;
    }
    // The promise: an ACCEPTED chore went through J1-J3 and J5, all `pass`, in order.
    expect(threw).toBe(true);
    expect(store.submission("alice", id)?.verdict).toBeNull();
  });

  it("fixed: recordJudgement refuses not_applicable on a fix's submission", () => {
    store.seed(unitFixture(1));
    const id = submitted("alice", "fix-a");
    // The README: «un estado que solo puede llevar una chore».
    expect(() => store.recordJudgement(id, CHORE_JUDGING)).toThrow();
  });

  it("probe held: the poller cannot write a fix's ACCEPTED even with full chore steps", () => {
    store.seed(unitFixture(1));
    const id = submitted("alice", "fix-b");
    const pending = [step("J4", "pending"), step("J5", "pending"), step("J6", "pending")];
    store.recordJudgement(id, { verdict: null, reason: null, steps: [...EARLY, ...pending] });
    const accepted: Judgement = { verdict: "ACCEPTED", reason: null, steps: CHORE_JUDGING.steps.map((s) => (s.step === "J5" ? { ...s, status: "pass" } : s)) };
    expect(() => store.recordVerdict(id, accepted)).toThrow();
    expect(store.submission("alice", id)?.verdict).toBeNull();
  });
});

describe("intake: a chore whose criteria say nothing (A1 boundary input)", () => {
  it("fixed: a chore whose criteria are blank lines is refused like one without criteria", async () => {
    const w = world();
    const result = await intake(choreProposal([" ", "  "]), w);
    w.store.close();
    expect(result.accepted ? "accepted" : result.reason).toBe("schema");
  });

  it("probe held: kind spelled otherwise, or criteria null, is a schema problem", () => {
    expect(ProposalRequestSchema.safeParse({ ...choreProposal(CRITERIA), kind: "Chore" }).success).toBe(false);
    const p = choreProposal(CRITERIA) as { spec: object };
    expect(ProposalRequestSchema.safeParse({ ...p, spec: { ...p.spec, criteria: null } }).success).toBe(false);
    expect(ProposalRequestSchema.safeParse({ ...proposal(), spec: { ...(proposal().spec as object), criteria: CRITERIA } }).success).toBe(false);
  });
});

describe("intake: what a stored chore claims about J6 (A11 contract truth)", () => {
  it("fixed: a chore's acceptance does not declare the adversarial pass it never gets", async () => {
    const w = world();
    const result = await intake(choreProposal(CRITERIA), w);
    w.store.close();
    if (!result.accepted) throw new Error(`rejected: ${result.reason}`);
    // J6 is not_applicable on a chore, yet its unit reads «adversarial required, 30 minutes».
    expect(result.unit.acceptance.adversarial.required).not.toBe(true);
  });
});

describe("judge: a chore cannot reach ACCEPTED around J5 (A5 dependency states)", () => {
  let checks: FakeJudgeChecks;
  let forge: FakeForge;
  let deps: JudgeDeps;
  const pending = (head = "a".repeat(40)): PendingVerdict => ({
    id: "S-0123456789",
    handle: "alice",
    pr_url: PR_URL,
    head_sha: head,
    unit: choreOf(unitFixture(1)),
    judgedAt: 0,
  });
  beforeEach(() => {
    forge = new FakeForge();
    forge.open(PR_URL, "alice", "a".repeat(40));
    checks = new FakeJudgeChecks();
    deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: {} as JudgeDeps["git"], forge, checks, runs: checks };
  });
  const name = (): string => pending().unit.acceptance.checks[0] ?? "";

  it("probe held: CI that never reported keeps it judging", async () => {
    checks.set("a".repeat(40), name(), null);
    expect((await judgeLater(pending(), deps)).verdict).toBeNull();
  });

  it("probe held: a skipped or neutral check is not green", async () => {
    for (const conclusion of ["skipped", "neutral"]) {
      checks.set("a".repeat(40), name(), conclusion).set("main", name(), "success");
      expect((await judgeLater(pending(), deps)).verdict).not.toBe("ACCEPTED");
    }
  });

  it("probe held: a head that moved is not ACCEPTED", async () => {
    forge.open(PR_URL, "alice", "b".repeat(40));
    expect((await judgeLater(pending(), deps)).verdict).not.toBe("ACCEPTED");
  });

  it("probe held: the PR gone from the forge is not ACCEPTED", async () => {
    forge.prs.clear();
    expect((await judgeLater(pending(), deps)).verdict).not.toBe("ACCEPTED");
  });
});
