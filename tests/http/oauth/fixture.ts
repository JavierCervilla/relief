/** A local OAuth issuer for tests: an RSA key pair, its JWKS, and access tokens signed with it. */

import { createHmac, generateKeyPairSync, sign, type KeyObject } from "node:crypto";

import type { FetchLike } from "../../../src/http/oauth/jwks.js";

export const ISSUER = "https://auth.example.test";
export const AUDIENCE = "https://desk.example.test";
export const JWKS_URL = `${ISSUER}/oauth2/jwks`;
export const NOW_MS = Date.parse("2026-12-05T10:00:00.000Z");
export const NOW_S = NOW_MS / 1000;

export interface Issuer {
  kid: string;
  privateKey: KeyObject;
  publicKey: KeyObject;
}

export function newIssuer(kid: string): Issuer {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { kid, privateKey, publicKey };
}

export function jwks(...issuers: Issuer[]): { keys: unknown[] } {
  return { keys: issuers.map((i) => ({ ...i.publicKey.export({ format: "jwk" }), kid: i.kid, use: "sig", alg: "RS256" })) };
}

const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");

export function claims(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { iss: ISSUER, aud: AUDIENCE, sub: "user_01PERSON", exp: NOW_S + 300, iat: NOW_S, ...extra };
}

/** An RS256 token signed by `issuer`; `header` overrides the header fields. */
export function token(issuer: Issuer, body = claims(), header: Record<string, unknown> = {}): string {
  const signed = `${b64({ alg: "RS256", typ: "JWT", kid: issuer.kid, ...header })}.${b64(body)}`;
  return `${signed}.${sign("RSA-SHA256", Buffer.from(signed), issuer.privateKey).toString("base64url")}`;
}

/** The classic confusion: HS256 with the issuer's public key (as PEM) as the HMAC secret. */
export function hs256WithPublicKey(issuer: Issuer, body = claims()): string {
  const signed = `${b64({ alg: "HS256", typ: "JWT", kid: issuer.kid })}.${b64(body)}`;
  const secret = issuer.publicKey.export({ format: "pem", type: "spki" });
  return `${signed}.${createHmac("sha256", secret).update(signed).digest("base64url")}`;
}

/** A fetch that serves `body()` as the JWKS and counts its calls. */
export function jwksFetch(body: () => unknown): FetchLike & { calls: number } {
  const fetch = Object.assign(
    async (url: string): Promise<Response> => {
      fetch.calls += 1;
      if (url !== JWKS_URL) return new Response("no", { status: 404 });
      return new Response(JSON.stringify(body()), { status: 200, headers: { "content-type": "application/json" } });
    },
    { calls: 0 },
  );
  return fetch;
}
