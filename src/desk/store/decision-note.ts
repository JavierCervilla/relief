/**
 * A person's note on a decision as the store writes it: the record's cap (`MAX_DECISION_NOTE`) counted
 * in bytes of UTF-8, as the README promises, not in UTF-16 code units, so no alphabet stores more.
 */

import { DecisionSchema, MAX_DECISION_NOTE } from "../protocol.js";

const UTF8 = new TextEncoder();

export const StoredNoteSchema = DecisionSchema.shape.note
  .unwrap()
  .refine((s) => UTF8.encode(s).length <= MAX_DECISION_NOTE, "more than 2 KiB in UTF-8")
  .nullable();
