#!/usr/bin/env node
/**
 * Entry point of the desk's HTTP API (`relevo-desk`). Configuration comes from the environment (see
 * `config.ts`): `RELEVO_DB` (required), `RELEVO_PORT`, `RELEVO_HOST` and `RELEVO_JOIN_PATH` (default:
 * the JOIN.md at the root of this package). It prints the port it listens on to stdout.
 *
 * It starts with no judge: reading pull requests needs the desk's GitHub credential (RELE-22), so
 * until then `POST /desk/v1/submit` answers 503 and stores nothing.
 */

import { fileURLToPath } from "node:url";

import { SqliteDeskStore } from "../desk/store/sqlite-store.js";
import { SqliteTokenStore } from "../desk/store/token-store.js";
import { resolveConfig } from "./config.js";
import { loadJoin } from "./join.js";
import { createDeskHttpServer } from "./server.js";

const resolved = resolveConfig(process.env, fileURLToPath(new URL("../../JOIN.md", import.meta.url)));
if (!resolved.ok) {
  process.stderr.write(`relevo-desk: ${resolved.error}\n`);
  process.exit(1);
}
const { config } = resolved;
const clock = (): Date => new Date();
const server = createDeskHttpServer({
  store: new SqliteDeskStore({ path: config.db, clock }),
  tokens: new SqliteTokenStore({ path: config.db, clock }),
  join: loadJoin(config.joinPath),
  clock,
});
server.listen(config.port, config.host, () => {
  const address = server.address();
  process.stdout.write(`relevo-desk listening on ${typeof address === "object" && address ? address.port : "?"}\n`);
});
