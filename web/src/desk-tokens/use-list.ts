/**
 * «Tokens»' list (RELE-85): read on entry and once after each change, so
 * it always ends as the desk has it (RELE-87).
 */

import { useCallback, useEffect, useRef, useState } from "preact/hooks";

import { getTokens, type TokenListing } from "../api/tokens.js";
import type { Outcome } from "../inbox/outcome.js";
import { refusal, waitOf } from "./refusal.js";

/** How many times the read after a change waits out a 429 (RELE-90). */
const PATIENCE = 3;

type Patch = (now: TokenListing[]) => TokenListing[];

interface ReadDeps {
  onExpired: () => void;
  land: (tokens: TokenListing[]) => void;
  refuse: (why: Outcome) => void;
}

/**
 * Reads the list; only the latest read may land (RELE-86 R1). With
 * `patience`, a 429 is waited out: the change before it is not to blame.
 */
function useRead({ onExpired, land, refuse }: ReadDeps) {
  const latest = useRef(0);
  const read = useCallback(async (patience: number) => {
    const mine = ++latest.current;
    const answer = await getTokens(fetch);
    if (mine !== latest.current) return;
    if (answer.ok) return land(answer.data.tokens);
    const wait = waitOf(answer, patience);
    if (wait === null) return refuse(refusal(answer, onExpired));
    setTimeout(() => {
      if (mine === latest.current) void read(patience - 1);
    }, wait);
  }, [onExpired, land, refuse]);
  useEffect(() => {
    void read(0);
    return () => void ++latest.current;
  }, [read]);
  return read;
}

/**
 * A patch shows at once what the person just did and reads again, discarding
 * any read on its way. A list not read yet stays unread, since patching it
 * would show a part of the tokens as if it were all.
 */
export function useList(onExpired: () => void) {
  const [list, setList] = useState<TokenListing[] | null>(null);
  const [failure, setFailure] = useState<Outcome | null>(null);
  const land = useCallback((tokens: TokenListing[]) => {
    setFailure(null);
    setList(tokens);
  }, []);
  const read = useRead({ onExpired, land, refuse: setFailure });
  const reread = () => void read(PATIENCE);
  const patch = (change: Patch) => {
    setList((now) => now && change(now));
    reread();
  };
  return { list, patch, failure, reread, reload: () => void read(0) };
}
