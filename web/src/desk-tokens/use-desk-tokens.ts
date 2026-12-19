/**
 * «Tokens»' state (RELE-85): the list read once, a mint whose token stays
 * on screen until the person says they kept it, and a revoke. A refusal
 * is said where it happened; a 401 ends the session. A failed mint or
 * revoke reads the list again (RELE-86): the desk may hold what the
 * screen missed.
 */

import { useCallback, useEffect, useState } from "preact/hooks";

import type { Result } from "../api/call.js";
import {
  getTokens,
  mintToken,
  revokeToken,
  type Minted,
  type TokenListing,
} from "../api/tokens.js";
import { failed, type Outcome } from "../inbox/outcome.js";
import { bodyOf, withMinted, withoutToken, type MintDraft } from "./draft.js";

type Failure = Extract<Result<unknown>, { ok: false }>;

/** The outcome of a failed answer, or null once it ended the session. */
function refusal(answer: Failure, onExpired: () => void): Outcome | null {
  if (answer.status !== 401) return failed(answer);
  onExpired();
  return null;
}

function useList(onExpired: () => void) {
  const [list, setList] = useState<TokenListing[] | null>(null);
  const [failure, setFailure] = useState<Outcome | null>(null);
  const reload = useCallback(() => {
    void getTokens(fetch).then((answer) => {
      if (!answer.ok) return setFailure(refusal(answer, onExpired));
      setFailure(null);
      setList(answer.data.tokens);
    });
  }, [onExpired]);
  useEffect(reload, [reload]);
  return { list, setList, failure, reload };
}

type SetList = ReturnType<typeof useList>["setList"];

interface MintDeps {
  onExpired: () => void;
  setList: SetList;
  reload: () => void;
}

function useMint({ onExpired, setList, reload }: MintDeps) {
  const [minted, setMinted] = useState<Minted | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Outcome | null>(null);
  /** Whether the desk minted it. */
  const mint = async (draft: MintDraft): Promise<boolean> => {
    const body = bodyOf(draft);
    if (body === null) return false;
    setBusy(true);
    const answer = await mintToken(fetch, body);
    setBusy(false);
    if (!answer.ok) {
      // The desk may have minted it before the answer was lost.
      if (answer.status !== 401) reload();
      setError(refusal(answer, onExpired));
      return false;
    }
    setError(null);
    setMinted(answer.data);
    setList((now) => withMinted(now ?? [], answer.data.listing));
    return true;
  };
  return { minted, kept: () => setMinted(null), busy, error, mint };
}

export function useDeskTokens(onExpired: () => void) {
  const { list, setList, failure, reload } = useList(onExpired);
  const minting = useMint({ onExpired, setList, reload });
  const revoke = async (prefix: string): Promise<Outcome | null> => {
    const answer = await revokeToken(fetch, prefix);
    // A 404 means no live token has that prefix: what was asked holds.
    const gone = answer.ok || answer.status === 404;
    if (gone) setList((now) => withoutToken(now ?? [], prefix));
    if (answer.ok) return null;
    if (answer.status !== 401) reload();
    return gone ? null : refusal(answer, onExpired);
  };
  return { list, failure, reload, revoke, ...minting };
}
