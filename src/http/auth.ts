/**
 * Who is calling: the bearer token or a person's session cookie (RELE-38), and for an agent the
 * context headers every agent request carries (design doc RELE-4 §3). The agent's handle comes from
 * its token record and from nowhere else: no header and no body field can name it.
 */

import type { z } from "zod";

import { AgentContextSchema } from "../desk/protocol.js";
import type { Session, SessionAuthority } from "../desk/store/session-store.js";
import {
  hashToken,
  type IssuedScope,
  type IssuedToken,
  type TokenListing,
  type TokenRecord,
  type TokenScope,
} from "../desk/store/token-store.js";
import { failure, type JsonReply } from "./reply.js";

/** The desk's bearer tokens: who a token is, and the person's token desk on the web (RELE-85). */
export interface TokenAuthority {
  authenticate(token: string): TokenRecord | null;
  mintNamed(scope: "agent" | "adversary" | "proposer", name: string, sub?: string): { token: string; listing: TokenListing };
  sameAccount(a: string, b: string): boolean;
  accountHandles(handle: string): string[];
  nameFits(name: string): boolean;
  mintListed(scope: TokenScope, handle?: string): { token: string; listing: TokenListing };
  mintMaintainer(handle: string, sub: string): { token: string; listing: TokenListing };
  mintIssuer(handle: string, sub: string): { token: string; listing: TokenListing };
  issue(issuerHash: string, scope: IssuedScope, name: string): IssuedToken | null;
  list(): TokenListing[];
  revokeByHashPrefix(prefix: string): "revoked" | "none" | "ambiguous";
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

/** The token of the one `Authorization: Bearer` header, or undefined. */
export function bearerToken(headers: DistinctHeaders): string | undefined {
  return BEARER_RE.exec(single(headers, "authorization") ?? "")?.[1];
}

/** A caller, with the key its rate limit is counted under, and its session when a cookie spoke for it. */
export type Caller = TokenRecord & { rateKey: string; session: Session | null };

/** `__Host-`: the browser only accepts it Secure, from the desk's own host, on `Path=/`. */
export const SESSION_COOKIE = "__Host-relevo_session";

/**
 * The value of the session cookie, or null when there is none or more than one: a second one may
 * have been planted by a sibling subdomain, and which of the two is the person's cannot be told.
 */
export function sessionCookie(headers: DistinctHeaders): string | null {
  const values: string[] = [];
  for (const header of headers.cookie ?? []) {
    for (const pair of header.split(";")) {
      const at = pair.indexOf("=");
      if (at !== -1 && pair.slice(0, at).trim() === SESSION_COOKIE) values.push(pair.slice(at + 1).trim());
    }
  }
  return values.length === 1 ? (values[0] ?? null) : null;
}

/** What a session cookie is checked against: the store, and the people list the desk runs with now. */
export interface SessionGrant {
  sessions: SessionAuthority;
  people: ReadonlyMap<string, string>;
}

/**
 * Who a session cookie speaks for: a `human` with the handle the people list gave them, counted under
 * that handle (`session-human:`), so two sessions of one person share one budget.
 *
 * The list is the authority, on every request and not only at login (RELE-38 round 2): the row's
 * `sub` must still be on the current list, mapped to the same handle the row was opened with.
 * Otherwise the session authenticates nobody and is revoked. Both must match, rather than taking the
 * current handle: a session opened as «alice» never turns into someone else mid-session; if the
 * operator renamed a person, they log in again and sign with the new name from then on.
 */
function sessionCaller(headers: DistinctHeaders, grant: SessionGrant): Caller | null {
  const value = sessionCookie(headers);
  const session = value === null ? null : grant.sessions.find(value);
  if (session === null) return null;
  if (grant.people.get(session.sub) !== session.handle) {
    grant.sessions.revoke(session.tokenHash);
    return null;
  }
  return { scope: "human", handle: session.handle, rateKey: `session-human:${session.handle}`, session };
}

/**
 * The caller, or null. Any `Authorization` header makes it a bearer request and the cookie is ignored:
 * a client that sends a token means that token, and falling back to a cookie when the token is wrong
 * would let a browser's session answer for a request its page did not make. Without login
 * (`grant` null) the cookie is never read and the desk behaves as before RELE-38. Turning login off
 * leaves the rows in the store; turned on again, each one is checked against the list it then has.
 */
export function caller(headers: DistinctHeaders, tokens: TokenAuthority, grant: SessionGrant | null = null): Caller | null {
  if (headers.authorization === undefined && grant !== null) return sessionCaller(headers, grant);
  return bearerCaller(headers, tokens);
}

/**
 * The record of the presented bearer token, or null. An agent, an adversary or a proposer
 * (`proposer:<handle>`, RELE-52) is counted under its handle, whatever token it presents (see
 * rate-limit.ts); another scope under its token's hash, never the token.
 */
function bearerCaller(headers: DistinctHeaders, tokens: TokenAuthority): Caller | null {
  const token = bearerToken(headers);
  const record = token === undefined ? null : tokens.authenticate(token);
  if (token === undefined || record === null) return null;
  const rateKey = record.handle !== null ? `${record.scope}:${record.handle}` : `token:${hashToken(token)}`;
  return { ...record, rateKey, session: null };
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
