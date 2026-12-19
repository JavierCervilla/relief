/**
 * Adversarial pass, round 2, on the chore lane (RELE-82, PR #62): only the fixes of round 1
 * (edc1096..2d418c8). The promise attacked: `not_applicable` is a chore's alone, refused on any
 * other unit's steps (`refuseOffLane`), and a chore never gets the adversarial pass
 * (`acceptance.adversarial` `{ required: false, timebox_min: 0 }`, «No se hace»). `it.fails` is an
 * open hardening finding: its body asserts the promise and goes red the day the store keeps it, so
 * the fix-forward is noticed. `it` is a probe the desk held, or a finding fixed in RELE-84
 * (`fixed:`); both stay as gates.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { readingOf, type Judgement } from "../../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../../src/desk/store/sqlite-store.js";
import { SpecSchema, UnitSchema } from "../../../../src/desk/unit.js";
import { choreOf, CRITERIA } from "../../../desk/chore-fixtures.js";
import { Harness, leaseId, next, unitFixture } from "../../../desk/store/helpers.js";

type Name = "J1" | "J2" | "J3" | "J4" | "J5" | "J6";
type Status = "pass" | "pending" | "not_applicable";
const step = (name: Name, status: Status) => ({ step: name, status });
const EARLY = [step("J1", "pass"), step("J2", "pass"), step("J3", "pass")];
const PR = "https://github.com/javiercervilla/relief/pull/7";
const HEAD = "1".repeat(40);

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

/** A fix's submission with J4-J5 green: it waits for J6. */
function fixWaitingForJ6(): string {
  store.seed(unitFixture(1));
  const id = submitted("alice", "fix-j6");
  const pending = [step("J4", "pending"), step("J5", "pending"), step("J6", "pending")];
  store.recordJudgement(id, { verdict: null, reason: null, steps: [...EARLY, ...pending] });
  const green = [step("J4", "pass"), step("J5", "pass"), step("J6", "pending")];
  store.recordVerdict(id, { verdict: null, reason: null, steps: [...EARLY, ...green] });
  return id;
}

describe("A2: the third write path of a submission's steps (sibling of refuseOffLane)", () => {
  it("fixed: recordAdversarial refuses not_applicable on a fix's submission", () => {
    const id = fixWaitingForJ6();
    const waiting = store.pendingAdversarial().find((p) => p.id === id);
    if (waiting === undefined) throw new Error("the fix does not wait for J6");
    const forged: Judgement = {
      verdict: "FAULT",
      reason: "runner_lost",
      steps: [...EARLY, step("J4", "not_applicable"), step("J5", "pass"), step("J6", "not_applicable")],
    };
    let threw = false;
    try {
      store.recordAdversarial(id, forged, [], readingOf(waiting));
    } catch {
      threw = true;
    }
    // The promise (lease-rows.ts): «any other unit's steps carrying it are refused».
    const stored = store.submission("alice", id);
    expect(threw).toBe(true);
    expect(stored?.steps.some((s) => s.status === "not_applicable")).toBe(false);
  });
});

describe("A5: a chore in the adversary's queue (acceptance.adversarial.required false)", () => {
  it("fixed: the store keeps a chore out of J6, whatever the poller writes", () => {
    store.seed(choreOf(unitFixture(1)));
    const id = submitted("alice", "chore-j6");
    const judging = [step("J4", "not_applicable"), step("J5", "pending"), step("J6", "not_applicable")];
    store.recordJudgement(id, { verdict: null, reason: null, steps: [...EARLY, ...judging] });
    const green = [step("J4", "not_applicable"), step("J5", "pass"), step("J6", "not_applicable")];
    try {
      store.recordVerdict(id, { verdict: null, reason: null, steps: [...EARLY, ...green] });
    } catch {
      // Refusing the write keeps the promise too.
    }
    // The unit says «No se hace» for the adversary, yet the pass is offered it for 30 minutes.
    const offered = store.adversarialPending("bob").pending.map((p) => p.submission_id);
    expect(offered).not.toContain(id);
  });
});

describe("A5: a chore's green J5 on the judge's first record (RELE-84, Guardián round 1)", () => {
  it("fixed: recordJudgement refuses a chore's green J5 with no verdict, so J6 never sees it", () => {
    store.seed(choreOf(unitFixture(1)));
    const id = submitted("alice", "chore-first");
    const green = [step("J4", "not_applicable"), step("J5", "pass"), step("J6", "not_applicable")];
    expect(() => store.recordJudgement(id, { verdict: null, reason: null, steps: [...EARLY, ...green] })).toThrow();
    expect(store.pendingAdversarial().map((p) => p.id)).not.toContain(id);
  });
});

describe("probes held on the round-1 fixes", () => {
  it("a criterion of non-breaking or ideographic spaces only is refused", () => {
    const spec = choreOf(unitFixture(1)).spec;
    for (const blank of ["\u00a0", "\u3000", "\u2007\u2007", "\u3164", "\u2800", "\u200b"]) {
      expect(SpecSchema.safeParse({ ...spec, criteria: [...CRITERIA, blank] }).success).toBe(false);
    }
  });

  it("a fix cannot be stored with the chore's acceptance, nor a chore with 30 minutes", () => {
    const fix = unitFixture(1);
    const chore = choreOf(fix);
    const off = { required: false, timebox_min: 30 };
    expect(UnitSchema.safeParse({ ...chore, acceptance: { ...chore.acceptance, adversarial: off } }).success).toBe(false);
    expect(() => store.seed({ ...fix, acceptance: chore.acceptance })).toThrow();
  });

  it("a chore's ACCEPTED with J4 pass instead of not_applicable is refused", () => {
    store.seed(choreOf(unitFixture(1)));
    const id = submitted("alice", "chore-j4");
    const judging = [step("J4", "not_applicable"), step("J5", "pending"), step("J6", "not_applicable")];
    store.recordJudgement(id, { verdict: null, reason: null, steps: [...EARLY, ...judging] });
    const steps = [...EARLY, step("J4", "pass"), step("J5", "pass"), step("J6", "not_applicable")];
    expect(() => store.recordVerdict(id, { verdict: "ACCEPTED", reason: null, steps })).toThrow();
    expect(store.submission("alice", id)?.verdict).toBeNull();
  });
});
