/**
 * The issuer's signing keys (RELE-38), read from its JWKS and kept by `kid`. A token signed with a
 * `kid` the cache does not know makes it fetch the JWKS again, at most once per `REFETCH_MS`: an
 * unknown `kid` costs an attacker nothing to send, so without that floor every forged token would
 * be a request to the issuer. The keys it knows are read again after `KEEP_MS`, so a key the issuer
 * stopped publishing stops verifying.
 */

import { createPublicKey, type JsonWebKey, type KeyObject } from "node:crypto";

export type FetchLike = (url: string, init: { signal: AbortSignal }) => Promise<Response>;

/** A JWKS fetch that hangs must not hold a login open. */
export const JWKS_TIMEOUT_MS = 5_000;
/** The floor between two fetches, whatever the tokens ask for (rotation, or a forged `kid`). */
export const REFETCH_MS = 60_000;
/** How long the known keys are trusted without reading the JWKS again. */
export const KEEP_MS = 3_600_000;
/** A JWKS holds a handful of public keys; anything this large is not one. */
export const MAX_JWKS_BYTES = 64 * 1024;

export interface JwksOptions {
  url: string;
  fetch: FetchLike;
  /** Epoch milliseconds. */
  now: () => number;
  timeoutMs?: number;
}

/** The body, or null past `MAX_JWKS_BYTES`: read in chunks so a huge body is never held whole. */
async function cappedText(res: Response): Promise<string | null> {
  if (res.body === null) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.byteLength;
    if (size > MAX_JWKS_BYTES) return null;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/** Only RSA signing keys with a `kid`: a key for another use or algorithm is never tried. */
function signingKeys(doc: unknown): Map<string, KeyObject> {
  const keys = new Map<string, KeyObject>();
  const list = (doc as { keys?: unknown } | null)?.keys;
  if (!Array.isArray(list)) return keys;
  for (const jwk of list as Array<Record<string, unknown>>) {
    if (typeof jwk.kid !== "string" || jwk.kty !== "RSA") continue;
    if ((jwk.use ?? "sig") !== "sig" || (jwk.alg ?? "RS256") !== "RS256") continue;
    try {
      keys.set(jwk.kid, createPublicKey({ key: jwk as JsonWebKey, format: "jwk" }));
    } catch {
      // A malformed key is skipped; the others still verify.
    }
  }
  return keys;
}

export class JwksCache {
  #keys = new Map<string, KeyObject>();
  #lastFetch = -Infinity;
  /** When `#keys` was read: a fetch that failed does not make the known keys newer. */
  #readAt = -Infinity;
  #inFlight: Promise<void> | null = null;
  readonly #options: JwksOptions;

  constructor(options: JwksOptions) {
    this.#options = options;
  }

  /** The key for `kid`, fetching the JWKS when it is unknown or was read long ago, if the floor allows. */
  async key(kid: string): Promise<KeyObject | null> {
    const known = this.#keys.get(kid);
    if (known !== undefined && this.#options.now() - this.#readAt < KEEP_MS) return known;
    if (this.#inFlight === null && this.#options.now() - this.#lastFetch >= REFETCH_MS) {
      this.#inFlight = this.#refresh().finally(() => (this.#inFlight = null));
    }
    await this.#inFlight;
    return this.#keys.get(kid) ?? null;
  }

  /**
   * A failed fetch counts against the floor too (an issuer that is down is not asked once per
   * login) and keeps the keys already known.
   */
  async #refresh(): Promise<void> {
    this.#lastFetch = this.#options.now();
    const signal = AbortSignal.timeout(this.#options.timeoutMs ?? JWKS_TIMEOUT_MS);
    // The race, not only the signal: a fetch (or a body) that ignores its signal still times out.
    const timedOut = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(new Error("JWKS timeout")), { once: true });
    });
    try {
      const keys = await Promise.race([this.#load(signal), timedOut]);
      if (keys.size > 0) this.#keys = keys;
      if (keys.size > 0) this.#readAt = this.#lastFetch;
    } catch {
      // Timeout, network or JSON: no new keys; the known ones stay.
    }
  }

  async #load(signal: AbortSignal): Promise<Map<string, KeyObject>> {
    const res = await this.#options.fetch(this.#options.url, { signal });
    const text = res.ok ? await cappedText(res) : null;
    return text === null ? new Map() : signingKeys(JSON.parse(text));
  }
}
