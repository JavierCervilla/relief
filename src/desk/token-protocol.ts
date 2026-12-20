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
 * name of the person who mints it.
 */
export const MintTokenRequestSchema = z.discriminatedUnion("scope", [
  z.object({ scope: z.enum(["agent", "adversary", "proposer", "maintainer"]), handle: HandleSchema }).strict(),
  z.object({ scope: z.literal("reader") }).strict(),
]);

/** A token as the list shows it: never the token, of its sha256 only the first 8 hex. */
export const TokenListingSchema = z
  .object({
    hash_prefix: z.string().regex(/^[0-9a-f]{8}$/),
    scope: z.enum(["agent", "reader", "human", "adversary", "proposer", "maintainer"]),
    handle: HandleSchema.nullable(),
    created_at: Timestamp,
  })
  .strict();

export const TokenListSchema = z.object({ tokens: z.array(TokenListingSchema) }).strict();

/** The minted token, shown in this answer and never again, with the row the list will show. */
export const MintedTokenSchema = z.object({ token: TokenFormatSchema, listing: TokenListingSchema }).strict();
