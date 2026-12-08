/**
 * The store's times (RELE-39, store v7): every unit keeps when it entered (`proposed_at`) and when
 * it reached its current state (`state_since`), written in the transaction that moves it. A write
 * that leaves the state as it was (a beat, a second withdraw) keeps the time it had.
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Judgement, UnitDraft } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, seen, unitFixture } from "./helpers.js";

const PR = "https://github.com/javiercervilla/relief/pull/7";
const U1 = "U-relief-0001";
const sha = (n: number): string => String(n).repeat(40).slice(0, 40);
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const FIVE = [...EARLY, { step: "J4" as const, status: "pass" as const }, { step: "J5" as const, status: "pass" as const }];
const PASSED: Judgement = { verdict: null, reason: null, steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))] };
const GREEN: Judgement = { verdict: null, reason: null, steps: [...FIVE, { step: "J6", status: "pending" }] };
const ACCEPTED: Judgement = { verdict: "ACCEPTED", reason: null, steps: [...FIVE, { step: "J6", status: "pass" }] };
const later = (verdict: "REJECTED" | "FAULT", reason: Judgement["reason"]): Judgement => ({
  verdict,
  reason,
  steps: [...EARLY, { step: "J4", status: "fail", detail: "x" }, { step: "J5", status: "skipped" }, { step: "J6", status: "skipped" }],
});

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

const now = (): string => h.clock.now().toISOString();
/** The unit's two times, as `GET /desk/v1/units` lists them. */
function times(id = U1): { state: string; proposed_at: string; state_since: string } {
  const row = store.units({}).units.find((u) => u.id === id);
  if (row === undefined) throw new Error(`${id} is not listed`);
  return { state: row.state, proposed_at: row.proposed_at, state_since: row.state_since };
}

