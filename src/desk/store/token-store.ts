/**
 * Bearer tokens of the desk API (RELE-9, design doc RELE-4 §3): five scopes, and an agent,
 * adversary (RELE-13) or proposer (RELE-52) token names its handle. The store keeps only the sha256 of each token; the token itself is shown once,
 * when it is minted, and never again.
 */

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

import { z } from "zod";

import { PersonSubSchema } from "../protocol.js";
import { HandleSchema, TokenFormatSchema } from "../primitives.js";
import { openDeskDb } from "./sqlite-schema.js";

export const TokenScopeSchema = z.enum([
  "agent",
  "reader",
  "human",
  "adversary",
  "proposer",
  "maintainer",
]);
export type TokenScope = z.infer<typeof TokenScopeSchema>;

/**
 * Who a token speaks for. `handle` is set exactly for the `agent`, `adversary` and `proposer`
 * scopes, in lower case: a Relevo name, never a GitHub account (RELE-54), so every agent can share
 * one. An adversary is our own `qa-adversario`, minted only by whoever runs the desk (J6). A
 * proposer (RELE-52) is the agent that proposes units: its handle is that agent's name on the desk. A
 * `human` carries a handle only when it is a person's session (RELE-38): a `desk-token` human
 * token names nobody, so it stays null. A `maintainer` (RELE-51) is an agent a person lets publish,
 * reject and withdraw units in their name: `sub` is that person, who minted it on the web.
 */
export type TokenRecord =
  | { scope: "agent" | "adversary" | "proposer"; handle: string }
  | { scope: "maintainer"; handle: string; sub: string }
  | { scope: "reader"; handle: null }
  | { scope: "human"; handle: string | null };

/** The scopes whose token names a handle. */
const WITH_HANDLE: ReadonlySet<TokenScope> = new Set([
  "agent",
  "adversary",
  "proposer",
  "maintainer",
]);

/** 32 random bytes in base64url: 43 characters. */
export const TOKEN_BYTES = 32;
/**
 * `rlv_` + the random part. The prefix makes a desk token recognisable wherever it is pasted: the
 * contract refuses any field that carries one (`looksLikeCredential`), and so do secret scanners.
 */
export const TOKEN_PREFIX = "rlv_";

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** A token as `--list` shows it: never the token, and of its hash only a prefix to tell rows apart. */
export interface TokenListing {
  hash_prefix: string;
  scope: TokenScope;
  handle: string | null;
  created_at: string;
}

/** Enough of the hash to tell tokens apart, far too little to search for one. */
export const HASH_PREFIX_LENGTH = 8;
/** How a token is named to revoke it: never the token itself, which would land in shell history. */
export const HashPrefixSchema = z.string().regex(/^[0-9a-f]{8,64}$/);
/** A web-minted token's name: its generated handle adds a hyphen and 8 hex, 9 of a handle's 39. */
export const TOKEN_NAME_MAX = 30;

export interface TokenStoreOptions {
  path: string;
  clock: () => Date;
}

export class SqliteTokenStore {
  readonly #db: DatabaseSync;
  readonly #clock: () => Date;

  constructor(options: TokenStoreOptions) {
    this.#db = openDeskDb(options.path, 5000, options.clock().getTime());
    this.#clock = options.clock;
  }

  /**
   * A new token for `scope` (an agent, adversary or proposer token needs its
   * handle). Returns the token: keep it now.
   */
  mint(scope: TokenScope, handle?: string): string {
    return this.mintListed(scope, handle).token;
  }

  /**
   * A token minted on the web (RELE-51): its name is a label, and its handle is generated, the name in
   * lower case, a hyphen and the first 8 hex of the token's sha256, so two tokens with one name are
   * two agents. A name has at most `TOKEN_NAME_MAX` characters (`nameFits`), so the handle fits in 39.
   */
  nameFits(name: string): boolean {
    return name.length <= TOKEN_NAME_MAX;
  }

  mintNamed(scope: "agent" | "adversary" | "proposer", name: string): { token: string; listing: TokenListing } {
    const label = HandleSchema.parse(name).toLowerCase();
    if (label.length > TOKEN_NAME_MAX) throw new Error(`a name has at most ${TOKEN_NAME_MAX} characters`);
    const { token, hash, at } = this.#fresh();
    const handle = `${label}-${hash.slice(0, HASH_PREFIX_LENGTH)}`;
    this.#db.prepare("INSERT INTO tokens (hash, scope, handle, created_at) VALUES (?, ?, ?, ?)").run(hash, scope, handle, at);
    return { token, listing: { hash_prefix: hash.slice(0, HASH_PREFIX_LENGTH), scope, handle, created_at: new Date(at).toISOString() } };
  }

