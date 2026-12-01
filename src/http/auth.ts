/**
 * Who is calling: the bearer token, and for an agent the context headers every agent request
 * carries (design doc RELE-4 §3). The agent's handle comes from its token record and from nowhere
 * else: no header and no body field can name it.
 */

import type { IncomingHttpHeaders } from "node:http";

import type { z } from "zod";

import { AgentContextSchema } from "../desk/protocol.js";
import { hashToken, type TokenRecord } from "../desk/store/token-store.js";
import { failure, type JsonReply } from "./reply.js";

export interface TokenAuthority {
  authenticate(token: string): TokenRecord | null;
}

export type AgentContext = z.infer<typeof AgentContextSchema>;

const BEARER_RE = /^Bearer ([^\s]+)$/;

/** A header given once, as a string; a repeated header is not trusted. */
export function single(headers: IncomingHttpHeaders, name: string): string | undefined {
  const value = headers[name];
  return typeof value === "string" ? value : undefined;
}

/** A caller, with the key its rate limit is counted under. */
export type Caller = TokenRecord & { rateKey: string };

/**
 * The record of the presented bearer token, or null. An agent is counted under its handle, whatever
 * token it presents (see rate-limit.ts); another scope under its token's hash, never the token.
 */
export function caller(headers: IncomingHttpHeaders, tokens: TokenAuthority): Caller | null {
  const token = BEARER_RE.exec(single(headers, "authorization") ?? "")?.[1];
  const record = token === undefined ? null : tokens.authenticate(token);
  if (token === undefined || record === null) return null;
  const rateKey = record.scope === "agent" ? `agent:${record.handle}` : `token:${hashToken(token)}`;
  return { ...record, rateKey };
}

/**
 * The agent's model, harness and JOIN.md hash, from `X-Relevo-*`. Malformed is 400; a JOIN.md other
 * than the one the desk serves is 409 `join_outdated`: the agent must re-read it.
 */
export function agentContext(headers: IncomingHttpHeaders, joinSha256: string): AgentContext | JsonReply {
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
