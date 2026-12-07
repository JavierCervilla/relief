/**
 * A person's three decisions on a unit (RELE-40), in the store: publish, reject and withdraw, each
 * written to the decision record in the transaction that moves the unit. A refusal writes nothing.
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { approvalHash } from "../../../src/desk/approval-hash.js";
import type { DecisionInput, UnitDraft } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import type { Unit } from "../../../src/desk/unit.js";
import { expectGone, Harness, leaseId, next, unitFixture } from "./helpers.js";

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"] as const;
const WHO = { by: "maintainer", sub: "user_01A" };

function propose(): Unit {
  const draft: Record<string, unknown> = { ...unitFixture(1), deps: [] };
  for (const key of OWNED_BY_STORE) delete draft[key];
  const result = store.propose(draft as UnitDraft, 50);
  if ("error" in result) throw new Error(result.error);
  return result.unit;
}

const publish = (unit: Unit): DecisionInput => ({ kind: "publish", ...WHO, approved_hash: approvalHash(unit) });
const reject = (unit: Unit, note?: string): DecisionInput => ({
  kind: "reject",
  ...WHO,
  approved_hash: approvalHash(unit),
  reason: "too_big",
  ...(note === undefined ? {} : { note }),
});
const withdraw = (note?: string): DecisionInput => ({
  kind: "withdraw",
  ...WHO,
  reason: "obsolete",
  ...(note === undefined ? {} : { note }),
});

const decisions = () => store.decisions({}).decisions;

/** `U-relief-0001` leased by alice, and with `submitted` her submission on it too. */
function leaseTo(state: "leased" | "submitted"): void {
  const lease = leaseId(next(store, "alice"));
  if (state === "leased") return;
  const request = { lease_id: lease, pr_url: "https://github.com/javiercervilla/relief/pull/7", head_sha: "a".repeat(40) };
  store.submit({ handle: "alice", idempotencyKey: "submit-1", request });
}

function decidedId(result: ReturnType<SqliteDeskStore["decide"]>): string {
  if (!("decided" in result)) throw new Error(`expected a decision, got ${JSON.stringify(result)}`);
  return result.decision_id;
}

describe("publish", () => {
  it("proposed to open, and the answer names the decision the approval points at", () => {
    const unit = propose();
    const result = store.decide(unit.id, publish(unit));
    expect(result).toMatchObject({ decided: true, state: "open" });
    expect(store.unit(unit.id)?.approval?.decision_ref).toBe(decidedId(result));
    expect(decisions().map((d) => d.kind)).toEqual(["publish"]);
  });

  it("a stale hash is stale_hash with the current hash, and writes nothing", () => {
    const unit = propose();
    expect(store.decide(unit.id, { ...publish(unit), approved_hash: "0".repeat(64) } as DecisionInput)).toEqual({
      error: "stale_hash",
      approval_hash: approvalHash(unit),
    });
    expect({ state: store.unit(unit.id)?.state, decisions: decisions() }).toEqual({ state: "proposed", decisions: [] });
  });

  it("an unknown unit is not_found", () => {
    expect(store.decide("U-relief-0099", withdraw())).toEqual({ error: "not_found" });
  });
});

describe("reject", () => {
  it("only a proposed unit: it becomes withdrawn, with a reject decision carrying reason, hash and note", () => {
    const unit = propose();
    const id = decidedId(store.decide(unit.id, reject(unit, "Too much at once.")));
    expect(store.unit(unit.id)?.state).toBe("withdrawn");
    expect(decisions()).toEqual([
      expect.objectContaining({
        id,
        kind: "reject",
        unit_id: unit.id,
        by: "maintainer",
        sub: "user_01A",
        reason: "too_big",
        note: "Too much at once.",
        approved_hash: approvalHash(unit),
      }),
    ]);
  });

  it("a stale hash is stale_hash, and the unit stays proposed", () => {
    const unit = propose();
    expect(store.decide(unit.id, { ...reject(unit), approved_hash: "1".repeat(64) } as DecisionInput)).toEqual({
      error: "stale_hash",
      approval_hash: approvalHash(unit),
    });
    expect({ state: store.unit(unit.id)?.state, decisions: decisions() }).toEqual({ state: "proposed", decisions: [] });
  });

  it("a published unit is already_decided, naming the publish", () => {
    const unit = propose();
    const published = decidedId(store.decide(unit.id, publish(unit)));
    expect(store.decide(unit.id, reject(unit))).toEqual({ error: "already_decided", decision_id: published });
    expect(decisions()).toHaveLength(1);
  });

  it("a unit no person decided (seeded open) is wrong_state with its state", () => {
    store.seed(unitFixture(1));
    const unit = store.unit("U-relief-0001") as Unit;
    expect(store.decide(unit.id, reject(unit))).toEqual({ error: "wrong_state", state: "open" });
  });
});

