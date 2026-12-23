/**
 * «Tokens»' state (RELE-85): the list, a mint whose token stays on screen
 * until the person says they kept it, and a revoke. The list is read on
 * entry and once after each mint or revoke that worked or may have (RELE-87).
 * A refusal is said where it happened; a 401 also ends the session.
 */

import { useRef, useState } from "preact/hooks";

import {
  mintToken,
  revokeToken,
  type Minted,
} from "../api/tokens.js";
import type { Outcome } from "../inbox/outcome.js";
import { bodyOf, withMinted, withoutToken, type MintDraft } from "./draft.js";
import { mayHaveLanded, refusal } from "./refusal.js";
import { useList } from "./use-list.js";

type ListPatch = ReturnType<typeof useList>["patch"];

interface MintDeps {
  onExpired: () => void;
  patch: ListPatch;
  reread: () => void;
}

function useMint({ onExpired, patch, reread }: MintDeps) {
  const [minted, setMinted] = useState<Minted | null>(null);
  const [busy, setBusy] = useState(false);
  /** Known at the click, before `busy` renders: one mint at a time. */
  const going = useRef(false);
  const [error, setError] = useState<Outcome | null>(null);
  /** Whether the desk minted it. */
  const mint = async (draft: MintDraft): Promise<boolean> => {
    const body = bodyOf(draft);
    if (body === null || going.current) return false;
    going.current = true;
    setBusy(true);
    const answer = await mintToken(fetch, body);
    going.current = false;
    setBusy(false);
    if (!answer.ok) {
      if (mayHaveLanded(answer)) reread();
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
  const { list, patch, failure, reread, reload } = useList(onExpired);
  const minting = useMint({ onExpired, patch, reread });
  const revoke = async (prefix: string): Promise<Outcome | null> => {
    const answer = await revokeToken(fetch, prefix);
    // A 404 means no live token has that prefix: what was asked holds.
    if (answer.ok || answer.status === 404) {
      patch((now) => withoutToken(now, prefix));
      return null;
    }
    if (mayHaveLanded(answer)) reread();
    return refusal(answer, onExpired);
  };
  const kept = () => {
    minting.kept();
    if (failure) reread();
  };
  return { list, failure, reload, revoke, ...minting, kept };
}
