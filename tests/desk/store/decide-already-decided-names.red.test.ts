/**
 * Red test of a Relevo desk unit. It was an open `it.fails` finding in `tests/desk/store/decide.adversarial.r3.test.ts`,
 * taken out of main so the desk could take it as a unit; it passes the day the fix lands, and then
 * stays as a gate.
 */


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
  it("fix-forward H3: already_decided names the withdraw, not the publish it followed", () => {
    const wrong: string[] = [];
    for (let n = 1; n <= 40; n++) {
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
    // A boolean, so the failure reads the same on every run whichever units the chance picked.
    expect(wrong.length === 0).toBe(true);
  });
});

