/**
 * «Tokens» (RELE-85): what the mint form sends, and the list kept in step
 * with what the desk answered. The web decides nothing: the desk mints,
 * lists and revokes.
 */

import { HandleSchema } from "../../../src/desk/primitives.js";
import type { MintBody, TokenListing } from "../api/tokens.js";

export type Scope = MintBody["scope"];

/** The scopes a person mints here, in the order the form shows them. */
export const SCOPES: readonly Scope[] =
  ["agent", "adversary", "proposer", "maintainer", "issuer", "reader"];

export interface MintDraft {
  scope: Scope;
  handle: string;
}

/** The body to send, or null while the handle is not a Relevo name. */
export function bodyOf(draft: MintDraft): MintBody | null {
  if (draft.scope === "reader") return { scope: "reader" };
  const handle = HandleSchema.safeParse(draft.handle.trim());
  return handle.success ? { scope: draft.scope, handle: handle.data } : null;
}

/**
 * The list once a token is minted, or once one is revoked. A read may have
 * brought the minted token before its own answer: it is listed once.
 */
export function withMinted(
  list: readonly TokenListing[],
  minted: TokenListing,
): TokenListing[] {
  return [...withoutToken(list, minted.hash_prefix), minted];
}

export function withoutToken(
  list: readonly TokenListing[],
  prefix: string,
): TokenListing[] {
  return list.filter((t) => t.hash_prefix !== prefix);
}
