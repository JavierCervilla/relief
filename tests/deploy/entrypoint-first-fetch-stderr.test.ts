import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

// A `git` that never finishes a fetch, so the first fetch is cut by
// RELEVO_SYNC_TIMEOUT without needing a real remote or a real git.
const STUB = '#!/bin/sh\nfor a; do [ "$a" = fetch ] && exec sleep 30; done\nexit 0\n';

let dir = "";
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

it("a first fetch cut by its time limit says so on stderr before the container stops", () => {
  dir = mkdtempSync(join(tmpdir(), "relevo-u1-"));
  const bin = join(dir, "bin");
  spawnSync("mkdir", ["-p", bin]);
  writeFileSync(join(bin, "git"), STUB);
  chmodSync(join(bin, "git"), 0o755);
  const result = spawnSync("sh", ["deploy/entrypoint.sh", "true"], {
    encoding: "utf8",
    timeout: 20_000,
    env: {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      RELEVO_SYNC_DIR: join(dir, "clone"),
      RELEVO_SYNC_URL: "https://example.invalid/relief.git",
      RELEVO_SYNC_TIMEOUT: "1",
    },
  });
  expect(result.status).not.toBe(0);
  expect(result.stderr).toMatch(/relevo-entrypoint: .*fetch/);
});
