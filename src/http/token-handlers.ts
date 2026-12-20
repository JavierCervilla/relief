/**
 * A person's token desk (RELE-85): list, mint and revoke the desk's tokens from the web. The routes
 * are session-only (`routes.ts`), so a bearer token, a `human` one included, never reaches these
 * handlers. The token goes out once, in the mint's answer; the store keeps only its sha256.
 */

import type { z } from "zod";

import { HashPrefixSchema, type TokenListing } from "../desk/store/token-store.js";
import { MintedTokenSchema, MintTokenRequestSchema, TokenListSchema } from "../desk/token-protocol.js";
import { failure, json, type Reply } from "./reply.js";
import type { HandlerContext } from "./route-types.js";

type MintedToken = { token: string; listing: TokenListing };

export function tokensHandler(ctx: HandlerContext): Reply {
  return json(200, { tokens: ctx.tokens.list() }, TokenListSchema);
}

export function mintTokenHandler(ctx: HandlerContext): Reply {
  const body = MintTokenRequestSchema.parse(ctx.body);
  if (isNamed(body) && !ctx.tokens.nameFits(body.handle)) return failure("bad_request", "a token's name has at most 30 characters");
  const minted = mintFor(ctx, body);
  if (minted === null) return failure("forbidden_scope", "a maintainer token is minted from a person's session");
  return json(201, minted, MintedTokenSchema);
}

/** The new token; a maintainer's (RELE-51) names the person whose session mints it. */
function mintFor(ctx: HandlerContext, body: z.infer<typeof MintTokenRequestSchema>): MintedToken | null {
  if (isNamed(body)) return ctx.tokens.mintNamed(body.scope, body.handle);
  if (body.scope === "reader") return ctx.tokens.mintListed("reader");
  if (body.scope !== "maintainer") return ctx.tokens.mintListed(body.scope, body.handle);
  const session = ctx.who.session;
  return session === null ? null : ctx.tokens.mintMaintainer(body.handle, session.sub);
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

type MintRequest = z.infer<typeof MintTokenRequestSchema>;

/** Minted with a generated handle (RELE-51): the name in the body is a label, not the identity. */
function isNamed(body: MintRequest): body is { scope: "agent" | "adversary" | "proposer"; handle: string } {
  return body.scope === "agent" || body.scope === "adversary" || body.scope === "proposer";
}
