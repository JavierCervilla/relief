/**
 * Red test of a Relevo desk unit, from the adversarial pass on RELE-23 (A3): intake refuses a dep
 * that is not a unit, because a unit opens only once its deps are merged, but it took one that a
 * person had already rejected or withdrawn. That one never merges, so once published the new unit
 * stayed in `approved` for good.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { approvalHash } from "../../src/desk/approval-hash.js";
import { intake } from "../../src/desk/intake.js";
import type { Unit } from "../../src/desk/unit.js";
import { proposal, world, type World } from "./intake-fakes.js";

const PERSON = { by: "Maintainer", sub: "user_01A" };

let w: World;
beforeEach(() => {
  w = world();
});
afterEach(() => w.store.close());

async function proposed(): Promise<Unit> {
  const result = await intake(proposal(), w);
  const unit = result.accepted ? w.store.unit(result.response.id) : null;
  if (unit === null) throw new Error("expected a stored proposal");
  return unit;
}

/** What intake answers to a proposal that depends on `dep`: `accepted`, or the reason it was refused. */
async function dependingOn(dep: Unit): Promise<string> {
  const result = await intake({ ...proposal(), deps: [dep.id] }, w);
  return result.accepted ? "accepted" : result.reason;
}

describe("A3 · a dep that can never merge", () => {
  it("is refused when a person already took it out", async () => {
    const dep = await proposed();
    w.store.decide(dep.id, { kind: "reject", ...PERSON, approved_hash: approvalHash(dep), reason: "not_wanted" });
    expect(w.store.unit(dep.id)?.state).toBe("withdrawn");
    expect(await dependingOn(dep)).toBe("invalid_unit");
  });

  it("is taken while its dep can still merge", async () => {
    expect(await dependingOn(await proposed())).toBe("accepted");
  });
});