  /** `mint`, with the row `list` will show for the new token (RELE-85: the web shows it at once). */
  mintListed(scope: TokenScope, handle?: string): { token: string; listing: TokenListing } {
    const checked = TokenScopeSchema.parse(scope);
    if (checked === "maintainer") throw new Error("a maintainer token names the person who mints it: mint it in «Tokens», with a session");
    if (WITH_HANDLE.has(checked) !== (handle !== undefined)) {
      throw new Error("a handle goes with the agent, adversary and proposer scopes only");
    }
    const who = handle === undefined ? null : HandleSchema.parse(handle).toLowerCase();
    const { token, hash, at } = this.#fresh();
    this.#db.prepare("INSERT INTO tokens (hash, scope, handle, created_at) VALUES (?, ?, ?, ?)").run(hash, checked, who, at);
    const listing = { hash_prefix: hash.slice(0, HASH_PREFIX_LENGTH), scope: checked, handle: who, created_at: new Date(at).toISOString() };
    return { token, listing };
  }

  /**
   * A `maintainer` token (RELE-51): an agent that publishes, rejects and withdraws units in the name
   * of the person `sub`, who mints it from their session. No CLI mints one: a CLI names no person.
   */
  mintMaintainer(handle: string, sub: string): { token: string; listing: TokenListing } {
    const who = HandleSchema.parse(handle).toLowerCase();
    const person = PersonSubSchema.parse(sub);
    const { token, hash, at } = this.#fresh();
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      this.#db.prepare("INSERT INTO tokens (hash, scope, handle, created_at) VALUES (?, 'maintainer', ?, ?)").run(hash, who, at);
      this.#db.prepare("INSERT INTO token_people (hash, sub) VALUES (?, ?)").run(hash, person);
      this.#db.exec("COMMIT");
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
    const listing: TokenListing = { hash_prefix: hash.slice(0, HASH_PREFIX_LENGTH), scope: "maintainer", handle: who, created_at: new Date(at).toISOString() };
    return { token, listing };
  }

  /** A new random token, its sha256 (all the store keeps) and the instant it is minted. */
  #fresh(): { token: string; hash: string; at: number } {
    const token = TOKEN_PREFIX + randomBytes(TOKEN_BYTES).toString("base64url");
    const hash = hashToken(token);
    return { token, hash, at: this.#clock().getTime() };
  }

  /**
   * The record of a presented token, or null. The lookup goes by the hash's index: what a timing
   * leak there could reveal is a prefix of a sha256 of 256 random bits, which does not help to
   * forge one. The match itself is confirmed in constant time.
   */
  authenticate(token: string): TokenRecord | null {
    if (!TokenFormatSchema.safeParse(token).success) return null;
    const presented = hashToken(token);
    const row = this.#db
      .prepare("SELECT t.hash, t.scope, t.handle, p.sub FROM tokens t LEFT JOIN token_people p ON p.hash = t.hash WHERE t.hash = ?")
      .get(presented) as
      | { hash: string; scope: TokenScope; handle: string | null; sub: string | null }
      | undefined;
    if (row === undefined) return null;
    if (!timingSafeEqual(Buffer.from(row.hash, "hex"), Buffer.from(presented, "hex"))) return null;
    const { scope, handle, sub } = row;
    if (scope === "maintainer") return handle === null || sub === null ? null : { scope, handle, sub };
    if (scope === "agent" || scope === "adversary" || scope === "proposer") {
      return handle === null ? null : { scope, handle };
    }
    return { scope, handle: null };
  }

  /**
   * Removes the one token whose hash starts with `prefix` (at least 8 hex, as `list` shows it).
   * Nothing is removed unless exactly one token matches.
   */
  revokeByHashPrefix(prefix: string): "revoked" | "none" | "ambiguous" {
    const checked = HashPrefixSchema.parse(prefix);
    const matches = this.#db
      .prepare("SELECT hash FROM tokens WHERE substr(hash, 1, ?) = ?")
      .all(checked.length, checked) as Array<{ hash: string }>;
    const [only] = matches;
    if (only === undefined) return "none";
    if (matches.length > 1) return "ambiguous";
    this.#db.prepare("DELETE FROM tokens WHERE hash = ?").run(only.hash);
    return "revoked";
  }

  /** Removes every agent and adversary token of `handle`. Returns how many. */
  revokeHandle(handle: string): number {
    const who = HandleSchema.parse(handle).toLowerCase();
    return Number(this.#db.prepare("DELETE FROM tokens WHERE scope IN ('agent', 'adversary') AND handle = ?").run(who).changes);
  }

  list(): TokenListing[] {
    const rows = this.#db.prepare("SELECT hash, scope, handle, created_at FROM tokens ORDER BY created_at, hash").all() as Array<{
      hash: string;
      scope: TokenScope;
      handle: string | null;
      created_at: number;
    }>;
    return rows.map((r) => ({
      hash_prefix: r.hash.slice(0, HASH_PREFIX_LENGTH),
      scope: r.scope,
      handle: r.handle,
      created_at: new Date(r.created_at).toISOString(),
    }));
  }

  close(): void {
    this.#db.close();
  }
}
