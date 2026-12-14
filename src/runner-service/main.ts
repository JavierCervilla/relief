#!/usr/bin/env node
/**
 * Entry point of `relevo-runner` (RELE-57): the Docker runner behind
 * `POST /run`, for the desk's `HttpRunner` only. It must stay on the
 * internal network, with no public domain: see `config.ts` for its
 * variables. Without a valid `RELEVO_RUNNER_SECRET` it does not start. It
 * prints the port it listens on to stdout.
 */

import { DockerRunner } from "../desk/runner/docker-runner.js";
import { resolveRunnerServiceConfig } from "./config.js";
import { createRunnerServer } from "./server.js";

const resolved = resolveRunnerServiceConfig(process.env);
if (!resolved.ok) {
  process.stderr.write(`relevo-runner: ${resolved.error}\n`);
  process.exit(1);
}
const { config } = resolved;
const runner = new DockerRunner(config.runner);
const server = createRunnerServer({ runner, secret: config.secret });
server.listen(config.port, config.host, () => {
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : "?";
  process.stdout.write(`relevo-runner listening on ${port}\n`);
});
