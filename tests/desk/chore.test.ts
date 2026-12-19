/**
 * The lane for work with no red test (RELE-82): a `chore` unit carries no `red_test` and must carry
 * `spec.criteria`, lines a person checks by reading the diff. The judge runs J1-J3 and J5 on it as on
 * any unit; J4 and J6 are `not_applicable`, which only a chore may carry, and its ACCEPTED names
 * `behavior` and `criteria` as unreviewed on top of what no unit's judge reviews.
 */

import { readFileSync } from "node:fs";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { approvalHash } from "../../src/desk/approval-hash.js";
import { loadDeskConfig } from "../../src/desk/config.js";
import { ExecGitPort } from "../../src/desk/git-port.js";
import { intake } from "../../src/desk/intake.js";
import { accepted, judge, judgeLater, runnerLost, type JudgeDeps } from "../../src/desk/judge/judge.js";
import { ProposalRequestSchema, SubmissionResponseSchema, unreviewedFor } from "../../src/desk/protocol.js";
import { leaseBranch, type Judgement, type PendingVerdict } from "../../src/desk/store/desk-store.js";
import { UnitSchema } from "../../src/desk/unit.js";
import { choreOf, CRITERIA } from "./chore-fixtures.js";
import { proposal, world, type World } from "./intake-fakes.js";
import { buildRepo, FakeForge, FakeJudgeChecks, judgePorts, PR_URL, unitOf, type Built } from "./judge/scenarios.js";
import { unitFixture } from "./store/helpers.js";


/** The contract's proposal turned into a chore. */
function choreProposal(): Record<string, unknown> {
  const p = proposal();
  return { ...p, kind: "chore", red_test: null, spec: { ...(p.spec as object), criteria: [...CRITERIA] } };
}

/** The spec without its criteria. */
function withoutCriteria(spec: object): Record<string, unknown> {
  return Object.fromEntries(Object.entries(spec).filter(([key]) => key !== "criteria"));
}

const statuses = (j: Judgement): string => j.steps.map((s) => `${s.step}:${s.status}`).join(" ");
const verdictOf = (j: Judgement): string => `${j.verdict ?? "judging"} ${j.reason ?? ""}`.trim();
const issuesOf = (r: { error?: { issues: unknown[] } }): unknown[] => r.error?.issues ?? [];

function wireOf(j: Judgement, head: string): unknown {
  return { ...j, head_sha: head, unreviewed: unreviewedFor(j.verdict, j.steps) };
}

describe("the chore unit's schema", () => {
  it("a chore with no red test and its criteria is a unit", () => {
    expect(issuesOf(UnitSchema.safeParse(choreOf(unitFixture(1))))).toEqual([]);
  });

  it("a chore without criteria, or with none, is not", () => {
    const chore = choreOf(unitFixture(1));
    const spec = withoutCriteria(chore.spec);
    expect(UnitSchema.safeParse({ ...chore, spec }).success).toBe(false);
    expect(UnitSchema.safeParse({ ...chore, spec: { ...spec, criteria: [] } }).success).toBe(false);
  });

  it("a chore with a red test is not", () => {
    expect(UnitSchema.safeParse({ ...choreOf(unitFixture(1)), red_test: unitFixture(1).red_test }).success).toBe(false);
  });

  it("a fix or a feature without a red test is not, and neither carries criteria", () => {
    for (const kind of ["fix", "feature"] as const) {
      const unit = { ...unitFixture(1), kind };
      expect(UnitSchema.safeParse({ ...unit, red_test: null }).success).toBe(false);
      expect(UnitSchema.safeParse({ ...unit, spec: { ...unit.spec, criteria: CRITERIA } }).success).toBe(false);
    }
  });

  it("only a chore goes without the adversarial pass, and a chore always does", () => {
    const fix = unitFixture(1);
    const chore = choreOf(fix);
    expect(UnitSchema.safeParse({ ...fix, acceptance: chore.acceptance }).success).toBe(false);
    expect(UnitSchema.safeParse({ ...chore, acceptance: fix.acceptance }).success).toBe(false);
  });

  it("the proposal follows the same rule", () => {
    expect(issuesOf(ProposalRequestSchema.safeParse(choreProposal()))).toEqual([]);
    const spec = withoutCriteria((choreProposal() as { spec: object }).spec);
    expect(ProposalRequestSchema.safeParse({ ...choreProposal(), spec }).success).toBe(false);
    expect(ProposalRequestSchema.safeParse({ ...proposal(), red_test: null }).success).toBe(false);
  });

  it("the criteria are approved content: changing one changes the hash", () => {
    const chore = choreOf(unitFixture(1));
    const changed = { ...chore, spec: { ...chore.spec, criteria: ["README names the lane"] } };
    expect(approvalHash(changed)).not.toBe(approvalHash(chore));
  });
});

