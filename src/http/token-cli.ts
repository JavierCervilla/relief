/**
 * `desk-token`: mints, lists and revokes the bearer tokens of the desk API. A minted token is
 * printed ONCE: the store keeps only its sha256, so a lost token cannot be shown again (mint another
 * and revoke the lost one). `--list` never prints a token, only a short prefix of its hash.
 *
 * Usage: desk-token --scope agent --handle <github-login> [--db <file>]
 *        desk-token --scope reader|human [--db <file>]
 *        desk-token --revoke <token> [--db <file>]
 *        desk-token --list [--db <file>]
 * `--db` defaults to `RELEVO_DB`.
 */

import { parseArgs } from "node:util";

import { SqliteTokenStore, TokenScopeSchema } from "../desk/store/token-store.js";

export interface CliIo {
  out: (text: string) => void;
  err: (text: string) => void;
  env: Record<string, string | undefined>;
}

const USAGE =
  "usage: desk-token --scope agent --handle <login> | --scope reader|human | --revoke <token> | --list" +
  " [--db <file>]\n";

type Values = ReturnType<typeof parse>;

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    options: {
      scope: { type: "string" },
      handle: { type: "string" },
      db: { type: "string" },
      revoke: { type: "string" },
      list: { type: "boolean" },
    },
    strict: true,
  }).values;
}

function list(store: SqliteTokenStore, io: CliIo): number {
  for (const t of store.list()) io.out(`${t.hash_prefix}  ${t.scope}  ${t.handle ?? "-"}  ${t.created_at}\n`);
  return 0;
}

function revoke(store: SqliteTokenStore, token: string, io: CliIo): number {
  if (store.revoke(token)) {
    io.out("revoked\n");
    return 0;
  }
  io.err("desk-token: no such token\n");
  return 1;
}

/** One action per run: mint, revoke or list. */
function run(store: SqliteTokenStore, values: Values, io: CliIo): number {
  if (values.list === true) return list(store, io);
  if (values.revoke !== undefined) return revoke(store, values.revoke, io);
  const scope = TokenScopeSchema.parse(values.scope);
  io.out(`${store.mint(scope, values.handle)}\n`);
  return 0;
}

function usable(values: Values): boolean {
  const actions = [values.list === true, values.revoke !== undefined, values.scope !== undefined];
  if (actions.filter(Boolean).length !== 1) return false;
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
  const db = values.db ?? io.env.RELEVO_DB;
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
