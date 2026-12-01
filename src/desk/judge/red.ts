/** A red rung of the judge: the REJECTED reason, and a line in the desk's own words. */

import type { REJECTED_REASONS } from "../protocol.js";

export interface Red {
  reason: (typeof REJECTED_REASONS)[number];
  detail: string;
}
