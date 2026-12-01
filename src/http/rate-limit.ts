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
