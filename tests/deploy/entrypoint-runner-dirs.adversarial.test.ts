import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

let dir = "";
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

it("the entrypoint makes both runner directories on a fresh volume", () => {
  dir = mkdtempSync(join(tmpdir(), "relevo-adv-"));
  const cache = join(dir, "fresh", "cache");
  const work = join(dir, "fresh", "work");
  const result = spawnSync("sh", ["deploy/entrypoint.sh", "true"], {
    encoding: "utf8",
    timeout: 10_000,
    env: { PATH: process.env.PATH ?? "", RELEVO_RUNNER_CACHE_DIR: cache, RELEVO_RUNNER_WORK_DIR: work },
  });
  expect(result.status).toBe(0);
  expect(existsSync(work)).toBe(true);
  expect(existsSync(cache)).toBe(true);
});
