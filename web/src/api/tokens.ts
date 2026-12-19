/**
 * The desk's token routes «Tokens» calls (RELE-85): the list, a mint and a
 * revoke. Typed by the desk's own schemas, as in `client.ts`. A minted
 * token is in the mint's answer only: nothing here keeps it.
 */

import type { z } from "zod";

import {
  MintedTokenSchema,
  TokenListSchema,
  type MintTokenRequestSchema,
} from "../../../src/desk/token-protocol.js";
import { call, type Fetch, type Result } from "./call.js";

export type TokenList = z.infer<typeof TokenListSchema>;
export type TokenListing = TokenList["tokens"][number];
export type MintBody = z.infer<typeof MintTokenRequestSchema>;
export type Minted = z.infer<typeof MintedTokenSchema>;

const TOKENS = "/desk/v1/tokens";

export function getTokens(fetchFn: Fetch): Promise<Result<TokenList>> {
  return call(fetchFn, { method: "GET", path: TOKENS }, TokenListSchema);
}

export function mintToken(
  fetchFn: Fetch,
  body: MintBody,
): Promise<Result<Minted>> {
  const req = { method: "POST", path: TOKENS, body } as const;
  return call(fetchFn, req, MintedTokenSchema);
}

/** `prefix` is the 8 hex of the hash the list shows. */
export function revokeToken(
  fetchFn: Fetch,
  prefix: string,
): Promise<Result<undefined>> {
  const path = `${TOKENS}/${encodeURIComponent(prefix)}`;
  return call(fetchFn, { method: "DELETE", path }, null);
}
