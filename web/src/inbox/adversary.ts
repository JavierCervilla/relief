/**
 * What the facts card says about J6 (RELE-82, RELE-84): the adversary's
 * minutes, or that a chore gets no adversarial pass.
 */

import type { UnitView } from "../api/units.js";
import type { MessageKey } from "../i18n/i18n.js";

type Adversarial = UnitView["acceptance"]["adversarial"];

/** The message key and its variables for the adversary's fact. */
export function adversaryFact(
  adversarial: Adversarial,
): { key: MessageKey; vars: Record<string, number> } {
  if (!adversarial.required) return { key: "facts.notRun", vars: {} };
  return { key: "facts.minutes", vars: { n: adversarial.timebox_min } };
}
