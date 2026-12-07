/**
 * J6 in the store (RELE-13): `j6_since`, the adversary's queue, one delivery per submission, and
 * what `recordAdversarial` records: ACCEPTED only with a delivery, J1-J6 passed and no open dispute,
 * and what ACCEPTED and `adversarial_break` do to the lease, the unit and the ratchet.
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { DeliverInput, Judgement, ReproDecision } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { checkedStatus, Harness, leaseId, next, seen, unitFixture } from "./helpers.js";

const PR = "https://github.com/javiercervilla/relief/pull/7";
const U1 = "U-relief-0001";
const COMMIT = "d".repeat(40);
const BLOB = "f".repeat(40);
const REPRO = "tests/desk/lease.adversarial.test.ts";
const sha = (n: number): string => String(n).repeat(40).slice(0, 40);

const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const FIVE = (["J1", "J2", "J3", "J4", "J5"] as const).map((step) => ({ step, status: "pass" as const }));
const PASSED: Judgement = { verdict: null, reason: null, steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))] };
const GREEN: Judgement = { verdict: null, reason: null, steps: [...FIVE, { step: "J6", status: "pending" }] };
const ACCEPTED: Judgement = { verdict: "ACCEPTED", reason: null, steps: [...FIVE, { step: "J6", status: "pass" }] };
const BREAK: Judgement = { verdict: "REJECTED", reason: "adversarial_break", steps: [...FIVE, { step: "J6", status: "fail", detail: "adversarial break" }] };
const DISPUTE: Judgement = { verdict: null, reason: null, steps: [...FIVE, { step: "J6", status: "pending", detail: "disputed: waiting for a person" }] };
const LOST: Judgement = { verdict: "FAULT", reason: "runner_lost", steps: [...FIVE, { step: "J6", status: "fail", detail: "not your code: late" }] };
const MOVED: Judgement = {
  verdict: "REJECTED",
  reason: "lease_invalid",
  steps: [{ step: "J1", status: "fail", detail: "moved" }, ...(["J2", "J3", "J4", "J5", "J6"] as const).map((step) => ({ step, status: "skipped" as const }))],
};

let h: Harness;
let store: SqliteDeskStore;
let lease = "";
beforeEach(() => {
  h = new Harness();
  store = h.open();
  store.seed(unitFixture(1));
  lease = leaseId(next(store, "alice"));
});
afterEach(() => h.dispose());

let keys = 0;
/** A submission of head `n` on `on` by `handle`, J1-J5 passed: waiting for J6. */
function waiting(n: number, handle = "alice", on = lease, pr = PR): string {
  keys += 1;
  const result = store.submit({ handle, idempotencyKey: `adv-${keys}`, request: { lease_id: on, pr_url: pr, head_sha: sha(n) } });
  if ("error" in result) throw new Error(result.error);
  store.recordJudgement(result.submission.id, PASSED);
  store.recordVerdict(result.submission.id, GREEN);
  return result.submission.id;
}

const delivery = (id: string, n: number, extra: Partial<DeliverInput["delivery"]> = {}): DeliverInput => ({
  adversary: "eve",
  delivery: {
    schema: "relevo.desk.repros/v1",
    submission_id: id,
    head_sha: sha(n),
    repro_commit: COMMIT,
    repros: [{ path: REPRO, test_id: "a > b", class: "regression", claim: "it breaks" }],
    ...extra,
  },
  blobs: { [REPRO]: BLOB },
});

/** Delivers one repro on submission `id` and returns its stored id. */
function delivered(id: string, n = 1): string {
  const kept = store.adversarialTarget(id)?.kept ?? [];
  expect(store.deliverRepros({ ...delivery(id, n), kept })).toBe("recorded");
  const repro = store.pendingAdversarial().find((p) => p.id === id)?.delivery?.repros[0];
  if (repro === undefined) throw new Error("no repro stored");
  return repro.id;
}

const verdict = (id: string, handle = "alice") => store.submission(handle, id)?.verdict ?? null;
const state = (unit = U1) => store.unit(unit)?.state;

