/**
 * The reject sheet's state, kept by the open unit (RELE-44, H3): the
 * reason and the note survive closing the sheet and any refusal, and only
 * a decision that leaves the unit ends them. A refusal is kept to say it
 * inside the sheet.
 */

import { useState } from "preact/hooks";

import type { Outcome } from "./outcome.js";
import type { RejectReason } from "./reasons.js";
import type { Choice } from "./use-decision.js";

export interface Draft {
  reason: RejectReason | null;
  note: string;
}

type Send = (choice: Choice) => Promise<Outcome | null>;

const EMPTY: Draft = { reason: null, note: "" };
const ends = (out: Outcome) => out.effect === "leave" || out.effect === "expire";

export function useReject(send: Send) {
  const [open, setOpen] = useState(false);
  const [draft, keep] = useState<Draft>(EMPTY);
  const [error, setError] = useState<Outcome | null>(null);
  const setDraft = (next: Draft) => {
    keep(next);
    setError(null);
  };
  const confirm = async () => {
    if (draft.reason === null) return;
    setError(null);
    const choice: Choice =
      { kind: "reject", reason: draft.reason, note: draft.note };
    const out = await send(choice);
    if (out !== null && !ends(out)) setError(out);
  };
  return { open, setOpen, draft, setDraft, error, confirm };
}
