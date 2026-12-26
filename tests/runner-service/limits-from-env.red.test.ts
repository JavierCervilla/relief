/**
 * Red test of a Relevo desk unit (RELE-57 follow-up): `relevo-runner` takes the Docker runner's limits from
 * the environment. One it does not accept does not start, named in the error, and is never ignored.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { resolveRunnerServiceConfig } from "../../src/runner-service/config.js";

const SECRET = "s".repeat(40);
const ENV = {
  RELEVO_RUNNER_SECRET: SECRET,
  RELEVO_RUNNER_IMAGE: `node:22@sha256:${"a".repeat(64)}`,
  RELEVO_RUNNER_CLONE_DIR: "/srv/clone",
  RELEVO_RUNNER_CACHE_DIR: "/srv/cache",
  RELEVO_RUNNER_WORK_DIR: "/srv/work",
  RELEVO_RUNNER_USER: "1000:1000",
};

const LIMITS = {
  RELEVO_RUNNER_TIMEOUT_MS: "120000",
  RELEVO_RUNNER_DEPS_TIMEOUT_MS: "240000",
  RELEVO_RUNNER_MEMORY: "2g",
  RELEVO_RUNNER_CPUS: "1.5",
  RELEVO_RUNNER_PIDS_LIMIT: "512",
  RELEVO_RUNNER_TMPFS_SIZE: "512m",
  RELEVO_RUNNER_REPORT_TMPFS_SIZE: "32m",
  RELEVO_RUNNER_DEPS_TMPFS_SIZE: "3g",
  RELEVO_RUNNER_DEPS_MAX_FILES: "300000",
  RELEVO_RUNNER_MAX_CACHE_ENTRIES: "8",
  RELEVO_RUNNER_MAX_CHECKOUT_BYTES: "134217728",
  RELEVO_RUNNER_MAX_OUTPUT_BYTES: "2097152",
};

describe("the Docker runner's limits, from the environment", () => {
  it("each one reaches the runner, numbers as numbers", () => {
    const resolved = resolveRunnerServiceConfig({ ...ENV, ...LIMITS });
    expect(resolved.ok && resolved.config.runner).toMatchObject({
      timeoutMs: 120_000, depsTimeoutMs: 240_000, memory: "2g", cpus: 1.5, pidsLimit: 512,
      tmpfsSize: "512m", reportTmpfsSize: "32m", depsTmpfsSize: "3g", depsMaxFiles: 300_000,
      maxCacheEntries: 8, maxCheckoutBytes: 134_217_728, maxOutputBytes: 2_097_152,
    });
  });

  it.each([
    ["RELEVO_RUNNER_MEMORY", "lots"],
    ["RELEVO_RUNNER_CPUS", "two"],
    ["RELEVO_RUNNER_CPUS", "0"],
    ["RELEVO_RUNNER_PIDS_LIMIT", "0x200"],
    ["RELEVO_RUNNER_PIDS_LIMIT", "1e3"],
    ["RELEVO_RUNNER_PIDS_LIMIT", "100.5"],
    ["RELEVO_RUNNER_TIMEOUT_MS", "-5"],
    ["RELEVO_RUNNER_MAX_CACHE_ENTRIES", "99999999"],
  ])("%s=%s does not start, named in the error", (name, value) => {
    const resolved = resolveRunnerServiceConfig({ ...ENV, [name]: value });
    expect(resolved.ok ? "" : resolved.error).toContain(name);
  });

  it("the compose file hands each one to the runner, and a blank one keeps the default", () => {
    const compose = readFileSync(resolve("docker-compose.yml"), "utf8");
    for (const name of Object.keys(LIMITS)) expect(compose).toContain(`${name}: \${${name}:-}`);
    const blank = Object.fromEntries(Object.keys(LIMITS).map((name) => [name, ""]));
    const [with_, without] = [resolveRunnerServiceConfig({ ...ENV, ...blank }), resolveRunnerServiceConfig(ENV)];
    expect(with_).toEqual(without);
  });
});
