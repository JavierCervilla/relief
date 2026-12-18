/**
 * Adversarial pass on RELE-23 (PR #55, qa-adversario, round 2). The promise attacked: the README takes
 * «Proponer unidades por la API» and its RELE-27 H4 limit («una que no existe nunca llega a `merged`, y
 * la unidad publicada se queda en `approved`») out of «Qué no hay todavía», because intake now refuses
 * a dep that is not a unit with `invalid_unit`. The same symptom still comes from a dep that IS a unit
 * but can never merge: one a person rejected or withdrew. Each case passes if the code avoids the
 * stuck unit OR the README's «Qué no hay todavía» still names the `deps` limit; `it.fails` marks it as
 * an open hardening finding, so it turns red when either side is fixed.
 */

import { readFileSync } from "node:fs";

import { afterEach, beforeEach, expect, it } from "vitest";

import { approvalHash } from "../../../../src/desk/approval-hash.js";
import { intake } from "../../../../src/desk/intake.js";
import type { Unit } from "../../../../src/desk/unit.js";
import { proposal, world, type World } from "../../../desk/intake-fakes.js";

let w: World;
beforeEach(() => {
  w = world();
});
afterEach(() => w.store.close());

const person = { by: "Maintainer", sub: "user_01A" };

/** Whether the README's «Qué no hay todavía» says anything about `deps`. */
function readmeNamesDepsLimit(): boolean {
  const readme = readFileSync("README.md", "utf8");
  const start = readme.indexOf("## Qué no hay todavía");
  const end = readme.indexOf("\n## ", start + 1);
  return /`deps`/.test(readme.slice(start, end));
}

async function proposed(deps: string[] = []): Promise<Unit> {
  const result = await intake({ ...proposal(), deps }, w);
  if (!result.accepted) throw new Error(`intake refused: ${result.reason}`);
  const unit = w.store.unit(result.response.id);
  if (unit === null) throw new Error("the accepted unit was not stored");
  return unit;
}

function reject(unit: Unit): void {
  const decided = w.store.decide(unit.id, { kind: "reject", ...person, approved_hash: approvalHash(unit), reason: "not_wanted" });
  expect(decided).toMatchObject({ decided: true, state: "withdrawn" });
}

it.fails("a proposal whose dep a person already rejected is refused, or the README keeps the deps limit (A3)", async () => {
  const dep = await proposed();
  reject(dep);
  const result = await intake({ ...proposal(), deps: [dep.id] }, w);
  const refused = !result.accepted && result.reason === "invalid_unit";
  expect(refused || readmeNamesDepsLimit(), `intake answered ${result.accepted ? "201" : result.reason}`).toBe(true);
});

it.fails("a published unit whose dep is rejected afterwards does not sit in approved for good, or the README says so (A3)", async () => {
  const dep = await proposed();
  const unit = await proposed([dep.id]);
  const published = w.store.publish(unit.id, { ...person, approved_hash: approvalHash(unit) });
  expect(published).toEqual({ published: true, state: "approved" });
  reject(dep);
  const state = w.store.unit(unit.id)?.state;
  expect(state !== "approved" || readmeNamesDepsLimit(), `unit ${unit.id} is ${state}, its only dep withdrawn`).toBe(true);
});
