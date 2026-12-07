/**
 * Adversarial pass on RELE-40, round 3 (qa-adversario), in the store. Each `it.fails` is a
 * reproduced break left for fix forward: its body asserts the promised behaviour, so it fails today
 * and turns red once fixed, to be flipped to `it`. The plain `it` blocks are probes that held.
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { approvalHash } from "../../../src/desk/approval-hash.js";
import type { DecisionInput, UnitDraft } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import type { Unit } from "../../../src/desk/unit.js";
import { Harness, unitFixture } from "./helpers.js";

const WHO = { by: "maintainer", sub: "user_01A" };
const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"] as const;

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

function propose(n: number): Unit {
  const draft: Record<string, unknown> = { ...unitFixture(n), deps: [] };
  for (const key of OWNED_BY_STORE) delete draft[key];
  const result = store.propose(draft as UnitDraft, 50);
  if ("error" in result) throw new Error(result.error);
  return result.unit;
}

const publish = (u: Unit): DecisionInput => ({ kind: "publish", ...WHO, approved_hash: approvalHash(u) });
const withdraw = (note?: string): DecisionInput => ({
  kind: "withdraw",
  ...WHO,
  reason: "obsolete",
  ...(note === undefined ? {} : { note }),
});

function decidedId(result: ReturnType<SqliteDeskStore["decide"]>): string {
  if (!("decided" in result)) throw new Error(`expected a decision, got ${JSON.stringify(result)}`);
  return result.decision_id;
}

describe("A10 · two decisions on one unit in the same millisecond of the desk's clock", () => {
  // README: «409 already_decided con la última D- de la unidad». The record orders by (at, id) and
  // the id is random, so a publish and a withdraw in the same millisecond are ordered by chance.
  it.fails("fix-forward H3: already_decided names the withdraw, not the publish it followed", () => {
    const wrong: string[] = [];
    for (let n = 1; n <= 12; n++) {
      const unit = propose(n);
      decidedId(store.decide(unit.id, publish(unit)));
      const withdrawn = decidedId(store.decide(unit.id, withdraw()));
      const again = store.decide(unit.id, withdraw());
      if (!("error" in again) || again.error !== "already_decided" || again.decision_id !== withdrawn) {
        wrong.push(unit.id);
      }
      const record = store.decisions({ unit: unit.id }).decisions.map((d) => d.kind);
      if (record[0] !== "withdraw") wrong.push(`${unit.id} record ${record.join(",")}`);
    }
    expect(wrong).toEqual([]);
  });
});

describe("A12 · the README's «La nota tiene 2 KiB como mucho»", () => {
  it.fails("fix-forward H4: a 4 KiB note (2048 «é», two bytes each in UTF-8) is refused", () => {
    store.seed(unitFixture(1));
    const note = "é".repeat(2048);
    expect(Buffer.byteLength(note, "utf8")).toBe(4096);
    expect(() => store.decide("U-relief-0001", withdraw(note))).toThrow();
    expect(store.unit("U-relief-0001")?.state).toBe("open");
  });
});

describe("A3 · the state machine around withdraw (held)", () => {
  it("withdraw twice: one decision, and the second is already_decided naming the first", () => {
    store.seed(unitFixture(1));
    const first = decidedId(store.decide("U-relief-0001", withdraw()));
    h.clock.advance(1);
    expect(store.decide("U-relief-0001", withdraw())).toEqual({ error: "already_decided", decision_id: first });
    expect(store.decisions({}).decisions).toHaveLength(1);
  });

  it.each(["proposed", "accepted", "merged"] as const)("a %s unit is wrong_state and writes nothing", (state) => {
    const unit = unitFixture(1);
    store.seed({ ...unit, ...(state === "proposed" ? { approval: null } : {}), state });
    expect(store.decide(unit.id, withdraw())).toEqual({ error: "wrong_state", state });
    expect(store.decisions({}).decisions).toEqual([]);
  });

  it("a withdrawn unit with no decision on record (store.withdraw from code) is wrong_state, not a 500", () => {
    store.seed(unitFixture(1));
    expect(store.withdraw("U-relief-0001")).toBe(true);
    expect(store.decide("U-relief-0001", withdraw())).toEqual({ error: "wrong_state", state: "withdrawn" });
  });

  it("needs_review is withdrawn, and the decision record says by whom with the reason", () => {
    store.seed({ ...unitFixture(1), state: "needs_review" });
    expect(store.decide("U-relief-0001", withdraw())).toMatchObject({ decided: true, state: "withdrawn" });
    expect(store.decisions({}).decisions.map((d) => [d.kind, d.by, d.reason])).toEqual([
      ["withdraw", "maintainer", "obsolete"],
    ]);
    const raw = new DatabaseSync(h.path);
    const live = raw.prepare("SELECT COUNT(*) AS n FROM leases WHERE status = 'live'").get() as { n: number };
    raw.close();
    expect(live.n).toBe(0);
  });
});
