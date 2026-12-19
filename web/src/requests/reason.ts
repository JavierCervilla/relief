/**
 * The reason of a mark against the desk's own rule (RELE-71): required,
 * and checked with the schema the desk applies, before sending.
 */

import {
  FeatureRequestDecisionBodySchema,
} from "../../../src/desk/feature-request-protocol.js";

const REASON = FeatureRequestDecisionBodySchema.shape.reason;

/** Null when the desk takes the reason; a blank one is `empty`. */
export function reasonProblem(reason: string): "empty" | "invalid" | null {
  if (reason.trim() === "") return "empty";
  return REASON.safeParse(reason).success ? null : "invalid";
}
