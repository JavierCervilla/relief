/** Why a person rejects a proposal: the desk's closed codes (RELE-40). */

import type { z } from "zod";

import { RejectReasonSchema } from "../../../src/desk/protocol.js";
import type { MessageKey } from "../i18n/i18n.js";

export type RejectReason = z.infer<typeof RejectReasonSchema>;

export const REJECT_REASONS: readonly RejectReason[] =
  RejectReasonSchema.options;

/** The gloss a person reads next to the code. */
export function reasonKey(reason: RejectReason): MessageKey {
  return `reason.${reason}`;
}
