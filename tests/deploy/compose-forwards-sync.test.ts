import { readFileSync } from "node:fs";

import { expect, it } from "vitest";
import { parse } from "yaml";

type Compose = { services: Record<string, { environment: Record<string, string> }> };

it("compose forwards RELEVO_SYNC_SECONDS to both services and RELEVO_OAUTH_JWKS_URL to the desk", () => {
  const compose = parse(readFileSync("docker-compose.yml", "utf8")) as Compose;
  const desk = compose.services["relevo-desk"]?.environment ?? {};
  const runner = compose.services["relevo-runner"]?.environment ?? {};
  expect(desk.RELEVO_SYNC_SECONDS).toBe("${RELEVO_SYNC_SECONDS:-}");
  expect(desk.RELEVO_OAUTH_JWKS_URL).toBe("${RELEVO_OAUTH_JWKS_URL:-}");
  expect(runner.RELEVO_SYNC_SECONDS).toBe("${RELEVO_SYNC_SECONDS:-}");
});
