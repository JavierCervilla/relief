/** The chore lane's fixtures (RELE-82): a unit fixture turned into a chore. */

import type { Unit } from "../../src/desk/unit.js";

export const CRITERIA = ["README names the chore lane", "no import of src/desk from web/"];

/** A unit with no red test and criteria in its spec. */
export function choreOf(unit: Unit): Unit {
  return { ...unit, kind: "chore", red_test: null, spec: { ...unit.spec, criteria: [...CRITERIA] } };
}
