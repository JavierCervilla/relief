/** OAuth access-token verification (RELE-38): every refusal, each seen on its own. */

import { describe, expect, it } from "vitest";

import { createAccessTokenVerifier, LEEWAY_S, MAX_TOKEN_CHARS } from "../../../src/http/oauth/access-token.js";
import { MAX_JWKS_BYTES, REFETCH_MS, type FetchLike } from "../../../src/http/oauth/jwks.js";
import { AUDIENCE, claims, hs256WithPublicKey, ISSUER, jwks, jwksFetch, JWKS_URL, newIssuer, NOW_MS, NOW_S, token } from "./fixture.js";

const KEY = newIssuer("k1");
const OTHER = newIssuer("k2");

function verifier(fetch: FetchLike, clock = { ms: NOW_MS }, jwksTimeoutMs?: number) {
  const options = { issuer: ISSUER, audience: AUDIENCE, jwksUrl: JWKS_URL, fetch, now: () => clock.ms };
  return createAccessTokenVerifier(jwksTimeoutMs === undefined ? options : { ...options, jwksTimeoutMs });
}

const standard = () => verifier(jwksFetch(() => jwks(KEY)));
const why = async (t: string, v = standard()) => {
  const result = await v.verify(t);
  return result.ok ? "ok" : result.why;
};

describe("access token verification", () => {
  it("accepts an RS256 token of the issuer for this audience, and returns its sub", async () => {
    expect(await standard().verify(token(KEY))).toEqual({ ok: true, sub: "user_01PERSON", issuedAt: NOW_MS });
    const array = await standard().verify(token(KEY, claims({ aud: ["other", AUDIENCE] })));
    expect(array).toEqual({ ok: true, sub: "user_01PERSON", issuedAt: NOW_MS });
    // No iat: verified, with no issue time (the store decides whether that is enough).
    expect(await standard().verify(token(KEY, claims({ iat: undefined })))).toEqual({ ok: true, sub: "user_01PERSON", issuedAt: null });
    expect(await why(token(KEY, claims({ iat: "now" })))).toBe("iat");
  });

  it("refuses every algorithm but RS256: none, HS256 with the public key as secret, RS512", async () => {
    const unsigned = token(KEY, claims(), { alg: "none" }).split(".").slice(0, 2).join(".") + ".x";
    expect(await why(unsigned)).toBe("alg");
    expect(await why(hs256WithPublicKey(KEY))).toBe("alg");
    expect(await why(token(KEY, claims(), { alg: "RS512" }))).toBe("alg");
  });

  it("refuses a token with no kid, or a kid the JWKS does not have", async () => {
    expect(await why(token(KEY, claims(), { kid: undefined }))).toBe("kid");
    expect(await why(token(OTHER))).toBe("kid");
  });

  it("refuses a bad signature: a key the JWKS has, but the wrong one, or a tampered body", async () => {
    expect(await why(token(OTHER, claims(), { kid: "k1" }))).toBe("signature");
    const [head, , sig] = token(KEY).split(".");
    const forged = Buffer.from(JSON.stringify(claims({ sub: "user_01ADMIN" }))).toString("base64url");
    expect(await why(`${head}.${forged}.${sig}`)).toBe("signature");
  });

  it("refuses the wrong issuer and the wrong audience", async () => {
    expect(await why(token(KEY, claims({ iss: "https://evil.example.test" })))).toBe("iss");
    expect(await why(token(KEY, claims({ aud: "https://parley.example.test" })))).toBe("aud");
    expect(await why(token(KEY, claims({ aud: ["https://parley.example.test"] })))).toBe("aud");
    expect(await why(token(KEY, claims({ aud: undefined })))).toBe("aud");
  });

  it("refuses an expired token past the leeway, and one not valid yet", async () => {
    expect(await why(token(KEY, claims({ exp: NOW_S - LEEWAY_S - 1 })))).toBe("exp");
    expect(await why(token(KEY, claims({ exp: NOW_S - LEEWAY_S + 1 })))).toBe("ok");
    expect(await why(token(KEY, claims({ exp: undefined })))).toBe("exp");
    expect(await why(token(KEY, claims({ nbf: NOW_S + LEEWAY_S + 5 })))).toBe("nbf");
    expect(await why(token(KEY, claims({ nbf: NOW_S + LEEWAY_S - 5 })))).toBe("ok");
    expect(await why(token(KEY, claims({ nbf: "soon" })))).toBe("nbf");
  });

  it("refuses a missing, empty or non-printable sub, and an AI agent's token", async () => {
    expect(await why(token(KEY, claims({ sub: undefined })))).toBe("sub");
    expect(await why(token(KEY, claims({ sub: "" })))).toBe("sub");
    expect(await why(token(KEY, claims({ sub: "a b" })))).toBe("sub");
    expect(await why(token(KEY, claims({ sub_profile: "ai_agent" })))).toBe("ai_agent");
    expect(await why(token(KEY, claims({ sub_profile: "human" })))).toBe("ok");
  });

  it("refuses an oversized token before fetching anything, and a token that is not three base64url parts", async () => {
    const fetch = jwksFetch(() => jwks(KEY));
    // A literal, not MAX_TOKEN_CHARS: the README promises 8 KiB, and a raised cap must go red.
    expect(MAX_TOKEN_CHARS).toBe(8 * 1024);
    const big = token(KEY, claims({ pad: "x".repeat(8 * 1024) }));
    expect(await why(big, verifier(fetch))).toBe("size");
    expect(fetch.calls).toBe(0);
    for (const bad of ["", "a.b", "a.b.c.d", "a.b.c", "a b.c.d", `${token(KEY)}=`]) expect(await why(bad)).toBe("format");
    // A valid token with a fourth part is not that token.
    expect(await why(`${token(KEY)}.extra`)).toBe("format");
  });
});

