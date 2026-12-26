/**
 * Red test of a Relevo desk unit, from the adversarial round 4 on RELE-38 (A6): the JWKS is fetched
 * again only for an unknown `kid`. After a rotation with overlap (k2 published next to k1, then k1
 * dropped) both are known, so a token signed with the key the issuer dropped opens sessions for as
 * long as the desk runs.
 */

import { describe, expect, it } from "vitest";

import { JwksCache } from "../../../src/http/oauth/jwks.js";
import { jwks, jwksFetch, JWKS_URL, newIssuer, type Issuer } from "./fixture.js";

const K1 = newIssuer("k1");
const K2 = newIssuer("k2");
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** A cache whose issuer publishes `published()`, on a clock the test moves. */
function cacheOf(published: () => Issuer[]) {
  const clock = { ms: 0 };
  let down = false;
  const serve = jwksFetch(() => jwks(...published()));
  const fetch: typeof serve = Object.assign(
    async (...args: Parameters<typeof serve>) => (down ? Promise.reject(new Error("down")) : serve(...args)),
    serve,
  );
  const cache = new JwksCache({ url: JWKS_URL, fetch, now: () => clock.ms });
  const knows = async (kid: string) => (await cache.key(kid)) !== null;
  return { clock, knows, issuerDown: () => (down = true) };
}

describe("A6 · a key the issuer stopped publishing", () => {
  it("is not known a day after the issuer dropped it, though no other kid was unknown", async () => {
    let published = [K1, K2];
    const { clock, knows } = cacheOf(() => published);
    const before = { k1: await knows("k1"), k2: await knows("k2") };
    published = [K2];
    clock.ms += DAY_MS;
    expect({ before, after: { k1: await knows("k1"), k2: await knows("k2") } }).toEqual({
      before: { k1: true, k2: true },
      after: { k1: false, k2: true },
    });
  });

  it("stays known while the issuer cannot be reached: an outage locks nobody out", async () => {
    const { clock, knows, issuerDown } = cacheOf(() => [K1]);
    const before = await knows("k1");
    issuerDown();
    clock.ms += DAY_MS;
    expect({ before, after: await knows("k1") }).toEqual({ before: true, after: true });
  });
});
