#!/usr/bin/env node
/**
 * Entry point of the desk's HTTP API (`relevo-desk`). Configuration comes from the environment (see
 * `config.ts`): `RELEVO_DB` (required), `RELEVO_PORT`, `RELEVO_HOST` and `RELEVO_JOIN_PATH` (default:
 * the JOIN.md at the root of this package), and for person login (RELE-38) `RELEVO_OAUTH_ISSUER`,
 * `RELEVO_RESOURCE_URL`, `RELEVO_WEB_ORIGIN`, `RELEVO_OAUTH_JWKS_URL`, `RELEVO_PEOPLE` and, for the
 * web's public client (RELE-41), `RELEVO_OAUTH_CLIENT_ID`. `RELEVO_WEB_DIR` names the built web it
 * serves outside `/desk/` (default: `web/dist`, when built). It prints the port it listens on to stdout.
 *
 * With `RELEVO_GITHUB_TOKEN` and `RELEVO_RUNNER_URL` it builds the judge and proposal intake
 * (RELE-57, `judge-wiring.ts`, which names the variables they need too); with neither it starts
 * without them, and `POST /desk/v1/submit` and `POST /desk/v1/units` answer 503; with one alone it
 * does not start.
 */

import { fileURLToPath } from "node:url";

import { SqliteSessionStore } from "../desk/store/session-store.js";
import { SqliteDeskStore } from "../desk/store/sqlite-store.js";
import { SqliteTokenStore } from "../desk/store/token-store.js";
import { resolveConfig } from "./config.js";
import { loadJoin } from "./join.js";
import { judgePorts } from "./judge-wiring.js";
import { createAccessTokenVerifier } from "./oauth/access-token.js";
import type { LoginConfig } from "./oauth/login-config.js";
import type { Login } from "./route-types.js";
import { createDeskHttpServer } from "./server.js";
import { resolveWebDir } from "./web.js";

const resolved = resolveConfig(process.env, fileURLToPath(new URL("../../JOIN.md", import.meta.url)));
if (!resolved.ok) {
  process.stderr.write(`relevo-desk: ${resolved.error}\n`);
  process.exit(1);
}
const { config } = resolved;
const clock = (): Date => new Date();
const store = new SqliteDeskStore({ path: config.db, clock });
const ports = judgePorts(process.env, config.github, store);
if (!ports.ok) {
  process.stderr.write(`relevo-desk: ${ports.error}\n`);
  process.exit(1);
}

function personLogin(login: LoginConfig): Login {
  const { issuer, resource: audience, jwksUrl, people, webOrigin, clientId } = login;
  const verifier = createAccessTokenVerifier({ issuer, audience, jwksUrl, fetch, now: () => Date.now() });
  const sessions = new SqliteSessionStore({ path: config.db, clock });
  const client = clientId === undefined ? {} : { client: { issuer, clientId, resource: audience } };
  return { verifier, sessions, people, webOrigin, ...client };
}

// The built web (RELE-41): `RELEVO_WEB_DIR`, else this package's `web/dist`, when it has been built.
const webDir = resolveWebDir(process.env, fileURLToPath(new URL("../../web/dist", import.meta.url)));
const deps = {
  store,
  tokens: new SqliteTokenStore({ path: config.db, clock }),
  join: loadJoin(config.joinPath),
  clock,
  ...(webDir === null ? {} : { web: { dir: webDir } }),
  ...(ports.value ?? {}),
};
const server = createDeskHttpServer(config.login === null ? deps : { ...deps, login: personLogin(config.login) });
server.listen(config.port, config.host, () => {
  const address = server.address();
  process.stdout.write(`relevo-desk listening on ${typeof address === "object" && address ? address.port : "?"}\n`);
});
