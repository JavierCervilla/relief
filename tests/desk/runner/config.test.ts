import { describe, expect, it } from "vitest";

import { RunnerConfigSchema } from "../../../src/desk/runner/config.js";

const DIGEST = `sha256:${"a".repeat(64)}`;
const BASE = {
  image: `node:22-slim@${DIGEST}`,
  cloneDir: "/srv/clone",
  cacheDir: "/srv/cache",
  workDir: "/srv/work",
  user: "1000:1000",
};

const fails = (patch: Record<string, unknown>): boolean =>
  !RunnerConfigSchema.safeParse({ ...BASE, ...patch }).success;

describe("RunnerConfigSchema", () => {
  it("fills the documented defaults", () => {
    const config = RunnerConfigSchema.parse(BASE);
    expect(config).toMatchObject({
      timeoutMs: 300_000,
      depsTimeoutMs: 600_000,
      memory: "1g",
      cpus: 1,
      pidsLimit: 256,
      tmpfsSize: "256m",
      maxOutputBytes: 1024 * 1024,
      reportTmpfsSize: "16m",
      depsTmpfsSize: "2g",
      depsMaxFiles: 200_000,
      maxCacheEntries: 32,
      maxCheckoutBytes: 256 * 1024 * 1024,
      hostEnv: {},
    });
  });

  it("requires the image pinned by digest", () => {
    expect(fails({ image: "node:22-slim" })).toBe(true);
    expect(fails({ image: `node@${DIGEST}` })).toBe(false);
    expect(fails({ image: `-v@${DIGEST}` })).toBe(true);
    expect(fails({ image: `node@sha256:${"a".repeat(63)}` })).toBe(true);
  });

  it("refuses root, by uid or by gid, and a user name", () => {
    expect(fails({ user: "0:1000" })).toBe(true);
    expect(fails({ user: "1000:0" })).toBe(true);
    expect(fails({ user: "node" })).toBe(true);
    expect(fails({ user: "00:1" })).toBe(true);
  });

  it("takes only plain absolute paths: no `:`, `,` or `..`", () => {
    expect(fails({ cloneDir: "srv/clone" })).toBe(true);
    expect(fails({ cacheDir: "/srv/a:b" })).toBe(true);
    expect(fails({ workDir: "/srv/a,b" })).toBe(true);
    expect(fails({ workDir: "/srv/../etc" })).toBe(true);
    expect(fails({ depsCaFile: "/etc/ssl/ca.pem" })).toBe(false);
  });

  it("bounds the limits and refuses unknown keys", () => {
    expect(fails({ timeoutMs: 999 })).toBe(true);
    expect(fails({ memory: "1t" })).toBe(true);
    expect(fails({ pidsLimit: 8 })).toBe(true);
    expect(fails({ cpus: 0 })).toBe(true);
    expect(fails({ maxOutputBytes: 10 })).toBe(true);
    expect(fails({ reportTmpfsSize: "0m" })).toBe(true);
    expect(fails({ depsTmpfsSize: "2t" })).toBe(true);
    expect(fails({ depsMaxFiles: 10 })).toBe(true);
    expect(fails({ maxCacheEntries: 0 })).toBe(true);
    expect(fails({ maxCheckoutBytes: 1024 })).toBe(true);
    expect(fails({ network: "host" })).toBe(true);
    expect(fails({ hostEnv: { LD_PRELOAD: "/x.so" } })).toBe(true);
  });
});
