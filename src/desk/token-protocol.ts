/**
 * A person's token desk on the web (RELE-85): `GET /desk/v1/tokens`, `POST /desk/v1/tokens` and
 * `DELETE /desk/v1/tokens/:id`. Only a person's session reaches them, never a bearer token, so a
 * leaked token cannot mint others. A `human` token is not minted here: it names nobody and decides
 * nothing (`desk-token` still mints one for the operator's scripts).
 */

import { z } from "zod";

import { HandleSchema, Timestamp, TokenFormatSchema } from "./primitives.js";

/**
 * The web mints every agent's scope and read-only. An agent, adversary, proposer or maintainer token
 * names its Relevo handle; a reader token names nobody. A maintainer (RELE-51) decides units in the
 * name of the person who mints it, and so does an issuer, which issues short-lived agent tokens.
 */
export const MintTokenRequestSchema = z.discriminatedUnion("scope", [
  z.object({ scope: z.enum(["agent", "adversary", "proposer", "maintainer", "issuer"]), handle: HandleSchema }).strict(),
  z.object({ scope: z.literal("reader") }).strict(),
]);

/** A token as the list shows it: never the token, of its sha256 only the first 8 hex. */
export const TokenListingSchema = z
  .object({
    hash_prefix: z.string().regex(/^[0-9a-f]{8}$/),
    scope: z.enum(["agent", "reader", "human", "adversary", "proposer", "maintainer", "issuer"]),
    handle: HandleSchema.nullable(),
    created_at: Timestamp,
  })
  .strict();

export const TokenListSchema = z.object({ tokens: z.array(TokenListingSchema) }).strict();

/** The minted token, shown in this answer and never again, with the row the list will show. */
export const MintedTokenSchema = z.object({ token: TokenFormatSchema, listing: TokenListingSchema }).strict();

/**
 * `POST /desk/v1/tokens/issue` (RELE-51): an issuer token asks for a short-lived agent, adversary or
 * proposer token. `name` is a label of at most 30 characters; the desk generates the handle from it.
 */
export const IssueTokenRequestSchema = z
  .object({
    scope: z.enum(["agent", "adversary", "proposer"]),
    name: HandleSchema.refine((n) => n.length <= 30, "a name has at most 30 characters"),
  })
  .strict();

/** The issued token, shown in this answer and never again, its generated handle and its end. */
export const IssuedTokenSchema = z
  .object({ token: TokenFormatSchema, scope: z.enum(["agent", "adversary", "proposer"]), handle: HandleSchema, expires_at: Timestamp })
  .strict();
