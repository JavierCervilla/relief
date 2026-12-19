/**
 * A person's token desk (RELE-85): list, mint and revoke the desk's tokens from the web. The routes
 * are session-only (`routes.ts`), so a bearer token, a `human` one included, never reaches these
 * handlers. The token goes out once, in the mint's answer; the store keeps only its sha256.
 */

import { HashPrefixSchema } from "../desk/store/token-store.js";
import { MintedTokenSchema, MintTokenRequestSchema, TokenListSchema } from "../desk/token-protocol.js";
import { failure, json, type Reply } from "./reply.js";
import type { HandlerContext } from "./route-types.js";

export function tokensHandler(ctx: HandlerContext): Reply {
  return json(200, { tokens: ctx.tokens.list() }, TokenListSchema);
}

export function mintTokenHandler(ctx: HandlerContext): Reply {
  const body = MintTokenRequestSchema.parse(ctx.body);
  const minted = body.scope === "reader" ? ctx.tokens.mintListed("reader") : ctx.tokens.mintListed(body.scope, body.handle);
  return json(201, minted, MintedTokenSchema);
}

/** The `:id` is a hash prefix from the list; nothing is revoked unless it names exactly one token. */
export function revokeTokenHandler(ctx: HandlerContext): Reply {
  const prefix = HashPrefixSchema.safeParse(ctx.param);
  if (!prefix.success) return failure("bad_request", "the id is the hash prefix the list shows");
  const result = ctx.tokens.revokeByHashPrefix(prefix.data);
  if (result === "none") return failure("not_found", "no token with that hash prefix");
  if (result === "ambiguous") return failure("bad_request", "that prefix names more than one token: give more of the hash");
  return { kind: "empty", status: 204, headers: {} };
}