describe("intake of a chore", () => {
  let w: World;
  beforeEach(() => {
    w = world();
  });

  it("stores a proposed chore without running anything", async () => {
    const result = await intake(choreProposal(), w);
    if (!result.accepted) throw new Error(`rejected: ${result.reason} ${result.detail}`);
    expect(result.unit).toMatchObject({ kind: "chore", red_test: null, state: "proposed" });
    expect(result.unit.spec.criteria).toEqual(CRITERIA);
    expect(w.runner.requests).toEqual([]);
    w.store.close();
  });

  it("refuses a chore without criteria as a schema problem", async () => {
    const spec = withoutCriteria((choreProposal() as { spec: object }).spec);
    const result = await intake({ ...choreProposal(), spec }, w);
    expect(result.accepted ? "accepted" : result.reason).toBe("schema");
    w.store.close();
  });
});

describe("J1-J3 on a chore", () => {
  let built: Built;
  let forge: FakeForge;
  let deps: JudgeDeps;
  beforeAll(() => {
    built = buildRepo();
  });
  afterAll(() => built.repo.dispose());
  beforeEach(() => {
    forge = new FakeForge();
    deps = { config: loadDeskConfig("desk.config.json"), git: new ExecGitPort(built.repo.dir), forge, ...judgePorts() };
  });

  async function judged(scenario: "good" | "outside"): Promise<Judgement> {
    const head = built.heads[scenario];
    forge.open(PR_URL, leaseBranch("L-0123456789"), head);
    const unit = choreOf(unitOf(built));
    const c = { id: "S-0123456789", handle: "alice", lease_id: "L-0123456789", pr_url: PR_URL, head_sha: head, unit, prConflict: false };
    const result = await judge(c, deps);
    expect(issuesOf(SubmissionResponseSchema.safeParse(wireOf(result, head)))).toEqual([]);
    return result;
  }

  it("keeps judging with J5 pending, J4 and J6 not applicable", async () => {
    const result = await judged("good");
    expect(verdictOf(result)).toBe("judging");
    expect(statuses(result)).toBe("J1:pass J2:pass J3:pass J4:not_applicable J5:pending J6:not_applicable");
  });

  it("a chore that touches outside allowed_paths is REJECTED scope_violation, as any unit", async () => {
    const result = await judged("outside");
    expect(verdictOf(result)).toBe("REJECTED scope_violation");
    expect(statuses(result)).toBe("J1:pass J2:pass J3:fail J4:not_applicable J5:skipped J6:not_applicable");
  });
});