describe("withdraw", () => {
  it.each(["approved", "open", "leased", "submitted", "needs_review"] as const)(
    "from %s: the unit becomes withdrawn with a withdraw decision",
    (state) => {
      // An unmerged dep keeps an approved unit approved: it would open at the next transaction.
      store.seed({ ...unitFixture(1), state: state === "submitted" ? "open" : state, deps: state === "approved" ? ["U-relief-0099"] : [] });
      if (state === "leased" || state === "submitted") leaseTo(state);
      expect(store.unit("U-relief-0001")?.state).toBe(state);
      const id = decidedId(store.decide("U-relief-0001", withdraw("Not needed.")));
      expect(store.unit("U-relief-0001")?.state).toBe("withdrawn");
      expect(decisions()).toEqual([
        expect.objectContaining({ id, kind: "withdraw", reason: "obsolete", note: "Not needed.", approved_hash: null }),
      ]);
    },
  );

  it("the live lease ends as withdrawn: its beat is 410 unit_withdrawn", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    decidedId(store.decide("U-relief-0001", withdraw()));
    expectGone(store.beat("alice", lease), "unit_withdrawn");
  });

  it.each(["accepted", "merged"] as const)("a %s unit is wrong_state: the work is done", (state) => {
    store.seed({ ...unitFixture(1), state });
    expect(store.decide("U-relief-0001", withdraw())).toEqual({ error: "wrong_state", state });
    expect(decisions()).toEqual([]);
  });

  it("an accepted unit stays wrong_state even though a publish decided it once", () => {
    const unit = propose();
    decidedId(store.decide(unit.id, publish(unit)));
    // The judge's ACCEPTED, written straight to the file: only the state matters here.
    const db = new DatabaseSync(h.path);
    db.prepare("UPDATE units SET state = 'accepted', body = json_set(body, '$.state', 'accepted') WHERE id = ?").run(unit.id);
    db.close();
    expect(store.decide(unit.id, withdraw())).toEqual({ error: "wrong_state", state: "accepted" });
  });

  it("a proposed unit is wrong_state: it is rejected, not withdrawn", () => {
    const unit = propose();
    expect(store.decide(unit.id, withdraw())).toEqual({ error: "wrong_state", state: "proposed" });
  });

  it("a second withdraw is already_decided, naming the latest decision", () => {
    const unit = propose();
    h.clock.advance(1);
    decidedId(store.decide(unit.id, publish(unit)));
    h.clock.advance(1);
    const withdrawn = decidedId(store.decide(unit.id, withdraw()));
    h.clock.advance(1);
    expect(store.decide(unit.id, withdraw())).toEqual({ error: "already_decided", decision_id: withdrawn });
    expect(store.decide(unit.id, publish(unit))).toEqual({ error: "already_decided", decision_id: withdrawn });
  });

  it("a unit withdrawn without a decision (from code) is wrong_state", () => {
    store.seed(unitFixture(1));
    store.withdraw("U-relief-0001");
    expect(store.decide("U-relief-0001", withdraw())).toEqual({ error: "wrong_state", state: "withdrawn" });
  });
});

describe("the input is the contract's", () => {
  it("a reason of the other kind, or none, throws and writes nothing", () => {
    const unit = propose();
    expect(() => store.decide(unit.id, { ...reject(unit), reason: "obsolete" } as DecisionInput)).toThrow();
    expect(() => store.decide(unit.id, { kind: "withdraw", ...WHO } as DecisionInput)).toThrow();
    expect(decisions()).toEqual([]);
  });

  it("each decision gets its own id", () => {
    store.seed(unitFixture(1));
    store.seed(unitFixture(2));
    const a = decidedId(store.decide("U-relief-0001", withdraw()));
    const b = decidedId(store.decide("U-relief-0002", withdraw()));
    expect(a).not.toBe(b);
  });
});