describe("j6_since and the J6 queue", () => {
  it("J4-J5 green starts J6's clock and puts the submission in pendingAdversarial", () => {
    keys += 1;
    const result = store.submit({ handle: "alice", idempotencyKey: `adv-${keys}`, request: { lease_id: lease, pr_url: PR, head_sha: sha(1) } });
    if ("error" in result) throw new Error(result.error);
    store.recordJudgement(result.submission.id, PASSED);
    expect(store.pendingAdversarial()).toEqual([]);
    h.clock.advance(7);
    store.recordVerdict(result.submission.id, GREEN);
    const [p] = store.pendingAdversarial();
    expect(p).toMatchObject({ id: result.submission.id, handle: "alice", head_sha: sha(1), j6Since: h.clock.now().getTime(), delivery: null, kept: [] });
    expect(p?.unit.id).toBe(U1);
  });

  it("the adversary's queue: deliver_by 45 min after J4-J5 green, its branch, never its own submissions", () => {
    const id = waiting(1);
    const since = h.clock.now().getTime();
    expect(store.adversarialPending("eve").pending).toEqual([
      {
        submission_id: id,
        unit_id: U1,
        pr_url: PR,
        head_sha: sha(1),
        unit_commit: unitFixture(1).unit_commit,
        deliver_by: new Date(since + 45 * 60_000).toISOString(),
        branch: `relevo/repros/${id}`,
        kept: [],
      },
    ]);
    expect(store.adversarialPending("Alice").pending).toEqual([]);
  });

  it("leaves a submission out once delivered or past deliver_by", () => {
    const id = waiting(1);
    h.clock.advance(44);
    expect(store.adversarialPending("eve").pending).toHaveLength(1);
    h.clock.advance(1);
    expect(store.adversarialPending("eve").pending).toEqual([]);
    store.seed(unitFixture(2));
    const other = waiting(2, "bob", leaseId(next(store, "bob")), "https://github.com/javiercervilla/relief/pull/8");
    expect(store.adversarialPending("eve").pending.map((p) => p.submission_id)).toEqual([other]);
    store.deliverRepros(delivery(other, 2));
    expect(store.adversarialPending("eve").pending).toEqual([]);
    expect(id).not.toBe(other);
  });

  it("lists at most 50", () => {
    for (let n = 2; n <= 52; n += 1) {
      store.seed(unitFixture(n));
      waiting(n, `agent-${n}`, leaseId(next(store, `agent-${n}`)), `https://github.com/javiercervilla/relief/pull/${n}`);
    }
    expect(store.adversarialPending("eve").pending).toHaveLength(50);
  });
});

describe("deliverRepros: one delivery per submission", () => {
  it("records once; the same delivery again is repeated, another is refused", () => {
    const id = waiting(1);
    expect(store.deliverRepros(delivery(id, 1))).toBe("recorded");
    expect(store.deliverRepros(delivery(id, 1))).toBe("repeated");
    expect(store.deliverRepros(delivery(id, 1, { repro_commit: "c".repeat(40) }))).toEqual({ error: "different" });
    expect(store.deliverRepros({ ...delivery(id, 1), adversary: "mallory" })).toEqual({ error: "different" });
    const changed = delivery(id, 1, { repros: [{ path: REPRO, test_id: "a > b", class: "crash", claim: "it breaks" }] });
    expect(store.deliverRepros(changed)).toEqual({ error: "different" });
    const [p] = store.pendingAdversarial();
    expect(p?.delivery).toEqual({
      adversary: "eve",
      repro_commit: COMMIT,
      repros: [{ id: expect.stringMatching(/^R-[0-9a-f]{32}$/), path: REPRO, test_id: "a > b", class: "regression", status: "pending" }],
    });
  });

  it("refuses a late delivery, and one on a submission that does not wait for J6", () => {
    const id = waiting(1);
    h.clock.advance(44);
    expect(store.adversarialPending("eve").pending).toHaveLength(1);
    h.clock.advance(1);
    expect(store.deliverRepros(delivery(id, 1))).toEqual({ error: "late" });
    store.seed(unitFixture(2));
    keys += 1;
    const sent = store.submit({ handle: "bob", idempotencyKey: `adv-${keys}`, request: { lease_id: leaseId(next(store, "bob")), pr_url: "https://github.com/javiercervilla/relief/pull/8", head_sha: sha(2) } });
    if ("error" in sent) throw new Error(sent.error);
    store.recordJudgement(sent.submission.id, PASSED);
    expect(store.deliverRepros(delivery(sent.submission.id, 2))).toEqual({ error: "not_waiting" });
    expect(store.pendingAdversarial().every((p) => p.delivery === null)).toBe(true);
  });

  it("the target the handler checks: the sender, the head and the unit's ratchet", () => {
    const id = waiting(1);
    expect(store.adversarialTarget(id)).toEqual({ id, handle: "alice", head_sha: sha(1), kept: [] });
    expect(store.adversarialTarget("S-unknown000")).toBeNull();
  });
});