describe("the JWKS", () => {
  it("is fetched once and cached by kid", async () => {
    const fetch = jwksFetch(() => jwks(KEY));
    const v = verifier(fetch);
    expect(await why(token(KEY), v)).toBe("ok");
    expect(await why(token(KEY), v)).toBe("ok");
    expect(fetch.calls).toBe(1);
  });

  it("is fetched again on an unknown kid at most once a minute, so a rotated key is picked up", async () => {
    let served = [KEY];
    const fetch = jwksFetch(() => jwks(...served));
    const clock = { ms: NOW_MS };
    const v = verifier(fetch, clock);
    expect(await why(token(KEY), v)).toBe("ok");
    served = [KEY, OTHER];
    // Within the minute: the unknown kid does not reach the issuer.
    clock.ms += REFETCH_MS - 1;
    expect(await why(token(OTHER), v)).toBe("kid");
    expect(await why(token(newIssuer("k3")), v)).toBe("kid");
    expect(fetch.calls).toBe(1);
    clock.ms += 1;
    expect(await why(token(OTHER), v)).toBe("ok");
    expect(fetch.calls).toBe(2);
    // Forged kids, many of them: still one fetch a minute.
    for (let i = 0; i < 5; i++) expect(await why(token(newIssuer(`f${i}`)), v)).toBe("kid");
    expect(fetch.calls).toBe(2);
  });

  it("a refetch that brings no usable key keeps the keys already known", async () => {
    let doc: unknown = jwks(KEY);
    const clock = { ms: NOW_MS };
    const v = verifier(jwksFetch(() => doc), clock);
    expect(await why(token(KEY), v)).toBe("ok");
    doc = { keys: [] };
    clock.ms += REFETCH_MS;
    expect(await why(token(OTHER), v)).toBe("kid");
    expect(await why(token(KEY), v)).toBe("ok");
  });

  it("a failed fetch (status, network, not JSON, too large) verifies nothing and keeps the floor", async () => {
    const failing: FetchLike[] = [
      async () => new Response("down", { status: 503 }),
      async () => Promise.reject(new Error("ECONNREFUSED")),
      async () => new Response("{not json", { status: 200 }),
      async () => new Response(JSON.stringify({ keys: [], pad: "x".repeat(MAX_JWKS_BYTES) }), { status: 200 }),
      async () => new Response(JSON.stringify({ keys: "nope" }), { status: 200 }),
    ];
    for (const fetch of failing) expect(await why(token(KEY), verifier(fetch))).toBe("kid");
  });

  it("an oversized JWKS is refused even when it holds the key", async () => {
    const big = { ...jwks(KEY), pad: "x".repeat(MAX_JWKS_BYTES) };
    expect(await why(token(KEY), verifier(jwksFetch(() => big)))).toBe("kid");
  });

  it("a fetch that never answers times out, even if it ignores its abort signal", async () => {
    const hanging: FetchLike = () => new Promise<Response>(() => undefined);
    const started = Date.now();
    expect(await why(token(KEY), verifier(hanging, { ms: NOW_MS }, 50))).toBe("kid");
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  it("skips keys for another use or algorithm, and malformed ones", async () => {
    const [good] = jwks(KEY).keys as Array<Record<string, unknown>>;
    const doc = { keys: [{ ...good, use: "enc" }, { ...good, alg: "RS512" }, { ...good, kty: "EC" }, { ...good, kid: 7 }] };
    expect(await why(token(KEY), verifier(jwksFetch(() => doc)))).toBe("kid");
    // A key the crypto layer cannot read is skipped; the good one next to it still verifies.
    const mixed = { keys: [{ kid: "k1", kty: "RSA", n: 5, e: "AQAB" }, good] };
    expect(await why(token(KEY), verifier(jwksFetch(() => mixed)))).toBe("ok");
  });
});
