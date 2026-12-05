/**
 * Verifies a person's OAuth access token (RELE-38): a JWT signed RS256 by the issuer, checked with
 * `node:crypto` alone. Only RS256 is accepted: `none` would need no key, and an HS* token would be
 * checked with the public key as its HMAC secret, which anyone can read from the JWKS.
 *
 * The audience is the desk's own resource URL. It is what keeps a token the same account issued for
 * another application from opening a session here.
 */

import { verify as verifySignature } from "node:crypto";

import { JwksCache, type FetchLike } from "./jwks.js";

/** A real access token is about 1 KiB; the cap keeps parsing and hashing bounded. */
export const MAX_TOKEN_CHARS = 8 * 1024;
/** Clock skew tolerated on `exp` and `nbf`, in seconds. */
export const LEEWAY_S = 30;
/** What a `sub` may be: printable ASCII, so it can be shown back to the person as it is. */
export const SUB_RE = /^[\x21-\x7e]{1,255}$/;

const SEGMENT_RE = /^[A-Za-z0-9_-]+$/;

export interface VerifierOptions {
  issuer: string;
  audience: string;
  jwksUrl: string;
  fetch: FetchLike;
  /** Epoch milliseconds. */
  now: () => number;
  jwksTimeoutMs?: number;
}

/** `why` names the check that failed, for a log line; it never carries the token. */
/** `issuedAt` is the token's `iat` in epoch ms, or null when it has none. */
export type Verification = { ok: true; sub: string; issuedAt: number | null } | { ok: false; why: string };

export interface AccessTokenVerifier {
  verify(token: string): Promise<Verification>;
}

type Json = Record<string, unknown>;

function decodeSegment(segment: string): Json | null {
  try {
    const value: unknown = JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : null;
  } catch {
    return null;
  }
}

function audienceMatches(aud: unknown, audience: string): boolean {
  return aud === audience || (Array.isArray(aud) && aud.includes(audience));
}

/** The first claim check that fails, or null. Only run once the signature holds. */
function claimFailure(claims: Json, options: VerifierOptions): string | null {
  const nowS = options.now() / 1000;
  if (claims.iss !== options.issuer) return "iss";
  if (!audienceMatches(claims.aud, options.audience)) return "aud";
  if (typeof claims.exp !== "number" || nowS > claims.exp + LEEWAY_S) return "exp";
  if (claims.nbf !== undefined && (typeof claims.nbf !== "number" || nowS + LEEWAY_S < claims.nbf)) return "nbf";
  if (typeof claims.sub !== "string" || !SUB_RE.test(claims.sub)) return "sub";
  if (claims.iat !== undefined && typeof claims.iat !== "number") return "iat";
  // An agent acting for a person holds its own token; a session is for the person only.
  if (claims.sub_profile === "ai_agent") return "ai_agent";
  return null;
}

interface Parsed {
  kid: string;
  signed: string;
  signature: Buffer;
  claims: Json;
}

function parse(token: string): Parsed | string {
  if (token.length > MAX_TOKEN_CHARS) return "size";
  const parts = token.split(".");
  if (parts.length !== 3 || !parts.every((p) => SEGMENT_RE.test(p))) return "format";
  const [head = "", body = "", sig = ""] = parts;
  const header = decodeSegment(head);
  const claims = decodeSegment(body);
  if (header === null || claims === null) return "format";
  if (header.alg !== "RS256") return "alg";
  if (typeof header.kid !== "string" || header.kid === "") return "kid";
  return { kid: header.kid, signed: `${head}.${body}`, signature: Buffer.from(sig, "base64url"), claims };
}

export function createAccessTokenVerifier(options: VerifierOptions): AccessTokenVerifier {
  const jwksOptions = { url: options.jwksUrl, fetch: options.fetch, now: options.now };
  const jwks = new JwksCache(options.jwksTimeoutMs === undefined ? jwksOptions : { ...jwksOptions, timeoutMs: options.jwksTimeoutMs });
  return {
    async verify(token: string): Promise<Verification> {
      const parsed = parse(token);
      if (typeof parsed === "string") return { ok: false, why: parsed };
      const key = await jwks.key(parsed.kid);
      if (key === null) return { ok: false, why: "kid" };
      if (!verifySignature("RSA-SHA256", Buffer.from(parsed.signed), key, parsed.signature)) {
        return { ok: false, why: "signature" };
      }
      const failed = claimFailure(parsed.claims, options);
      if (failed !== null) return { ok: false, why: failed };
      const iat = parsed.claims.iat;
      return { ok: true, sub: parsed.claims.sub as string, issuedAt: typeof iat === "number" ? iat * 1000 : null };
    },
  };
}
