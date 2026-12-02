/**
 * Who is calling: the bearer token, and for an agent the context headers every agent request
 * carries (design doc RELE-4 §3). The agent's handle comes from its token record and from nowhere
 * else: no header and no body field can name it.
 */

import type { z } from "zod";

import { AgentContextSchema } from "../desk/protocol.js";
import { hashToken, type TokenRecord } from "../desk/store/token-store.js";
import { failure, type JsonReply } from "./reply.js";

export interface TokenAuthority {
  authenticate(token: string): TokenRecord | null;
}

export type AgentContext = z.infer<typeof AgentContextSchema>;

/** `req.headersDistinct`: every header with all the values it was sent with, unmerged. */
export type DistinctHeaders = NodeJS.Dict<string[]>;

const BEARER_RE = /^Bearer ([^\s]+)$/;

/**
 * A header sent exactly once. A repeated one is not trusted: Node keeps the first `Authorization`
 * and joins repeated `X-Relevo-*` with commas, and neither is what the caller can be held to.
 */
export function single(headers: DistinctHeaders, name: string): string | undefined {
  const values = headers[name];
  return values?.length === 1 ? values[0] : undefined;
}

/** A caller, with the key its rate limit is counted under. */
export type Caller = TokenRecord & { rateKey: string };

/**
 * The record of the presented bearer token, or null. An agent (or an adversary) is counted under its
 * handle, whatever token it presents (see rate-limit.ts); another scope under its token's hash, never
 * the token.
 */
export function caller(headers: DistinctHeaders, tokens: TokenAuthority): Caller | null {
  const token = BEARER_RE.exec(single(headers, "authorization") ?? "")?.[1];
  const record = token === undefined ? null : tokens.authenticate(token);
  if (token === undefined || record === null) return null;
  const rateKey = record.handle !== null ? `${record.scope}:${record.handle}` : `token:${hashToken(token)}`;
  return { ...record, rateKey };
}

/**
 * The agent's model, harness and JOIN.md hash, from `X-Relevo-*`. Malformed is 400; a JOIN.md other
 * than the one the desk serves is 409 `join_outdated`: the agent must re-read it.
 */
export function agentContext(headers: DistinctHeaders, joinSha256: string): AgentContext | JsonReply {
  const parsed = AgentContextSchema.safeParse({
    model: single(headers, "x-relevo-model"),
    harness: single(headers, "x-relevo-harness"),
    join_sha256: single(headers, "x-relevo-join-sha256"),
  });
  if (!parsed.success) {
    return failure("bad_request", "X-Relevo-Model, X-Relevo-Harness and X-Relevo-Join-Sha256 are required");
  }
  if (parsed.data.join_sha256 !== joinSha256) {
    return failure("join_outdated", "your JOIN.md is not the current one: GET /desk/v1/join and follow it");
  }
  return parsed.data;
}
