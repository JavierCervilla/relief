/**
 * Submissions in the store (RELE-11): bound to their lease and sender, 3 per lease, one per
 * head_sha, idempotent by key; the unit goes to `submitted` and a REJECTED gives it back.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Judgement, SubmitResult } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { checkedStatus, expectBeat, Harness, leaseId, next, unitFixture } from "./helpers.js";

const PR = "https://github.com/javiercervilla/relief/pull/7";
const sha = (n: number): string => String(n).repeat(40).slice(0, 40);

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
function submit(handle = "alice", head = sha(1), extra: { key?: string; lease?: string; pr?: string } = {}): SubmitResult {
  keys += 1;
  const request = { lease_id: extra.lease ?? lease, pr_url: extra.pr ?? PR, head_sha: head };
  return store.submit({ handle, idempotencyKey: extra.key ?? `submit-${keys}`, request });
}

function idOf(result: SubmitResult): string {
  if ("error" in result) throw new Error(`expected a submission, got ${result.error}`);
  return result.submission.id;
}

const REJECTED: Judgement = {
  verdict: "REJECTED",
  reason: "scope_violation",
  steps: [
    { step: "J1", status: "pass" },
    { step: "J2", status: "pass" },
    { step: "J3", status: "fail", detail: "outside allowed_paths: x" },
  ],
};
const PASSED: Judgement = {
  verdict: null,
  reason: null,
  steps: [
    { step: "J1", status: "pass" },
    { step: "J2", status: "pass" },
    { step: "J3", status: "pass" },
  ],
};

describe("submit", () => {
  it("binds the submission to the sender's live lease, and the unit goes to submitted", () => {
    const result = submit();
    if ("error" in result) throw new Error(result.error);
    expect(result.judged).toBe(false);
    expect(result.submission.unit?.id).toBe("U-relief-0001");
    expect(store.unit("U-relief-0001")?.state).toBe("submitted");
    expect(store.submission("alice", result.submission.id)).toMatchObject({ verdict: null, head_sha: sha(1) });
  });

  it("a fresh submission has every step pending", () => {
    const steps = store.submission("alice", idOf(submit()))?.steps.map((s) => s.status);
    expect(steps).toEqual(["pending", "pending", "pending", "pending", "pending", "pending"]);
  });

  it("someone else's lease is stored for the sender only, with no unit, and the unit does not move", () => {
    const result = submit("mallory");
    if ("error" in result) throw new Error(result.error);
    expect(result.submission.unit).toBeNull();
    expect(store.unit("U-relief-0001")?.state).toBe("leased");
    expect(store.submission("alice", result.submission.id)).toBeNull();
  });

  it("an unknown lease reads like someone else's", () => {
    const result = submit("alice", sha(1), { lease: "L-00000000000000000000" });
    expect("error" in result ? result.error : result.submission.unit).toBeNull();
  });

  it("the same key repeated after the lease lapsed (a 500 first) holds nothing: no unit, the unit stays open", () => {
    idOf(submit("alice", sha(1), { key: "lapsed-repeat-1" }));
    h.clock.advance(16);
    const again = submit("alice", sha(1), { key: "lapsed-repeat-1" });
    expect("error" in again ? again.error : again.submission.unit).toBeNull();
    expect(store.unit("U-relief-0001")?.state).toBe("open");
  });

  // RELE-12 fix round 3 (H6): the sender's own dead lease takes no submission at all.
  it("a lapsed lease of the sender's whose unit was taken since takes no submission: lease_gone", () => {
    h.clock.advance(16);
    next(store, "bob");
    expect(submit()).toEqual({ error: "lease_gone", reason: "lease_lost" });
  });

  it("a 4th submission on the lease is refused, and the cap is per sender", () => {
    for (const n of [1, 2, 3]) idOf(submit("alice", sha(n)));
    expect(submit("alice", sha(4))).toEqual({ error: "too_many" });
    expect("error" in submit("mallory", sha(4))).toBe(false);
  });

  it("one submission per head_sha: the second one names the first", () => {
    const first = idOf(submit());
    expect(submit()).toEqual({ error: "head_taken", submissionId: first });
  });

  it("the same Idempotency-Key and body is the same submission; another body is refused", () => {
    const first = idOf(submit("alice", sha(1), { key: "same-key-1" }));
    expect(idOf(submit("alice", sha(1), { key: "same-key-1" }))).toBe(first);
    expect(submit("alice", sha(2), { key: "same-key-1" })).toEqual({ error: "key_reused" });
  });

  it("a judged submission repeated says so, and does not take the unit back", () => {
    const id = idOf(submit("alice", sha(1), { key: "judged-key-1" }));
    store.recordJudgement(id, REJECTED);
    const again = submit("alice", sha(1), { key: "judged-key-1" });
    expect("error" in again ? again.error : again.judged).toBe(true);
    expect(store.unit("U-relief-0001")?.state).toBe("leased");
  });
});

describe("recordJudgement", () => {
  it("a REJECTED is stored and gives the unit back to the live lease", () => {
    const id = idOf(submit());
    store.recordJudgement(id, REJECTED);
    expect(store.submission("alice", id)).toMatchObject({ verdict: "REJECTED", reason: "scope_violation" });
    expect(store.unit("U-relief-0001")?.state).toBe("leased");
  });

  it("the unit stays submitted while another submission of the lease is judging", () => {
    const first = idOf(submit("alice", sha(1)));
    idOf(submit("alice", sha(2)));
    store.recordJudgement(first, REJECTED);
    expect(store.unit("U-relief-0001")?.state).toBe("submitted");
  });

  it("records once: a second judgement changes nothing", () => {
    const id = idOf(submit());
    store.recordJudgement(id, PASSED);
    store.recordJudgement(id, REJECTED);
    expect(store.submission("alice", id)?.verdict).toBeNull();
  });

  it("refuses a judgement the wire could not carry", () => {
    const id = idOf(submit());
    expect(() => store.recordJudgement(id, { ...REJECTED, reason: "base_red" })).toThrow();
  });

  it("only a submission that passed J1 ties its pull request to the lease (one PR per lease)", () => {
    const refused = idOf(submit("alice", sha(1), { pr: "https://github.com/javiercervilla/relief/pull/8" }));
    store.recordJudgement(refused, { ...REJECTED, reason: "lease_invalid", steps: [{ step: "J1", status: "fail" }] });
    const ok = submit("alice", sha(2));
    expect("error" in ok ? ok.error : ok.submission.prConflict).toBe(false);
    store.recordJudgement(idOf(ok), PASSED);
    const other = submit("alice", sha(3), { pr: "https://github.com/javiercervilla/relief/pull/8" });
    expect("error" in other ? other.error : other.submission.prConflict).toBe(true);
  });

  it("a pull request bound to one lease conflicts on another lease", () => {
    store.recordJudgement(idOf(submit()), PASSED);
    store.seed(unitFixture(2));
    const second = leaseId(next(store, "alice", { another: true }));
    const result = submit("alice", sha(2), { lease: second, pr: "https://github.com/JavierCervilla/Relief/pull/7" });
    expect("error" in result ? result.error : result.submission.prConflict).toBe(true);
  });
});

describe("the lease while judging", () => {
  it("a beat keeps the lease alive and the unit submitted", () => {
    submit();
    h.clock.advance(10);
    const beat = store.beat("alice", lease);
    expectBeat(beat);
    expect(beat).toMatchObject({ state: "submitted" });
    expect(store.unit("U-relief-0001")?.state).toBe("submitted");
  });

  it("status counts the sender's verdicts of the last 30 days", () => {
    store.recordJudgement(idOf(submit()), REJECTED);
    expect(checkedStatus(store, "alice").precision).toEqual({ accepted: 0, rejected: 1, window_days: 30 });
    h.clock.advance(30 * 24 * 60 + 1);
    expect(checkedStatus(store, "alice").precision).toEqual({ accepted: 0, rejected: 0, window_days: 30 });
  });
});

describe("I5: a unit being judged with no live lease goes back to the queue (RELE-11 fix round)", () => {
  it("a submission J1-J3 never judged (a 500), then the lease lapses: open, with the lapse cooldown", () => {
    submit();
    h.clock.advance(16);
    expect(store.unit("U-relief-0001")?.state).toBe("open");
    expect(checkedStatus(store, "alice").cooldowns).toContainEqual(expect.objectContaining({ unit_id: "U-relief-0001" }));
    expect(leaseId(next(store, "bob"))).not.toBe(lease);
  });

  it("a REJECTED that arrives after the lease lapsed leaves the unit open", () => {
    const id = idOf(submit());
    h.clock.advance(16);
    store.recordJudgement(id, REJECTED);
    expect(store.unit("U-relief-0001")?.state).toBe("open");
  });

  it("documented: a submission that passed J1-J3 and waits for J4-J6 keeps the unit (RELE-12)", () => {
    store.recordJudgement(idOf(submit()), PASSED);
    h.clock.advance(16);
    expect(store.unit("U-relief-0001")?.state).toBe("submitted");
  });
});

describe("one pull request per lease, settled when J1 is recorded (RELE-11 rounds 2-3, H1, H4, H6)", () => {
  const PR8 = "https://github.com/javiercervilla/relief/pull/8";

  it("two pull requests in flight on one lease: the first to record J1 binds, the second is lease_invalid", () => {
    const first = idOf(submit("alice", sha(1)));
    const second = idOf(submit("alice", sha(2), { pr: PR8 }));
    store.recordJudgement(first, PASSED);
    store.recordJudgement(second, PASSED);
    expect(store.submission("alice", first)?.verdict).toBeNull();
    expect(store.submission("alice", second)).toMatchObject({ verdict: "REJECTED", reason: "lease_invalid" });
  });

  it("one pull request in flight on two leases: the second to record is lease_invalid", () => {
    const first = idOf(submit());
    store.seed(unitFixture(2));
    const other = leaseId(next(store, "alice", { another: true }));
    const second = idOf(submit("alice", sha(2), { lease: other }));
    store.recordJudgement(first, PASSED);
    store.recordJudgement(second, PASSED);
    expect(store.submission("alice", second)?.reason).toBe("lease_invalid");
  });

  it("nothing is reserved at submit: a submission still in flight ties nothing", () => {
    idOf(submit("alice", sha(1), { pr: PR8 }));
    const mine = submit("alice", sha(2));
    expect("error" in mine ? mine.error : mine.submission.prConflict).toBe(false);
  });

  it("a lease that lapsed while the judge worked makes a J1 pass lease_invalid when recorded", () => {
    const id = idOf(submit());
    h.clock.advance(16);
    store.recordJudgement(id, PASSED);
    expect(store.submission("alice", id)).toMatchObject({ verdict: "REJECTED", reason: "lease_invalid" });
    expect(store.unit("U-relief-0001")?.state).toBe("open");
  });

  it("a J1 refusal binds nothing", () => {
    const first = idOf(submit("alice", sha(1)));
    store.recordJudgement(first, { ...REJECTED, reason: "lease_invalid", steps: [{ step: "J1", status: "fail" }] });
    const second = submit("alice", sha(2), { pr: PR8 });
    expect("error" in second ? second.error : second.submission.prConflict).toBe(false);
  });
});

describe("a revived lease while J1-J3 run (RELE-11 round 5, H7)", () => {
  it("J1-J3 recorded after a lapse and a revive put the unit back to submitted, and a second lapse keeps it", () => {
    const id = idOf(submit());
    h.clock.advance(16);
    expect(store.beat("alice", lease)).toMatchObject({ revived: true, state: "leased" });
    store.recordJudgement(id, PASSED);
    expect(store.unit("U-relief-0001")?.state).toBe("submitted");
    h.clock.advance(16);
    expect(store.unit("U-relief-0001")?.state).toBe("submitted");
    expect(next(store, "bob").lease).toBeNull();
  });
});

describe("a release while a submission is judging (RELE-11 round 3, H6)", () => {
  it("out_of_time after J1-J3 passed keeps the unit submitted, out of the queue", () => {
    store.recordJudgement(idOf(submit()), PASSED);
    expect(store.release("alice", { lease_id: lease, reason: "out_of_time" })).toEqual({ released: true });
    expect(store.unit("U-relief-0001")?.state).toBe("submitted");
    expect(next(store, "bob").lease).toBeNull();
  });

  it("out_of_time with a submission J1-J3 never judged reopens the unit", () => {
    submit();
    store.release("alice", { lease_id: lease, reason: "out_of_time" });
    expect(store.unit("U-relief-0001")?.state).toBe("open");
  });
});

describe("I14: a submission breaks the lapse streak (RELE-11 fix round)", () => {
  it("two lapses, a submission, one more lapse: no handle cooldown", () => {
    store.seed(unitFixture(2));
    store.seed(unitFixture(3));
    h.clock.advance(16);
    leaseId(next(store, "alice"));
    h.clock.advance(16);
    lease = leaseId(next(store, "alice"));
    submit();
    h.clock.advance(16);
    expect(checkedStatus(store, "alice").cooldowns.filter((c) => c.scope === "handle")).toEqual([]);
  });
});

describe("reading a submission", () => {
  it("only its sender reads it; an unknown id is null", () => {
    const id = idOf(submit());
    expect(store.submission("ALICE", id)).not.toBeNull();
    expect(store.submission("bob", id)).toBeNull();
    expect(store.submission("alice", "S-0000000000")).toBeNull();
  });
});
