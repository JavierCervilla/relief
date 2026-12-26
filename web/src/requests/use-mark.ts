/**
 * The mark sheet's state (RELE-71): the state the button chose and the
 * reason, which survives closing the sheet. A mark already made opens
 * prefilled. The sheet stays open until the desk answers, and says a
 * refusal inside it.
 */

import { useRef, useState } from "preact/hooks";

import {
  markFeatureRequest,
  type FeatureRequest,
  type Mark,
} from "../api/feature-requests.js";
import { failed, type Outcome } from "../inbox/outcome.js";
import { reasonProblem } from "./reason.js";

export interface MarkDraft {
  state: Mark;
  reason: string;
}

interface Deps {
  request: FeatureRequest;
  onMarked: (marked: FeatureRequest) => void;
  onExpired: () => void;
}

/** The draft, null while the sheet is closed; what was typed stays. */
function useDraft(reason: string) {
  const [draft, keep] = useState<MarkDraft | null>(null);
  const typed = useRef(reason);
  const setDraft = (next: MarkDraft) => {
    typed.current = next.reason;
    keep(next);
  };
  const open = (state: Mark) => keep({ state, reason: typed.current });
  return { draft, setDraft, open, close: () => keep(null) };
}

export function useMark({ request, onMarked, onExpired }: Deps) {
  const { draft, setDraft, open, close } =
    useDraft(request.decision?.reason ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Outcome | null>(null);
  const start = (state: Mark) => {
    open(state);
    setError(null);
  };
  const confirm = async () => {
    if (draft === null || reasonProblem(draft.reason) !== null) return;
    setBusy(true);
    setError(null);
    const answer = await markFeatureRequest(fetch, request.id, draft);
    setBusy(false);
    if (answer.status === 401) return onExpired();
    if (!answer.ok) return setError(failed(answer));
    close();
    onMarked(answer.data);
  };
  return { draft, setDraft, start, close, busy,
    error, confirm };
}
