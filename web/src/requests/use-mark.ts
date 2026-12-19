/**
 * The mark sheet's state (RELE-71): the state the button chose and the
 * reason. A mark already made opens prefilled. The sheet stays open until
 * the desk answers, and says a refusal inside it.
 */

import { useState } from "preact/hooks";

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

export function useMark({ request, onMarked, onExpired }: Deps) {
  const [draft, keep] = useState<MarkDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Outcome | null>(null);
  const start = (state: Mark) => {
    keep({ state, reason: request.decision?.reason ?? "" });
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
    keep(null);
    onMarked(answer.data);
  };
  return { draft, setDraft: keep, start, close: () => keep(null), busy,
    error, confirm };
}
