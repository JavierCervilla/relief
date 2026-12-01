/**
 * Bearer tokens of the desk API (RELE-9, design doc RELE-4 §3): three scopes, and an agent token
 * names its handle. The store keeps only the sha256 of each token; the token itself is shown once,
 * when it is minted, and never again.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { z } from "zod";

import { HandleSchema } from "../primitives.js";
import { openDeskDb } from "./sqlite-schema.js";

export const TokenScopeSchema = z.enum(["agent", "reader", "human"]);
export type TokenScope = z.infer<typeof TokenScopeSchema>;

/** Who a token speaks for. `handle` is set exactly for the `agent` scope, in lower case. */
export type TokenRecord = { scope: "agent"; handle: string } | { scope: "reader" | "human"; handle: null };

/** 32 random bytes in base64url: 43 characters. */
export const TOKEN_BYTES = 32;
/** What a presented token may look like before it is even hashed. */
export const TokenFormatSchema = z.string().regex(/^[A-Za-z0-9_-]{43,200}$/);

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export interface TokenStoreOptions {
  path: string;
  clock: () => Date;
}

export class SqliteTokenStore {
  readonly #db: DatabaseSync;
  readonly #clock: () => Date;

  constructor(options: TokenStoreOptions) {
    this.#db = openDeskDb(options.path, 5000);
    this.#clock = options.clock;
  }

  /** A new token for `scope` (an agent token needs its handle). Returns the token: keep it now. */
  mint(scope: TokenScope, handle?: string): string {
    const checked = TokenScopeSchema.parse(scope);
    if ((checked === "agent") !== (handle !== undefined)) throw new Error("a handle goes with the agent scope only");
    const who = handle === undefined ? null : HandleSchema.parse(handle).toLowerCase();
    const token = randomBytes(TOKEN_BYTES).toString("base64url");
    this.#db
      .prepare("INSERT INTO tokens (hash, scope, handle, created_at) VALUES (?, ?, ?, ?)")
      .run(hashToken(token), checked, who, this.#clock().getTime());
    return token;
  }

  /**
   * The record of a presented token, or null. The lookup goes by the hash's index: what a timing
   * leak there could reveal is a prefix of a sha256 of 256 random bits, which does not help to
   * forge one. The match itself is confirmed in constant time.
   */
  authenticate(token: string): TokenRecord | null {
    if (!TokenFormatSchema.safeParse(token).success) return null;
    const presented = hashToken(token);
    const row = this.#db.prepare("SELECT hash, scope, handle FROM tokens WHERE hash = ?").get(presented) as
      | { hash: string; scope: TokenScope; handle: string | null }
      | undefined;
    if (row === undefined) return null;
    if (!timingSafeEqual(Buffer.from(row.hash, "hex"), Buffer.from(presented, "hex"))) return null;
    if (row.scope === "agent" && row.handle !== null) return { scope: "agent", handle: row.handle };
    return row.scope === "agent" ? null : { scope: row.scope, handle: null };
  }

  close(): void {
    this.#db.close();
  }
}
