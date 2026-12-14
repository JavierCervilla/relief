/**
 * `relevo-runner`'s configuration (RELE-57): from the environment only; no
 * valid secret, no start; no error repeats the secret.
 */

import { describe, expect, it } from "vitest";

import { resolveRunnerServiceConfig } from "../../src/runner-service/config.js";
import { SECRET } from "./fixtures.js";

const IMAGE = `node:22@sha256:${"a".repeat(64)}`;
const ENV = {
  RELEVO_RUNNER_SECRET: SECRET,
  RELEVO_RUNNER_IMAGE: IMAGE,
  RELEVO_RUNNER_CLONE_DIR: "/srv/clone",
  RELEVO_RUNNER_CACHE_DIR: "/srv/cache",
  RELEVO_RUNNER_WORK_DIR: "/srv/work",
  RELEVO_RUNNER_USER: "1000:1000",
};

function error(env: Record<string, string | undefined>): string {
  const resolved = resolveRunnerServiceConfig(env);
  if (resolved.ok) throw new Error("expected a refusal");
  return resolved.error;
}

describe("relevo-runner configuration", () => {
  it("the defaults: 0.0.0.0:8788, the runner's own limits, and the docker client's variables", () => {
    const resolved = resolveRunnerServiceConfig({ ...ENV, PATH: "/usr/bin", HOME: "/home/r", OTHER: "x" });
    expect(resolved).toEqual({
      ok: true,
      config: {
        secret: SECRET,
        host: "0.0.0.0",
        port: 8788,
        runner: {
          image: IMAGE, cloneDir: "/srv/clone", cacheDir: "/srv/cache", workDir: "/srv/work", user: "1000:1000",
          hostEnv: { PATH: "/usr/bin", HOME: "/home/r" },
        },
      },
    });
  });

  it("host, port and the deps CA file are taken when given", () => {
    const resolved = resolveRunnerServiceConfig({
      ...ENV, RELEVO_RUNNER_HOST: "10.0.0.2", RELEVO_RUNNER_PORT: "9000", RELEVO_RUNNER_DEPS_CA_FILE: "/etc/ca.pem",
    });
    expect(resolved.ok && resolved.config).toMatchObject({ host: "10.0.0.2", port: 9000, runner: { depsCaFile: "/etc/ca.pem" } });
  });

  it.each([
    ["missing", undefined],
    ["blank", "   "],
    ["31 characters", "a".repeat(31)],
    ["with a space", `${SECRET} x`],
    ["with a newline", `${SECRET}\n`],
  ])("a secret %s does not start, and the error does not repeat it", (_what, secret) => {
    const message = error({ ...ENV, RELEVO_RUNNER_SECRET: secret });
    expect(message).toMatch(/^RELEVO_RUNNER_SECRET must be/);
    if (secret !== undefined && secret.trim() !== "") expect(message).not.toContain(secret.trim());
  });

  it("a port that is not one does not start", () => {
    expect(error({ ...ENV, RELEVO_RUNNER_PORT: "70000" })).toBe("RELEVO_RUNNER_PORT must be a port number");
  });

  it.each([
    ["RELEVO_RUNNER_IMAGE", "node:22"],
    ["RELEVO_RUNNER_CLONE_DIR", "relative/clone"],
    ["RELEVO_RUNNER_USER", "0:0"],
    ["RELEVO_RUNNER_WORK_DIR", undefined],
  ])("%s that the Docker runner refuses does not start, named in the error", (name, value) => {
    const message = error({ ...ENV, [name]: value });
    expect(message).toContain(name);
    expect(message).not.toContain(SECRET);
  });
});
