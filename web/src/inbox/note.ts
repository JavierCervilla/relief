/**
 * A reject note against the desk's own rule (RELE-44, H3): the web checks
 * it with the schema the desk applies, before sending, and says which part
 * the desk would refuse.
 */

import { RejectRequestSchema } from "../../../src/desk/decide-protocol.js";
import {
  hasHiddenCodepoint,
  looksLikeCredential,
} from "../../../src/desk/primitives.js";

export type NoteProblem =
  | { kind: "hidden"; codepoint: string; at: number; before: string }
  | { kind: "credential" }
  | { kind: "other" };

const NOTE = RejectRequestSchema.shape.note;
/** How much of the note before an invisible character the person sees. */
const CONTEXT = 16;

function hidden(note: string): NoteProblem | null {
  const chars = [...note];
  const i = chars.findIndex((ch) => hasHiddenCodepoint(ch));
  if (i < 0) return null;
  const hex = (chars[i]?.codePointAt(0) ?? 0).toString(16).toUpperCase();
  const before = chars.slice(Math.max(0, i - CONTEXT), i).join("");
  return { kind: "hidden", codepoint: `U+${hex.padStart(4, "0")}`, at: i + 1,
    before };
}

/** Null when the desk takes the note; a blank note is not sent at all. */
export function noteProblem(note: string): NoteProblem | null {
  if (note.trim() === "" || NOTE.safeParse(note).success) return null;
  const found = hidden(note);
  if (found !== null) return found;
  return looksLikeCredential(note) ? { kind: "credential" } : { kind: "other" };
}
