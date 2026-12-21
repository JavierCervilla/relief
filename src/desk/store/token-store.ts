/**
 * Bearer tokens of the desk API (RELE-9, design doc RELE-4 §3): seven scopes, and an agent,
 * adversary (RELE-13) or proposer (RELE-52) token names its handle. The store keeps only the sha256 of each token; the token itself is shown once,
 * when it is minted, and never again. An `issuer` (RELE-51) mints short-lived agent, adversary and
 * proposer tokens itself, so a person sets up one credential instead of one per agent.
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
  "issuer",
]);
export type TokenScope = z.infer<typeof TokenScopeSchema>;

/**
 * Who a token speaks for. `handle` is set exactly for the `agent`, `adversary` and `proposer`
 * scopes, in lower case: a Relevo name, never a GitHub account (RELE-54), so every agent can share
 * one. An adversary is our own `qa-adversario`, minted only by whoever runs the desk (J6). A
 * proposer (RELE-52) is the agent that proposes units: its handle is that agent's name on the desk. A
 * `human` carries a handle only when it is a person's session (RELE-38): a `desk-token` human
 * token names nobody, so it stays null. A `maintainer` (RELE-51) is an agent a person lets publish,
 * reject and withdraw units in their name: `sub` is that person, who minted it on the web. An
 * `issuer` (RELE-51) is minted the same way and only issues tokens: `hash` is its own sha256, which
 * the tokens it issues point back to, so revoking it revokes them.
 */
export type TokenRecord =
  | { scope: "agent" | "adversary" | "proposer"; handle: string }
  | { scope: "maintainer"; handle: string; sub: string }
  | { scope: "issuer"; handle: string; sub: string; hash: string }
  | { scope: "reader"; handle: null }
  | { scope: "human"; handle: string | null };

/** The scopes whose token names a handle. */
const WITH_HANDLE: ReadonlySet<TokenScope> = new Set([
  "agent",
  "adversary",
  "proposer",
  "maintainer",
  "issuer",
]);

/** The scopes an issuer issues (RELE-51): never a person's, a maintainer's or another issuer's. */
export const ISSUED_SCOPES = ["agent", "adversary", "proposer"] as const;
export type IssuedScope = (typeof ISSUED_SCOPES)[number];
/** How long an issued token lives: a working day of a session, which asks for a new one after. */
export const ISSUED_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
/** Live tokens one issuer may hold at a time: a leaked issuer cannot fill the store. */
export const MAX_LIVE_ISSUED = 100;
/** A generated handle is the name, a hyphen and 8 hex: the name leaves 9 of a handle's 39 characters. */
export const ISSUED_NAME_MAX = 30;

