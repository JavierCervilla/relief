/** The chore lane's fixtures (RELE-82): a unit fixture turned into a chore. */

import { adversarialFor, type Unit } from "../../src/desk/unit.js";

export const CRITERIA = ["README names the chore lane", "no import of src/desk from web/"];

/** A unit with no red test, criteria in its spec, and no adversarial pass. */
export function choreOf(unit: Unit): Unit {
  const acceptance = { ...unit.acceptance, adversarial: adversarialFor("chore") };
  return { ...unit, kind: "chore", red_test: null, spec: { ...unit.spec, criteria: [...CRITERIA] }, acceptance };
}
