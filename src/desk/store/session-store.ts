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

export interface SessionAuthority {
  open(sub: string, handle: string): { token: string; expiresAt: number };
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
   * A new session for `handle`. Returns the cookie value: it is not kept. Expired and revoked rows
   * are deleted first: they authenticate nobody, and kept they would grow the file with every login.
   */
  open(sub: string, handle: string): { token: string; expiresAt: number } {
    const token = randomBytes(TOKEN_BYTES).toString("base64url");
    const now = this.#clock().getTime();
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
   * Revokes every live session of `handle` (lower case, as the people list stores it). For the
   * operator (`desk-token --revoke-sessions`): returns how many, never a cookie.
   */
  revokeHandle(handle: string): number {
    const now = this.#clock().getTime();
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