describe("J5 decides a chore", () => {
  const HEAD = "a".repeat(40);
  let checks: FakeJudgeChecks;
  let deps: JudgeDeps;
  beforeEach(() => {
    const forge = new FakeForge();
    forge.open(PR_URL, "alice", HEAD);
    checks = new FakeJudgeChecks();
    deps = { config: { repo: "javiercervilla/relief" } as JudgeDeps["config"], git: {} as JudgeDeps["git"], forge, checks, runs: checks };
  });

  const pending = (): PendingVerdict => ({
    id: "S-0123456789",
    handle: "alice",
    pr_url: PR_URL,
    head_sha: HEAD,
    unit: choreOf(unitFixture(1)),
    judgedAt: 0,
  });

  it("J5 green is ACCEPTED, and the red test's report is never read", async () => {
    const result = await judgeLater(pending(), deps);
    expect(verdictOf(result)).toBe("ACCEPTED");
    expect(statuses(result)).toBe("J1:pass J2:pass J3:pass J4:not_applicable J5:pass J6:not_applicable");
    expect(issuesOf(SubmissionResponseSchema.safeParse(wireOf(result, HEAD)))).toEqual([]);
    expect(unreviewedFor(result.verdict, result.steps)).toEqual(["plan_drift", "scope_judgement", "ui_shape", "behavior", "criteria"]);
    checks.reports.set(HEAD, null);
    expect(verdictOf(await judgeLater(pending(), deps))).toBe("ACCEPTED");
  });

  it("J5 red is REJECTED ci_red", async () => {
    const name = pending().unit.acceptance.checks[0] ?? "";
    checks.set(HEAD, name, "failure").set("main", name, "success");
    const result = await judgeLater(pending(), deps);
    expect(verdictOf(result)).toBe("REJECTED ci_red");
    expect(statuses(result)).toBe("J1:pass J2:pass J3:pass J4:not_applicable J5:fail J6:not_applicable");
  });

  it("CI past the deadline is FAULT runner_lost at J5, J4 still not applicable", () => {
    const result = runnerLost(null, pending().unit);
    expect(verdictOf(result)).toBe("FAULT runner_lost");
    expect(statuses(result)).toBe("J1:pass J2:pass J3:pass J4:not_applicable J5:fail J6:not_applicable");
  });
});

describe("not_applicable is a chore's alone", () => {
  const steps = (status: "pass" | "not_applicable") =>
    (["J1", "J2", "J3", "J4", "J5", "J6"] as const).map((step) => ({
      step,
      status: step === "J4" || step === "J6" ? status : ("pass" as const),
    }));

  it("accepted() with J4 and J6 not applicable throws for a fix, holds for a chore", () => {
    expect(() => accepted(steps("not_applicable"), unitFixture(1))).toThrow();
    expect(() => accepted(steps("not_applicable"))).toThrow();
    expect(accepted(steps("not_applicable"), choreOf(unitFixture(1))).verdict).toBe("ACCEPTED");
  });

  it("a chore still needs J1-J3 and J5 passed", () => {
    const red = steps("not_applicable").map((s) => (s.step === "J5" ? { ...s, status: "pending" as const } : s));
    expect(() => accepted(red, choreOf(unitFixture(1)))).toThrow();
  });

  it("the wire refuses not_applicable on any other step, or on one of J4 and J6 alone", () => {
    const head = "a".repeat(40);
    const wire = (s: ReturnType<typeof steps>) => ({ verdict: null, reason: null, steps: s, head_sha: head, unreviewed: [] });
    const onJ5 = steps("pass").map((s) => (s.step === "J5" ? { ...s, status: "not_applicable" as const } : s));
    const onJ4 = steps("pass").map((s) => (s.step === "J4" ? { ...s, status: "not_applicable" as const } : s));
    expect(SubmissionResponseSchema.safeParse(wire(onJ5)).success).toBe(false);
    expect(SubmissionResponseSchema.safeParse(wire(onJ4)).success).toBe(false);
  });

  it("an ACCEPTED chore must name behavior and criteria, and an ACCEPTED fix may not", () => {
    const head = "a".repeat(40);
    const chore = { verdict: "ACCEPTED", reason: null, steps: steps("not_applicable"), head_sha: head };
    const fix = { ...chore, steps: steps("pass") };
    expect(SubmissionResponseSchema.safeParse({ ...chore, unreviewed: ["plan_drift", "scope_judgement", "ui_shape"] }).success).toBe(false);
    expect(SubmissionResponseSchema.safeParse({ ...fix, unreviewed: [...unreviewedFor("ACCEPTED", steps("not_applicable"))] }).success).toBe(false);
  });
});

describe("the chore contract example", () => {
  it("Unit.chore.json is a chore", () => {
    const example = JSON.parse(readFileSync("docs/contracts/examples/Unit.chore.json", "utf8")) as unknown;
    expect(UnitSchema.parse(example)).toMatchObject({ kind: "chore", red_test: null });
  });
});