describe("recordAdversarial: ACCEPTED", () => {
  it("recordJudgement and recordVerdict never record ACCEPTED, even with J1-J6 passed", () => {
    const id = waiting(1);
    expect(() => store.recordVerdict(id, ACCEPTED)).toThrow();
    expect(() => store.recordJudgement(id, ACCEPTED)).toThrow();
    expect(verdict(id)).toBeNull();
  });

  it("an ACCEPTED with a step that is not pass throws", () => {
    const id = waiting(1);
    delivered(id);
    expect(() => store.recordAdversarial(id, { ...ACCEPTED, steps: GREEN.steps }, [], seen(store, id))).toThrow();
    expect(() => store.recordAdversarial(id, { ...ACCEPTED, steps: FIVE }, [], seen(store, id))).toThrow();
    expect(verdict(id)).toBeNull();
  });

  it("without a delivery, nothing is written", () => {
    const id = waiting(1);
    store.recordAdversarial(id, ACCEPTED, [], seen(store, id));
    expect(verdict(id)).toBeNull();
  });

  it("with a dispute open, nothing is written", () => {
    const id = waiting(1);
    const repro = delivered(id);
    store.recordAdversarial(id, DISPUTE, [{ id: repro, status: "disputed" }], seen(store, id));
    store.recordAdversarial(id, ACCEPTED, [], seen(store, id));
    expect(verdict(id)).toBeNull();
    expect(state()).toBe("submitted");
  });

  it("accepts the unit, ends the lease with accepted and no cooldown, frees the I4 slot, counts in precision", () => {
    const id = waiting(1);
    const repro = delivered(id);
    store.recordAdversarial(id, ACCEPTED, [{ id: repro, status: "dropped" }], seen(store, id));
    expect(verdict(id)).toBe("ACCEPTED");
    expect(state()).toBe("accepted");
    const status = checkedStatus(store, "alice");
    expect(status.leases).toEqual([]);
    expect(status.cooldowns).toEqual([]);
    expect(status.precision).toMatchObject({ accepted: 1, rejected: 0 });
    store.seed(unitFixture(2));
    expect(next(store, "alice").lease?.unit_id).toBe("U-relief-0002");
    expect(store.pendingAdversarial()).toEqual([]);
  });

  it("records once: two passes at once", () => {
    const id = waiting(1);
    delivered(id);
    // Both passes read the submission before either recorded.
    const read = seen(store, id);
    store.recordAdversarial(id, ACCEPTED, [], read);
    store.recordAdversarial(id, BREAK, [], read);
    expect(store.submission("alice", id)).toMatchObject({ verdict: "ACCEPTED", reason: null });
  });

  it("a unit withdrawn during J6 stays withdrawn", () => {
    const id = waiting(1);
    delivered(id);
    store.withdraw(U1);
    store.recordAdversarial(id, ACCEPTED, [], seen(store, id));
    expect(state()).toBe("withdrawn");
  });

  it("forgives a lapse deferred while judging: no expired attempt, no cooldown", () => {
    const id = waiting(1);
    delivered(id);
    h.clock.advance(16);
    store.recordAdversarial(id, ACCEPTED, [], seen(store, id));
    expect(state()).toBe("accepted");
    expect(store.unit(U1)?.failed_attempts).toEqual(unitFixture(1).failed_attempts);
    expect(checkedStatus(store, "alice").cooldowns).toEqual([]);
  });

  it("starts the I14 streak over, as a release does", () => {
    const id = waiting(1);
    delivered(id);
    // Two other leases of alice lapse while J6 waits: a streak of 2.
    for (const n of [2, 3]) {
      store.seed(unitFixture(n));
      leaseId(next(store, "alice", { another: true }));
      h.clock.advance(16);
    }
    store.recordAdversarial(id, ACCEPTED, [], seen(store, id));
    store.seed(unitFixture(4));
    leaseId(next(store, "alice"));
    h.clock.advance(16);
    expect(checkedStatus(store, "alice").cooldowns.filter((c) => c.scope === "handle")).toEqual([]);
  });
});

