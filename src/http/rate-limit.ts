/**
 * «Be kind to the desk» (design doc RELE-4 §3): one request every 2 s per caller, in memory.
 *
 * The caller of an agent token is its handle, not the token: two tokens minted for one agent share
 * one budget. That is what bounds what one handle can do to the desk, whatever tokens it holds
 * (`status` lists at most 1000 cooldowns, and this interval is what keeps a handle under it).
 */

export const RATE_INTERVAL_MS = 2_000;

export class RateLimiter {
  readonly #nextAllowed = new Map<string, number>();

  /** Null when `key` may go ahead now (and the slot is taken); otherwise the seconds to wait. */
  take(key: string, nowMs: number): number | null {
    const allowedAt = this.#nextAllowed.get(key) ?? -Infinity;
    if (nowMs < allowedAt) return Math.max(1, Math.ceil((allowedAt - nowMs) / 1000));
    this.#nextAllowed.set(key, nowMs + RATE_INTERVAL_MS);
    return null;
  }
}

/** A person's session (RELE-38): the web loads several things at once, so a burst, then 1 a second. */
export const SESSION_BURST = 30;
export const SESSION_REFILL_MS = 1_000;

/** A token bucket per key, in memory: `SESSION_BURST` requests, refilled one every `SESSION_REFILL_MS`. */
export class BurstLimiter {
  readonly #buckets = new Map<string, { tokens: number; at: number }>();

  /** Null when `key` may go ahead now (and a token is spent); otherwise the seconds to wait. */
  take(key: string, nowMs: number): number | null {
    const bucket = this.#buckets.get(key) ?? { tokens: SESSION_BURST, at: nowMs };
    const tokens = Math.min(SESSION_BURST, bucket.tokens + Math.max(0, nowMs - bucket.at) / SESSION_REFILL_MS);
    if (tokens < 1) {
      this.#buckets.set(key, { tokens, at: nowMs });
      return Math.max(1, Math.ceil(((1 - tokens) * SESSION_REFILL_MS) / 1000));
    }
    this.#buckets.set(key, { tokens: tokens - 1, at: nowMs });
    return null;
  }
}
