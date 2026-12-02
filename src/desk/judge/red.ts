/** A red rung of the judge: the REJECTED reason, and a line in the desk's own words. */

import type { FAULT_REASONS, REJECTED_REASONS } from "../protocol.js";

export interface Red {
  reason: (typeof REJECTED_REASONS)[number];
  detail: string;
}

/** A rung the desk could not judge for a cause outside the agent's code: FAULT, never counted against it. */
export interface Fault {
  fault: (typeof FAULT_REASONS)[number];
  detail: string;
}

/** What J4 or J5 says on one pass: passed, still waiting for CI, REJECTED or FAULT. */
export type LaterOutcome = "pass" | "pending" | Red | Fault;

/** Every FAULT detail starts the same way, so the agent knows at once it was not its code. */
export const fault = (reason: Fault["fault"], why: string): Fault => ({ fault: reason, detail: `not your code: ${why}` });