describe("recordAdversarial: adversarial_break and the ratchet", () => {
  it("needs a delivery", () => {
    const id = waiting(1);
    store.recordAdversarial(id, BREAK, [], seen(store, id));
    expect(verdict(id)).toBeNull();
  });

  it("gives the unit back to the live lease and keeps the repro in the unit's ratchet", () => {
    const id = waiting(1);
    const repro = delivered(id);
    store.recordAdversarial(id, BREAK, [{ id: repro, status: "kept" }], seen(store, id));
    expect(store.submission("alice", id)).toMatchObject({ verdict: "REJECTED", reason: "adversarial_break" });
    expect(state()).toBe("leased");
    expect(checkedStatus(store, "alice").precision).toMatchObject({ accepted: 0, rejected: 1 });
    const next2 = waiting(2);
    expect(store.adversarialTarget(next2)?.kept).toEqual([{ id: repro, path: REPRO, test_id: "a > b", blob_id: BLOB, submission_id: id }]);
    expect(store.adversarialPending("eve").pending[0]?.kept).toEqual([{ path: REPRO, test_id: "a > b", blob_id: BLOB, branch: `relevo/repros/${id}` }]);
  });

  it("a dropped or disputed repro does not join the ratchet", () => {
    const id = waiting(1);
    expect(store.deliverRepros({
      ...delivery(id, 1, {
        repros: [
          { path: REPRO, test_id: "a > b", class: "regression", claim: "x" },
          { path: "tests/desk/two.test.ts", test_id: "a > c", class: "crash", claim: "y" },
          { path: "tests/desk/three.test.ts", test_id: "a > d", class: "spec", claim: "z" },
        ],
      }),
      blobs: { [REPRO]: BLOB, "tests/desk/two.test.ts": BLOB, "tests/desk/three.test.ts": BLOB },
    })).toBe("recorded");
    const repros = store.pendingAdversarial()[0]?.delivery?.repros ?? [];
    const decisions: ReproDecision[] = [
      { id: repros[0]?.id ?? "", status: "kept" },
      { id: repros[1]?.id ?? "", status: "dropped" },
      { id: repros[2]?.id ?? "", status: "disputed" },
    ];
    store.recordAdversarial(id, BREAK, decisions, seen(store, id));
    expect(store.adversarialTarget(waiting(2))?.kept.map((k) => k.path)).toEqual([REPRO]);
  });

  it("the third REJECTED of the lease ends it, as in RELE-12", () => {
    for (const n of [1, 2, 3]) {
      const id = waiting(n);
      store.recordAdversarial(id, BREAK, [{ id: delivered(id, n), status: "kept" }], seen(store, id));
    }
    expect(state()).toBe("open");
    expect(checkedStatus(store, "alice").leases).toEqual([]);
    expect(store.unit(U1)?.failed_attempts.at(-1)).toMatchObject({ handle: "alice", reason: "rejected" });
  });
});

