/**
 * «Tokens»' state (RELE-85): the list read once, a mint whose token stays
 * on screen until the person says they kept it, and a revoke. A refusal
 * is said where it happened; a 401 ends the session. A failed mint or
 * revoke reads the list again (RELE-86): the desk may hold what the
 * screen missed.
 */

import { useCallback, useEffect, useRef, useState } from "preact/hooks";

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

type Patch = (now: TokenListing[]) => TokenListing[];

/**
 * Only the latest read may land (RELE-86 R1). A patch shows at once what the
 * person just did and reads again, discarding any read on its way: the list
 * always ends as the desk has it (RELE-87). A list not read yet stays unread,
 * since patching it would show a part of the tokens as if it were all.
 */
function useList(onExpired: () => void) {
  const [list, setList] = useState<TokenListing[] | null>(null);
  const [failure, setFailure] = useState<Outcome | null>(null);
  const latest = useRef(0);
  const reload = useCallback(() => {
    const mine = ++latest.current;
    void getTokens(fetch).then((answer) => {
      if (mine !== latest.current) return;
      if (!answer.ok) return setFailure(refusal(answer, onExpired));
      setFailure(null);
      setList(answer.data.tokens);
    });
  }, [onExpired]);
  useEffect(reload, [reload]);
  const patch = (change: Patch) => {
    setList((now) => now && change(now));
    reload();
  };
  return { list, patch, failure, reload };
}

type ListPatch = ReturnType<typeof useList>["patch"];

interface MintDeps {
  onExpired: () => void;
  patch: ListPatch;
  reload: () => void;
}

function useMint({ onExpired, patch, reload }: MintDeps) {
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
    patch((now) => withMinted(now, answer.data.listing));
    return true;
  };
  return { minted, kept: () => setMinted(null), busy, error, mint };
}

export function useDeskTokens(onExpired: () => void) {
  const { list, patch, failure, reload } = useList(onExpired);
  const minting = useMint({ onExpired, patch, reload });
  const revoke = async (prefix: string): Promise<Outcome | null> => {
    const answer = await revokeToken(fetch, prefix);
    // A 404 means no live token has that prefix: what was asked holds.
    const gone = answer.ok || answer.status === 404;
    if (gone) patch((now) => withoutToken(now, prefix));
    if (answer.ok) return null;
    if (answer.status !== 401) reload();
    return gone ? null : refusal(answer, onExpired);
  };
  return { list, failure, reload, revoke, ...minting };
}
