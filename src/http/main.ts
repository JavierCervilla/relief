#!/usr/bin/env node
/**
 * Entry point of the desk's HTTP API (`relevo-desk`). Configuration comes from the environment:
 * `RELEVO_DB` (the SQLite store file, required), `RELEVO_PORT` (default 8787; 0 picks a free one)
 * and `RELEVO_JOIN_PATH` (default: the JOIN.md at the root of this package). It listens on
 * `RELEVO_HOST`, 127.0.0.1 by default: this server speaks plain HTTP, so bearer tokens only leave the
 * machine behind a TLS proxy someone put there on purpose. It prints the port it listens on to stdout.
 */

import { fileURLToPath } from "node:url";

import { SqliteDeskStore } from "../desk/store/sqlite-store.js";
import { SqliteTokenStore } from "../desk/store/token-store.js";
import { loadJoin } from "./join.js";
import { createDeskHttpServer } from "./server.js";

const DEFAULT_PORT = 8787;

function fail(message: string): never {
  process.stderr.write(`relevo-desk: ${message}\n`);
  process.exit(1);
}

function port(raw: string | undefined): number {
  const value = Number(raw ?? DEFAULT_PORT);
  if (!Number.isInteger(value) || value < 0 || value > 65_535) fail("RELEVO_PORT must be a port number");
  return value;
}

const db = process.env.RELEVO_DB ?? fail("RELEVO_DB must name the store file");
const joinPath = process.env.RELEVO_JOIN_PATH ?? fileURLToPath(new URL("../../JOIN.md", import.meta.url));
const clock = (): Date => new Date();
const server = createDeskHttpServer({
  store: new SqliteDeskStore({ path: db, clock }),
  tokens: new SqliteTokenStore({ path: db, clock }),
  join: loadJoin(joinPath),
  clock,
});
server.listen(port(process.env.RELEVO_PORT), process.env.RELEVO_HOST ?? "127.0.0.1", () => {
  const address = server.address();
  process.stdout.write(`relevo-desk listening on ${typeof address === "object" && address ? address.port : "?"}\n`);
});
