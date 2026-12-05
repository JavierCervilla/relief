/**
 * «Be kind to the desk» (design doc RELE-4 §3): one request every 2 s per caller, in memory.
 *
 * The caller of an agent token is its handle, not the token: two tokens minted for one agent share
 * one budget. That is what bounds what one handle can do to the desk, whatever tokens it holds
 * (`status` lists at most 1000 cooldowns, and this interval is what keeps a handle under it).
 */

export const RATE_INTERVAL_MS = 2_000;

/**
 * Entries are swept once a map passes this many keys. Without a sweep a limiter keeps one entry per
 * caller it ever saw, for good (RELE-38 round 1). The next sweep waits until the map doubles, so a
 * map full of live entries is not re-scanned on every request.
 */
export const SWEEP_AT = 1_024;

/** Deletes the entries `spent` says are over; returns the size at which to sweep next. */
function sweep<V>(map: Map<string, V>, spent: (value: V) => boolean): number {
  for (const [key, value] of map) if (spent(value)) map.delete(key);
  return Math.max(SWEEP_AT, map.size * 2);
}

export class RateLimiter {
  readonly #nextAllowed = new Map<string, number>();
  #sweepAt = SWEEP_AT;

  constructor(readonly intervalMs = RATE_INTERVAL_MS) {}

  /** Keys held now: callers whose slot has not expired yet, plus those not swept yet. */
  get size(): number {
    return this.#nextAllowed.size;
  }

  /** Null when `key` may go ahead now (and the slot is taken); otherwise the seconds to wait. */
  take(key: string, nowMs: number): number | null {
    const allowedAt = this.#nextAllowed.get(key) ?? -Infinity;
    if (nowMs < allowedAt) return Math.max(1, Math.ceil((allowedAt - nowMs) / 1000));
    // An expired slot holds nothing back: forgetting it changes no answer.
    if (this.#nextAllowed.size >= this.#sweepAt) this.#sweepAt = sweep(this.#nextAllowed, (at) => at <= nowMs);
    this.#nextAllowed.set(key, nowMs + this.intervalMs);
    return null;
  }
}

/** A person's session (RELE-38): the web loads several things at once, so a burst, then 1 a second. */
export const SESSION_BURST = 30;
export const SESSION_REFILL_MS = 1_000;

/** A token bucket per key, in memory: `burst` requests, refilled one every `refillMs`. */
export class BurstLimiter {
  readonly #buckets = new Map<string, { tokens: number; at: number }>();
  #sweepAt = SWEEP_AT;

  constructor(
    readonly burst = SESSION_BURST,
    readonly refillMs = SESSION_REFILL_MS,
  ) {}

  get size(): number {
    return this.#buckets.size;
  }

  #tokens(bucket: { tokens: number; at: number }, nowMs: number): number {
    return Math.min(this.burst, bucket.tokens + Math.max(0, nowMs - bucket.at) / this.refillMs);
  }

  /** Null when `key` may go ahead now (and a token is spent); otherwise the seconds to wait. */
  take(key: string, nowMs: number): number | null {
    const bucket = this.#buckets.get(key);
    // A bucket that refilled to the brim is the same as no bucket: it can go.
    if (bucket === undefined && this.#buckets.size >= this.#sweepAt) {
      this.#sweepAt = sweep(this.#buckets, (b) => this.#tokens(b, nowMs) >= this.burst);
    }
    const tokens = bucket === undefined ? this.burst : this.#tokens(bucket, nowMs);
    if (tokens < 1) {
      this.#buckets.set(key, { tokens, at: nowMs });
      return Math.max(1, Math.ceil(((1 - tokens) * this.refillMs) / 1000));
    }
    this.#buckets.set(key, { tokens: tokens - 1, at: nowMs });
    return null;
  }
}

/**
 * Logins before verification (RELE-38 round 1): ONE budget shared by every unverified attempt. A
 * budget per presented token would be a key per garbage token, which a forger mints for free. A
 * desk has a handful of people who log in a few times a day, so 20 at once absorbs reloads and
 * retries, and 2 a second is above any real login rate while capping the RSA checks a flood can
 * cause. The price, accepted: a flood of forged tokens can hold everyone's login back, never more.
 */
export const LOGIN_BURST = 20;
export const LOGIN_REFILL_MS = 500;
/** The shared key of `DeskLimiters.login`. */
export const LOGIN_KEY = "session-login";

export interface DeskLimiters {
  /** One request every 2 s: every caller but a session. */
  interval: RateLimiter;
  /** A burst, then one a second: callers authenticated by a session cookie. */
  burst: BurstLimiter;
  /** Every login attempt, before its token is verified, under `LOGIN_KEY`. */
  login: BurstLimiter;
  /** One login every 2 s per person, keyed by the verified `sub`. */
  loginBySub: RateLimiter;
}

export function deskLimiters(): DeskLimiters {
  return {
    interval: new RateLimiter(),
    burst: new BurstLimiter(),
    login: new BurstLimiter(LOGIN_BURST, LOGIN_REFILL_MS),
    loginBySub: new RateLimiter(),
  };
}
