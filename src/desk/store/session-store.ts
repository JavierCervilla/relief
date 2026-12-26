/**
 * Person sessions (RELE-38): what the `__Host-relevo_session` cookie stands for. Like a desk token,
 * the cookie is shown once (in the `Set-Cookie` of the login) and the store keeps only its sha256.
 */

import { randomBytes, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { openDeskDb } from "./sqlite-schema.js";
import { hashToken, TOKEN_BYTES } from "./token-store.js";

/** 12 hours: a working day, after which the person logs in again. */
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
/** 32 random bytes in base64url, with no prefix: it never leaves the browser's cookie jar. */
export const SESSION_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export interface Session {
  /** The person's `sub` at login: the people list is checked against it on every request. */
  sub: string;
  handle: string;
  tokenHash: string;
  /** Epoch milliseconds. */
  expiresAt: number;
}

/**
 * An access token's `iat` must be this much past a revocation (ms). The issuer's clock and the
 * desk's differ; the leeway errs towards refusing, so a token the issuer signed just before the
 * revocation never passes for one signed after it. A person revoked by mistake logs in again a
 * minute later.
 */
export const REVOCATION_LEEWAY_MS = 30_000;

export interface SessionAuthority {
  /** Null when the handle was revoked after (or too close to) `issuedAt`, epoch ms of the token's `iat`. */
  open(sub: string, handle: string, issuedAt: number | null): { token: string; expiresAt: number } | null;
  find(token: string): Session | null;
  revoke(tokenHash: string): void;
}

export interface SessionStoreOptions {
  path: string;
  clock: () => Date;
}

export class SqliteSessionStore implements SessionAuthority {
  readonly #db: DatabaseSync;
  readonly #clock: () => Date;

  constructor(options: SessionStoreOptions) {
    this.#db = openDeskDb(options.path, 5000, options.clock().getTime());
    this.#clock = options.clock;
  }

  /**
   * A new session for `handle`, or null when the operator revoked the handle after the access token
   * was issued. Returns the cookie value: it is not kept. Expired and revoked rows are deleted
   * first: they authenticate nobody, and kept they would grow the file with every login.
   *
   * The revocation is read in the same write transaction that inserts the session, so a login that
   * was verifying while the operator revoked cannot land after the revocation. A token with no
   * `iat` is refused only when the handle has a revocation: without one there is nothing to compare.
   */
  open(sub: string, handle: string, issuedAt: number | null): { token: string; expiresAt: number } | null {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const opened = this.#openLocked(sub, handle, issuedAt);
      this.#db.exec("COMMIT");
      return opened;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
  }

  #openLocked(sub: string, handle: string, issuedAt: number | null): { token: string; expiresAt: number } | null {
    const now = this.#clock().getTime();
    const revoked = this.#db.prepare("SELECT revoked_at FROM session_revocations WHERE handle = ?").get(handle) as
      | { revoked_at: number }
      | undefined;
    if (revoked !== undefined && (issuedAt === null || issuedAt <= revoked.revoked_at + REVOCATION_LEEWAY_MS)) return null;
    const token = randomBytes(TOKEN_BYTES).toString("base64url");
    this.#db.prepare("DELETE FROM sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL").run(now);
    const expiresAt = now + SESSION_TTL_MS;
    this.#db
      .prepare("INSERT INTO sessions (token_hash, sub, handle, created_at, expires_at) VALUES (?, ?, ?, ?, ?)")
      .run(hashToken(token), sub, handle, now, expiresAt);
    return { token, expiresAt };
  }

  /** The live session of a cookie value, or null (unknown, expired or revoked). */
  find(token: string): Session | null {
    if (!SESSION_TOKEN_RE.test(token)) return null;
    const presented = hashToken(token);
    const row = this.#db
      .prepare("SELECT token_hash, sub, handle, expires_at FROM sessions WHERE token_hash = ? AND revoked_at IS NULL")
      .get(presented) as { token_hash: string; sub: string; handle: string; expires_at: number } | undefined;
    if (row === undefined || row.expires_at <= this.#clock().getTime()) return null;
    // As with desk tokens: the index lookup may leak timing, the match itself is constant time.
    if (!timingSafeEqual(Buffer.from(row.token_hash, "hex"), Buffer.from(presented, "hex"))) return null;
    return { sub: row.sub, handle: row.handle, tokenHash: row.token_hash, expiresAt: row.expires_at };
  }

  revoke(tokenHash: string): void {
    this.#db
      .prepare("UPDATE sessions SET revoked_at = ? WHERE token_hash = ? AND revoked_at IS NULL")
      .run(this.#clock().getTime(), tokenHash);
  }

  /**
   * Revokes every live session of `handle` (lower case, as the people list stores it) and records
   * the revocation, so no access token issued before now opens a new one. The latest one stands: a clock
   * that stepped back never lifts what an earlier run barred (RELE-38, A9). For the operator
   * (`desk-token --revoke-sessions`): returns how many live sessions it cut, never a cookie.
   */
  revokeHandle(handle: string): number {
    const now = this.#clock().getTime();
    this.#db
      .prepare(
        "INSERT INTO session_revocations (handle, revoked_at) VALUES (?, ?) " +
          "ON CONFLICT (handle) DO UPDATE SET revoked_at = max(revoked_at, excluded.revoked_at)",
      )
      .run(handle.toLowerCase(), now);
    return Number(
      this.#db
        .prepare("UPDATE sessions SET revoked_at = ? WHERE handle = ? AND revoked_at IS NULL AND expires_at > ?")
        .run(now, handle.toLowerCase(), now).changes,
    );
  }

  close(): void {
    this.#db.close();
  }
}
