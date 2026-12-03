/**
 * `desk-token`: mints, lists and revokes the bearer tokens of the desk API. A minted token is
 * printed ONCE: the store keeps only its sha256, so a lost token cannot be shown again (mint another
 * and revoke the lost one). `--list` never prints a token, only a short prefix of its hash, and that
 * prefix is how a token is revoked: the token itself never goes on a command line.
 *
 * Usage: desk-token --scope agent|adversary --handle <github-login> [--db <file>]
 *        desk-token --scope reader|human [--db <file>]
 *        desk-token --revoke <hash-prefix> [--db <file>]    (8+ hex from --list, exactly one match)
 *        desk-token --revoke-handle <login> [--db <file>]   (every agent and adversary token of that login)
 *        desk-token --list [--db <file>]
 * `--db` defaults to `RELEVO_DB`.
 */

import { parseArgs } from "node:util";

import { HandleSchema } from "../desk/primitives.js";
import { HashPrefixSchema, SqliteTokenStore, TokenScopeSchema } from "../desk/store/token-store.js";
import { setting } from "./config.js";

export interface CliIo {
  out: (text: string) => void;
  err: (text: string) => void;
  env: Record<string, string | undefined>;
}

const USAGE =
  "usage: desk-token --scope agent|adversary --handle <login> | --scope reader|human | --revoke <hash-prefix>" +
  " | --revoke-handle <login> | --list [--db <file>]\n";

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

function revokeHandle(store: SqliteTokenStore, handle: string, io: CliIo): number {
  if (!HandleSchema.safeParse(handle).success) {
    io.err("desk-token: not a GitHub login\n");
    return 2;
  }
  const count = store.revokeHandle(handle);
  io.out(`revoked ${count}\n`);
  return count > 0 ? 0 : 1;
}

/** One action per run: mint, revoke or list. */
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
  const actions = [values.list, values.revoke, values["revoke-handle"], values.scope].filter((v) => v !== undefined);
  if (actions.length !== 1) return false;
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
    store = new SqliteTokenStore({ path: db, clock: () => new Date() });
    return run(store, values, io);
  } catch (error) {
    io.err(`desk-token: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  } finally {
    store?.close();
  }
}