describe("recordAdversarial: a dispute, FAULT and I8", () => {
  it("a dispute writes J6 pending with its detail, keeps the unit submitted, and is written once", () => {
    const id = waiting(1);
    const repro = delivered(id);
    store.recordAdversarial(id, DISPUTE, [{ id: repro, status: "disputed" }], seen(store, id));
    expect(store.submission("alice", id)).toMatchObject({ verdict: null, steps: DISPUTE.steps });
    expect(state()).toBe("submitted");
    expect(store.pendingAdversarial()[0]?.delivery?.repros[0]?.status).toBe("disputed");
    store.recordAdversarial(id, { ...DISPUTE, steps: GREEN.steps }, [], seen(store, id));
    expect(store.submission("alice", id)?.steps).toEqual(DISPUTE.steps);
    expect(store.release("alice", { lease_id: lease, reason: "test_wrong" })).toEqual({ error: "judging" });
  });

  it("a dispute needs a delivery", () => {
    const id = waiting(1);
    store.recordAdversarial(id, DISPUTE, [], seen(store, id));
    expect(store.submission("alice", id)?.steps).toEqual(GREEN.steps);
  });

  it("nothing is recorded over an open dispute: not a deadline, not a break, not ACCEPTED (H3)", () => {
    const id = waiting(1);
    store.recordAdversarial(id, DISPUTE, [{ id: delivered(id), status: "disputed" }], seen(store, id));
    for (const judgement of [LOST, BREAK, ACCEPTED]) store.recordAdversarial(id, judgement, [], seen(store, id));
    expect(store.submission("alice", id)).toMatchObject({ verdict: null, steps: DISPUTE.steps });
    expect(state()).toBe("submitted");
  });

  it("a new head during a dispute is REJECTED lease_invalid, the unit back to the lease, the repro still disputed (R2-2)", () => {
    const id = waiting(1);
    const repro = delivered(id);
    store.recordAdversarial(id, DISPUTE, [{ id: repro, status: "disputed" }], seen(store, id));
    store.recordAdversarial(id, MOVED, [{ id: repro, status: "kept" }], seen(store, id));
    expect(store.submission("alice", id)).toMatchObject({ verdict: "REJECTED", reason: "lease_invalid" });
    expect(state()).toBe("leased");
    const raw = new DatabaseSync(h.path);
    expect(raw.prepare("SELECT status FROM repros WHERE id = ?").get(repro)).toEqual({ status: "disputed" });
    raw.close();
    // Two more REJECTED on the lease: the third ends it, as any REJECTED does.
    for (const n of [2, 3]) {
      const sub = waiting(n);
      store.recordAdversarial(sub, MOVED, [], seen(store, sub));
    }
    expect(state()).toBe("open");
    expect(checkedStatus(store, "alice").leases).toEqual([]);
  });

  it("a FAULT with no delivery gives the unit back to the lease and costs nothing", () => {
    const id = waiting(1);
    store.recordAdversarial(id, LOST, [], seen(store, id));
    expect(store.submission("alice", id)).toMatchObject({ verdict: "FAULT", reason: "runner_lost" });
    expect(state()).toBe("leased");
    expect(checkedStatus(store, "alice").precision).toMatchObject({ accepted: 0, rejected: 0 });
  });

  it("decides only pending repros of the submission itself", () => {
    const first = waiting(1);
    const kept = delivered(first);
    store.recordAdversarial(first, BREAK, [{ id: kept, status: "kept" }], seen(store, first));
    const second = waiting(2);
    store.recordAdversarial(second, LOST, [{ id: kept, status: "dropped" }], seen(store, second));
    store.recordAdversarial(first, ACCEPTED, [{ id: kept, status: "dropped" }], seen(store, first));
    expect(store.adversarialTarget(waiting(3))?.kept.map((k) => k.id)).toEqual([kept]);
  });

  it("never decides a repro again: one a person already dismissed stays dismissed", () => {
    const id = waiting(1);
    const repro = delivered(id);
    // RELE-30 writes `dismissed`; until then, by hand.
    const raw = new DatabaseSync(h.path);
    raw.prepare("UPDATE repros SET status = 'dismissed' WHERE id = ?").run(repro);
    store.recordAdversarial(id, BREAK, [{ id: repro, status: "kept" }], seen(store, id));
    const row = raw.prepare("SELECT status FROM repros WHERE id = ?").get(repro);
    raw.close();
    expect(verdict(id)).toBe("REJECTED");
    expect(row).toEqual({ status: "dismissed" });
  });

  it("a delivery checked against another ratchet than the unit's is refused (H4)", () => {
    const first = waiting(1);
    store.recordAdversarial(first, BREAK, [{ id: delivered(first), status: "kept" }], seen(store, first));
    const second = waiting(2);
    const ratchet = store.adversarialTarget(second)?.kept ?? [];
    expect(ratchet).toHaveLength(1);
    const two = delivery(second, 2, { repros: [{ path: "tests/desk/two.test.ts", test_id: "a > b", class: "crash", claim: "x" }] });
    const input = { ...two, blobs: { "tests/desk/two.test.ts": BLOB } };
    expect(store.deliverRepros(input)).toEqual({ error: "ratchet_changed" });
    expect(store.deliverRepros({ ...input, kept: [{ ...ratchet[0]!, blob_id: "a".repeat(40) }] })).toEqual({ error: "ratchet_changed" });
    expect(store.pendingAdversarial().find((p) => p.id === second)?.delivery).toBeNull();
    expect(store.deliverRepros({ ...input, kept: ratchet })).toBe("recorded");
  });

  it("the target carries the unit's ratchet even before the submission waits for J6 (H4)", () => {
    const first = waiting(1);
    store.recordAdversarial(first, BREAK, [{ id: delivered(first), status: "kept" }], seen(store, first));
    keys += 1;
    const sent = store.submit({ handle: "alice", idempotencyKey: `adv-${keys}`, request: { lease_id: lease, pr_url: PR, head_sha: sha(2) } });
    if ("error" in sent) throw new Error(sent.error);
    store.recordJudgement(sent.submission.id, PASSED);
    expect(store.adversarialTarget(sent.submission.id)?.kept.map((k) => k.path)).toEqual([REPRO]);
  });

  it("a delivery is judged against the ratchet it was checked against: another submission's later break binds only later deliveries (RELE-30)", () => {
    const first = waiting(1);
    const second = waiting(2);
    const firstRepro = delivered(first, 1);
    const two = delivery(second, 2, { repros: [{ path: "tests/desk/two.test.ts", test_id: "a > b", class: "crash", claim: "x" }] });
    expect(store.deliverRepros({ ...two, blobs: { "tests/desk/two.test.ts": BLOB }, kept: [] })).toBe("recorded");
    store.recordAdversarial(first, BREAK, [{ id: firstRepro, status: "kept" }], seen(store, first));
    expect(store.pendingAdversarial().find((p) => p.id === second)?.kept).toEqual([]);
    const third = waiting(3);
    expect(store.adversarialTarget(third)?.kept.map((k) => k.id)).toEqual([firstRepro]);
    expect(store.adversarialPending("eve").pending.find((p) => p.submission_id === third)?.kept.map((k) => k.path)).toEqual([REPRO]);
    expect(store.deliverRepros({ ...delivery(third, 3, { repros: [] }), blobs: {}, kept: [] })).toEqual({ error: "ratchet_changed" });
    const ratchet = store.adversarialTarget(third)?.kept ?? [];
    expect(store.deliverRepros({ ...delivery(third, 3, { repros: [] }), blobs: {}, kept: ratchet })).toBe("recorded");
    expect(store.pendingAdversarial().find((p) => p.id === third)?.kept.map((k) => k.id)).toEqual([firstRepro]);
  });

  it("never decides a pending repro of another submission", () => {
    const mine = waiting(1);
    delivered(mine);
    store.seed(unitFixture(2));
    const theirs = waiting(2, "bob", leaseId(next(store, "bob")), "https://github.com/javiercervilla/relief/pull/8");
    const their = delivered(theirs, 2);
    store.recordAdversarial(mine, LOST, [{ id: their, status: "kept" }], seen(store, mine));
    expect(store.pendingAdversarial().find((p) => p.id === theirs)?.delivery?.repros[0]?.status).toBe("pending");
  });

  it("nothing on a submission that does not wait for J6", () => {
    keys += 1;
    const sent = store.submit({ handle: "alice", idempotencyKey: `adv-${keys}`, request: { lease_id: lease, pr_url: PR, head_sha: sha(1) } });
    if ("error" in sent) throw new Error(sent.error);
    store.recordJudgement(sent.submission.id, PASSED);
    store.recordAdversarial(sent.submission.id, LOST, [], seen(store, sent.submission.id));
    expect(verdict(sent.submission.id)).toBeNull();
  });
});
