/** A decision note as the record keeps it: at most `MAX_DECISION_NOTE` bytes of UTF-8, the README's 2 KiB. */

import { DecisionSchema, MAX_DECISION_NOTE } from "../protocol.js";

const UTF8 = new TextEncoder();

export const noteFits = (note?: string | null): boolean => note == null || UTF8.encode(note).length <= MAX_DECISION_NOTE;

export const StoredNoteSchema = DecisionSchema.shape.note.unwrap().refine(noteFits, "more than 2 KiB in UTF-8").nullable();
