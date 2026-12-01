/**
 * `desk-token`: mints a bearer token for the desk API and prints it ONCE. The store keeps only its
 * sha256, so a lost token cannot be shown again: mint another.
 *
 * Usage: desk-token --scope agent --handle <github-login> [--db <file>]
 *        desk-token --scope reader|human [--db <file>]
 * `--db` defaults to `RELEVO_DB`.
 */

import { parseArgs } from "node:util";

import { SqliteTokenStore, TokenScopeSchema } from "../desk/store/token-store.js";

export interface CliIo {
  out: (text: string) => void;
  err: (text: string) => void;
  env: Record<string, string | undefined>;
}

const USAGE = "usage: desk-token --scope agent --handle <login> | --scope reader|human [--db <file>]\n";

function parse(argv: string[]) {
  return parseArgs({
    args: argv,
    options: { scope: { type: "string" }, handle: { type: "string" }, db: { type: "string" } },
    strict: true,
  }).values;
}

/** Returns the exit code. */
export function runTokenCli(argv: string[], io: CliIo): number {
  let values;
  try {
    values = parse(argv);
  } catch {
    io.err(USAGE);
    return 2;
  }
  const scope = TokenScopeSchema.safeParse(values.scope);
  const db = values.db ?? io.env.RELEVO_DB;
  if (!scope.success || db === undefined) {
    io.err(USAGE);
    return 2;
  }
  let store: SqliteTokenStore | undefined;
  try {
    store = new SqliteTokenStore({ path: db, clock: () => new Date() });
    io.out(`${store.mint(scope.data, values.handle)}\n`);
    return 0;
  } catch (error) {
    io.err(`desk-token: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  } finally {
    store?.close();
  }
}
