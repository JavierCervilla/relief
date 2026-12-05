#!/usr/bin/env node
/**
 * Entry point of the desk's HTTP API (`relevo-desk`). Configuration comes from the environment (see
 * `config.ts`): `RELEVO_DB` (required), `RELEVO_PORT`, `RELEVO_HOST` and `RELEVO_JOIN_PATH` (default:
 * the JOIN.md at the root of this package), and for person login (RELE-38) `RELEVO_OAUTH_ISSUER`,
 * `RELEVO_RESOURCE_URL`, `RELEVO_WEB_ORIGIN`, `RELEVO_OAUTH_JWKS_URL` and `RELEVO_PEOPLE`. It prints
 * the port it listens on to stdout.
 *
 * It starts with no judge: reading pull requests needs the desk's GitHub credential (RELE-22), so
 * until then `POST /desk/v1/submit` answers 503 and stores nothing.
 */

import { fileURLToPath } from "node:url";

import { SqliteSessionStore } from "../desk/store/session-store.js";
import { SqliteDeskStore } from "../desk/store/sqlite-store.js";
import { SqliteTokenStore } from "../desk/store/token-store.js";
import { resolveConfig } from "./config.js";
import { loadJoin } from "./join.js";
import { createAccessTokenVerifier } from "./oauth/access-token.js";
import type { LoginConfig } from "./oauth/login-config.js";
import type { Login } from "./route-types.js";
import { createDeskHttpServer } from "./server.js";

const resolved = resolveConfig(process.env, fileURLToPath(new URL("../../JOIN.md", import.meta.url)));
if (!resolved.ok) {
  process.stderr.write(`relevo-desk: ${resolved.error}\n`);
  process.exit(1);
}
const { config } = resolved;
const clock = (): Date => new Date();

function personLogin(login: LoginConfig): Login {
  const { issuer, resource: audience, jwksUrl, people, webOrigin } = login;
  const verifier = createAccessTokenVerifier({ issuer, audience, jwksUrl, fetch, now: () => Date.now() });
  return { verifier, sessions: new SqliteSessionStore({ path: config.db, clock }), people, webOrigin };
}

const deps = {
  store: new SqliteDeskStore({ path: config.db, clock }),
  tokens: new SqliteTokenStore({ path: config.db, clock }),
  join: loadJoin(config.joinPath),
  clock,
};
const server = createDeskHttpServer(config.login === null ? deps : { ...deps, login: personLogin(config.login) });
server.listen(config.port, config.host, () => {
  const address = server.address();
  process.stdout.write(`relevo-desk listening on ${typeof address === "object" && address ? address.port : "?"}\n`);
});