/** What an issuer gets back: the token once, the identity it was given and when it stops working. */
export interface IssuedToken {
  token: string;
  scope: IssuedScope;
  handle: string;
  expires_at: string;
}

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

  mintNamed(scope: "agent" | "adversary" | "proposer", name: string, sub?: string): { token: string; listing: TokenListing } {
    const { token, hash, at } = this.#fresh();
    const handle = HandleSchema.parse(`${name.toLowerCase()}-${hash.slice(0, HASH_PREFIX_LENGTH)}`);
    this.#write(() => {
      this.#db.prepare("INSERT INTO tokens (hash, scope, handle, created_at) VALUES (?, ?, ?, ?)").run(hash, scope, handle, at);
      if (sub !== undefined) this.#db.prepare("INSERT INTO token_people (hash, sub) VALUES (?, ?)").run(hash, PersonSubSchema.parse(sub));
    });
    return { token, listing: { hash_prefix: hash.slice(0, HASH_PREFIX_LENGTH), scope, handle, created_at: new Date(at).toISOString() } };
  }

  /** `mint`, with the row `list` will show for the new token (RELE-85: the web shows it at once). */
  mintListed(scope: TokenScope, handle?: string): { token: string; listing: TokenListing } {
    const checked = TokenScopeSchema.parse(scope);
    if (checked === "maintainer") throw new Error("a maintainer token names the person who mints it: mint it in «Tokens», with a session");
    if (checked === "issuer") throw new Error("an issuer token names the person who mints it: mint it in «Tokens», with a session");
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

  /**
   * An `issuer` token (RELE-51): it issues short-lived agent, adversary and proposer tokens, in the
   * name of the person `sub`, who mints it from their session. No CLI mints one.
   */
  mintIssuer(handle: string, sub: string): { token: string; listing: TokenListing } {
    const who = HandleSchema.parse(handle).toLowerCase();
    const person = PersonSubSchema.parse(sub);
    const { token, hash, at } = this.#fresh();
    this.#write(() => {
      this.#db.prepare("INSERT INTO tokens (hash, scope, handle, created_at) VALUES (?, 'issuer', ?, ?)").run(hash, who, at);
      this.#db.prepare("INSERT INTO token_people (hash, sub) VALUES (?, ?)").run(hash, person);
    });
    return { token, listing: { hash_prefix: hash.slice(0, HASH_PREFIX_LENGTH), scope: "issuer", handle: who, created_at: new Date(at).toISOString() } };
  }

  /**
   * A token the issuer whose sha256 is `issuerHash` issues (RELE-51). Its handle is generated: the
   * name in lower case, a hyphen and the first 8 hex of the new token's sha256, so two sessions that
   * give the same name never act as one agent. It stops working after `ISSUED_TOKEN_TTL_MS`. Returns
   * null when the issuer already holds `MAX_LIVE_ISSUED` live tokens.
   */
  issue(issuerHash: string, scope: IssuedScope, name: string): IssuedToken | null {
    const label = HandleSchema.parse(name).toLowerCase();
    if (label.length > ISSUED_NAME_MAX) throw new Error(`a name has at most ${ISSUED_NAME_MAX} characters`);
    const { token, hash, at } = this.#fresh();
    const handle = `${label}-${hash.slice(0, HASH_PREFIX_LENGTH)}`;
    const expires = at + ISSUED_TOKEN_TTL_MS;
    const issued = this.#write(() => {
      this.#purgeExpired(at);
      const live = this.#db.prepare("SELECT count(*) AS n FROM token_expiry WHERE issued_by = ?").get(issuerHash) as { n: number };
      if (live.n >= MAX_LIVE_ISSUED) return false;
      this.#db.prepare("INSERT INTO tokens (hash, scope, handle, created_at) VALUES (?, ?, ?, ?)").run(hash, scope, handle, at);
      this.#db.prepare("INSERT INTO token_expiry (hash, expires_at, issued_by) VALUES (?, ?, ?)").run(hash, expires, issuerHash);
      return true;
    });
    return issued ? { token, scope, handle, expires_at: new Date(expires).toISOString() } : null;
  }

  /**
   * Whether the agent handle `b` answers to the person behind `a` (J6): a token minted in «Tokens»
   * answers to the person whose session minted it, an issued one to its issuer's person. A handle
   * with no person (minted with `desk-token`) shares an account with nobody.
   */
  sameAccount(a: string, b: string): boolean {
    return this.accountHandles(a).includes(b.toLowerCase());
  }

  /**
   * The agent handles that answer to the person behind `handle`; none if it has no person. A handle
   * is included only if every agent token that holds it answers to that person: one that a token
   * shares with nobody or with another person is not, nor one that only non-agent tokens hold.
   */
  accountHandles(handle: string): string[] {
    const rows = this.#db
      .prepare(`WITH people AS (SELECT t.handle, t.scope, COALESCE(p.sub, i.sub) AS sub FROM tokens t
          LEFT JOIN token_people p ON p.hash = t.hash LEFT JOIN token_expiry e ON e.hash = t.hash
          LEFT JOIN token_people i ON i.hash = e.issued_by)
        SELECT handle FROM people WHERE scope = 'agent' GROUP BY handle
        HAVING count(*) = sum(sub IN (SELECT sub FROM people WHERE handle = ?))`)
      .all(handle.toLowerCase()) as { handle: string }[];
    return rows.map((r) => r.handle);
  }

  /** Removes the issued tokens whose time is up: they no longer authenticate, nor are they listed. */
  #purgeExpired(now: number): void {
    this.#db.prepare("DELETE FROM tokens WHERE hash IN (SELECT hash FROM token_expiry WHERE expires_at <= ?)").run(now);
  }

  /** Runs `work` in one write transaction. */
  #write<T>(work: () => T): T {
    this.#db.exec("BEGIN IMMEDIATE");
    try {
      const result = work();
      this.#db.exec("COMMIT");
      return result;
    } catch (error) {
      this.#db.exec("ROLLBACK");
      throw error;
    }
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
      .prepare(
        `SELECT t.hash, t.scope, t.handle, p.sub, e.expires_at FROM tokens t
           LEFT JOIN token_people p ON p.hash = t.hash LEFT JOIN token_expiry e ON e.hash = t.hash WHERE t.hash = ?`,
      )
      .get(presented) as
      | { hash: string; scope: TokenScope; handle: string | null; sub: string | null; expires_at: number | null }
      | undefined;
    if (row === undefined) return null;
    if (!timingSafeEqual(Buffer.from(row.hash, "hex"), Buffer.from(presented, "hex"))) return null;
    if (row.expires_at !== null && row.expires_at <= this.#clock().getTime()) return null;
    const { scope, handle, sub } = row;
    if (scope === "issuer") return handle === null || sub === null ? null : { scope, handle, sub, hash: row.hash };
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
    this.#write(() => {
      // An issuer's tokens go with it (RELE-51): revoking a leaked issuer leaves nothing it issued.
      this.#db.prepare("DELETE FROM tokens WHERE hash IN (SELECT hash FROM token_expiry WHERE issued_by = ?)").run(only.hash);
      this.#db.prepare("DELETE FROM tokens WHERE hash = ?").run(only.hash);
    });
    return "revoked";
  }

  /** Removes every agent and adversary token of `handle`. Returns how many. */
  revokeHandle(handle: string): number {
    const who = HandleSchema.parse(handle).toLowerCase();
    return Number(this.#db.prepare("DELETE FROM tokens WHERE scope IN ('agent', 'adversary') AND handle = ?").run(who).changes);
  }

  list(): TokenListing[] {
    this.#purgeExpired(this.#clock().getTime());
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
