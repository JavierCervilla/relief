/**
 * Red test of a Relevo desk unit. It was an open `it.fails` finding in `tests/desk/store/decisions.adversarial.test.ts`,
 * taken out of main so the desk could take it as a unit; it passes the day the fix lands, and then
 * stays as a gate.
 */


import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { approvalHash } from "../../../src/desk/approval-hash.js";
import type { UnitDraft } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import type { Unit } from "../../../src/desk/unit.js";
import { Harness, unitFixture } from "./helpers.js";

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"] as const;

function propose(): Unit {
  const draft: Record<string, unknown> = { ...unitFixture(1), deps: [] };
  for (const key of OWNED_BY_STORE) delete draft[key];
  const result = store.propose(draft as UnitDraft, 500);
  if ("error" in result) throw new Error(result.error);
  return result.unit;
}

describe("hardening (fix-forward)", () => {
  // The README promises «su nota (2 KiB como mucho)»; the limit counts UTF-16 units, not bytes.
  it("a note of more than 2 KiB is refused, whatever its alphabet", () => {
    const unit = propose();
    const note = "€".repeat(2048);
    expect(Buffer.byteLength(note)).toBe(6 * 1024);
    expect(() => store.publish(unit.id, { by: "maintainer", sub: "user_01A", approved_hash: approvalHash(unit), note })).toThrow();
  });

});
