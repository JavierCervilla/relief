/**
 * `desk-token`: mints, lists and revokes the bearer tokens of the desk API. A minted token is
 * printed ONCE: the store keeps only its sha256, so a lost token cannot be shown again (mint another
 * and revoke the lost one). `--list` never prints a token, only a short prefix of its hash, and that
 * prefix is how a token is revoked: the token itself never goes on a command line.
 *
 * Usage: desk-token --scope agent|adversary --handle <agent-name> [--db <file>] (a Relevo name, RELE-54)
 *        desk-token --scope proposer --handle <agent-name> [--db <file>] (the agent that proposes, RELE-52)
 *        desk-token --scope reader|human [--db <file>]
 *        desk-token --revoke <hash-prefix> [--db <file>]    (8+ hex from --list, exactly one match)
 *        desk-token --revoke-handle <name> [--db <file>]    (every agent and adversary token of that name)
 *        desk-token --revoke-sessions <handle> [--db <file>] (every live person session of that handle, RELE-38)
 *        desk-token --list [--db <file>]
 * `--db` defaults to `RELEVO_DB`.
 */

import { existsSync } from "node:fs";
import { parseArgs } from "node:util";

import { HandleSchema } from "../desk/primitives.js";
import { SqliteSessionStore } from "../desk/store/session-store.js";
import { HashPrefixSchema, SqliteTokenStore, TokenScopeSchema } from "../desk/store/token-store.js";
import { setting } from "./config.js";

export interface CliIo {
  out: (text: string) => void;
  err: (text: string) => void;
  env: Record<string, string | undefined>;
}

const USAGE =
  "usage: desk-token --scope agent|adversary --handle <agent-name>" +
  " | --scope proposer --handle <agent-name> | --scope reader|human | --revoke <hash-prefix>" +
  " | --revoke-handle <agent-name> | --revoke-sessions <handle> | --list [--db <file>]\n";

type Values = ReturnType<typeof parse>;

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    options: {
      scope: { type: "string" },
      handle: { type: "string" },
      db: { type: "string" },
      revoke: { type: "string" },
      "revoke-handle": { type: "string" },
      "revoke-sessions": { type: "string" },
      list: { type: "boolean" },
    },
    strict: true,
  }).values;
}

function list(store: SqliteTokenStore, io: CliIo): number {
  for (const t of store.list()) io.out(`${t.hash_prefix}  ${t.scope}  ${t.handle ?? "-"}  ${t.created_at}\n`);
  return 0;
}

/** Exit 2 unless the prefix names exactly one token: a revoke never guesses. */
function revoke(store: SqliteTokenStore, prefix: string, io: CliIo): number {
  const result = store.revokeByHashPrefix(prefix);
  if (result === "revoked") {
    io.out("revoked\n");
    return 0;
  }
  io.err(`desk-token: ${result === "none" ? "no token has" : "more than one token has"} that hash prefix\n`);
  return 2;
}

/** A handle for `--revoke-handle` and `--revoke-sessions`; otherwise says so on stderr and returns false. */
function isHandle(handle: string, io: CliIo): boolean {
  if (!HandleSchema.safeParse(handle).success) {
    io.err("desk-token: not a handle\n");
    return false;
  }
  return true;
}

function revokeHandle(store: SqliteTokenStore, handle: string, io: CliIo): number {
  if (!isHandle(handle, io)) return 2;
  const count = store.revokeHandle(handle);
  io.out(`revoked ${count}\n`);
  return count > 0 ? 0 : 1;
}

/**
 * Cuts a person's desk sessions at once and records the revocation, so no access token issued
 * before it opens a new one: the way out for someone disabled at the issuer. Exits 0 once the
 * revocation is recorded, even with no live session to cut (it still bars the tokens they hold).
 * A store that is not there is an error and is not created: the desk would never read it. Prints the
 * count only; a session cookie is never stored, so there is nothing else it could print.
 */
function revokeSessions(db: string, handle: string, io: CliIo): number {
  if (!isHandle(handle, io)) return 2;
  if (!existsSync(db)) {
    io.err("desk-token: there is no store at that path\n");
    return 1;
  }
  const sessions = new SqliteSessionStore({ path: db, clock: () => new Date() });
  try {
    const count = sessions.revokeHandle(handle);
    io.out(`revoked ${count}\n`);
    return 0;
  } finally {
    sessions.close();
  }
}

/** One action per run on the token store: mint, revoke or list. */
function run(store: SqliteTokenStore, values: Values, io: CliIo): number {
  if (values.list === true) return list(store, io);
  // `--list` prints the prefix in lower case; one copied in upper case means the same token.
  if (values.revoke !== undefined) return revoke(store, values.revoke.toLowerCase(), io);
  if (values["revoke-handle"] !== undefined) return revokeHandle(store, values["revoke-handle"], io);
  const scope = TokenScopeSchema.parse(values.scope);
  io.out(`${store.mint(scope, values.handle)}\n`);
  return 0;
}

function usable(values: Values): boolean {
  const actions = [values.list, values.revoke, values["revoke-handle"], values["revoke-sessions"], values.scope];
  if (actions.filter((v) => v !== undefined).length !== 1) return false;
  if (values.revoke !== undefined) return HashPrefixSchema.safeParse(values.revoke.toLowerCase()).success;
  return values.scope === undefined || TokenScopeSchema.safeParse(values.scope).success;
}

/** Returns the exit code. */
export function runTokenCli(argv: string[], io: CliIo): number {
  let values: Values;
  try {
    values = parse(argv);
  } catch {
    io.err(USAGE);
    return 2;
  }
  const db = setting(values.db ?? io.env.RELEVO_DB);
  if (!usable(values) || db === undefined) {
    io.err(USAGE);
    return 2;
  }
  let store: SqliteTokenStore | undefined;
  try {
    // Before the token store, which creates its file.
    if (values["revoke-sessions"] !== undefined) return revokeSessions(db, values["revoke-sessions"], io);
    store = new SqliteTokenStore({ path: db, clock: () => new Date() });
    return run(store, values, io);
  } catch (error) {
    io.err(`desk-token: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  } finally {
    store?.close();
  }
}