function draft(deps: string[] = []): UnitDraft {
  const unit: Record<string, unknown> = { ...unitFixture(1), deps };
  for (const key of ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"]) delete unit[key];
  return unit as UnitDraft;
}

let keys = 0;
function submit(lease: string, n = 1): string {
  keys += 1;
  const result = store.submit({ handle: "alice", idempotencyKey: `ss-${keys}`, request: { lease_id: lease, pr_url: PR, head_sha: sha(n) } });
  if ("error" in result) throw new Error(result.error);
  return result.submission.id;
}

describe("proposed_at and state_since — entering the desk", () => {
  it("a proposed unit carries the proposal's instant in both", () => {
    const at = now();
    const result = store.propose(draft(), 5);
    if ("error" in result) throw new Error(result.error);
    expect(times(result.unit.id)).toEqual({ state: "proposed", proposed_at: at, state_since: at });
  });

  it("publishing moves state_since and keeps proposed_at", () => {
    const proposedAt = now();
    const result = store.propose(draft(), 5);
    if ("error" in result) throw new Error(result.error);
    h.clock.advance(30);
    store.publish(result.unit.id, { by: "maintainer", sub: "user_01A", approved_hash: result.approvedHash });
    expect(times(result.unit.id)).toEqual({ state: "open", proposed_at: proposedAt, state_since: now() });
  });

  it("an approved unit that opens when its deps merge moves state_since to that transaction", () => {
    store.seed({ ...unitFixture(9), state: "accepted" });
    const result = store.propose(draft(["U-relief-0009"]), 5);
    if ("error" in result) throw new Error(result.error);
    store.publish(result.unit.id, { by: "maintainer", sub: "user_01A", approved_hash: result.approvedHash });
    expect(times(result.unit.id).state).toBe("approved");
    const raw = new DatabaseSync(h.path);
    raw.prepare("UPDATE units SET state = 'merged', body = json_set(body, '$.state', 'merged') WHERE id = ?").run("U-relief-0009");
    raw.close();
    h.clock.advance(12);
    expect(times(result.unit.id)).toMatchObject({ state: "open", state_since: now() });
  });

  it("a seeded unit carries the seed's instant in both", () => {
    const at = now();
    store.seed(unitFixture(1));
    expect(times()).toEqual({ state: "open", proposed_at: at, state_since: at });
  });
});

describe("state_since — leases", () => {
  let seededAt = "";
  beforeEach(() => {
    seededAt = now();
    store.seed(unitFixture(1));
  });

  it("a lease moves it; a beat, which leaves the unit leased, keeps it", () => {
    h.clock.advance(5);
    const leasedAt = now();
    const lease = leaseId(next(store, "alice"));
    expect(times()).toEqual({ state: "leased", proposed_at: seededAt, state_since: leasedAt });
    h.clock.advance(4);
    store.beat("alice", lease);
    expect(times().state_since).toBe(leasedAt);
  });

  it("a release back to open moves it, and so does one out of circulation (back to proposed)", () => {
    const lease = leaseId(next(store, "alice"));
    h.clock.advance(3);
    store.release("alice", { lease_id: lease, reason: "other" });
    expect(times()).toMatchObject({ state: "open", state_since: now() });
    const second = leaseId(next(store, "bob"));
    h.clock.advance(3);
    store.release("bob", { lease_id: second, reason: "test_wrong", tried: "x", suspected_cause: "y" });
    expect(times()).toMatchObject({ state: "proposed", proposed_at: seededAt, state_since: now() });
  });

  it("a lapse reopens it at the transaction that finds the lapse", () => {
    leaseId(next(store, "alice"));
    h.clock.advance(16);
    expect(times()).toMatchObject({ state: "open", state_since: now() });
  });

  it("a withdraw moves it once; a second withdraw keeps it", () => {
    h.clock.advance(2);
    const withdrawnAt = now();
    expect(store.withdraw(U1)).toBe(true);
    expect(times()).toMatchObject({ state: "withdrawn", state_since: withdrawnAt });
    h.clock.advance(2);
    store.withdraw(U1);
    expect(times().state_since).toBe(withdrawnAt);
  });
});

describe("state_since — submissions and verdicts", () => {
  let lease = "";
  beforeEach(() => {
    store.seed(unitFixture(1));
    lease = leaseId(next(store, "alice"));
  });

  it("a submission moves it to submitted, and a REJECTED back to leased", () => {
    h.clock.advance(1);
    const id = submit(lease);
    expect(times()).toMatchObject({ state: "submitted", state_since: now() });
    h.clock.advance(1);
    store.recordJudgement(id, later("REJECTED", "red_still_red"));
    expect(times()).toMatchObject({ state: "leased", state_since: now() });
  });

  it("the second FAULT sends it to needs_review at that verdict", () => {
    for (const n of [1, 2]) {
      const id = submit(lease, n);
      store.recordJudgement(id, PASSED);
      h.clock.advance(1);
      store.recordVerdict(id, later("FAULT", "job_cancelled"));
    }
    expect(times()).toMatchObject({ state: "needs_review", state_since: now() });
  });

  it("ACCEPTED moves it to accepted", () => {
    const id = submit(lease);
    store.recordJudgement(id, PASSED);
    store.recordVerdict(id, GREEN);
    const delivery = { schema: "relevo.desk.repros/v1" as const, submission_id: id, head_sha: sha(1), repro_commit: null, repros: [] };
    expect(store.deliverRepros({ adversary: "eve", delivery, blobs: {}, kept: [] })).toBe("recorded");
    h.clock.advance(1);
    store.recordAdversarial(id, ACCEPTED, [], seen(store, id));
    expect(times()).toMatchObject({ state: "accepted", state_since: now() });
  });

  it("a submitted unit whose lease lapsed before J1-J3 reopens at the transaction that finds it", () => {
    submit(lease);
    h.clock.advance(16);
    expect(times()).toMatchObject({ state: "open", state_since: now() });
  });
});
