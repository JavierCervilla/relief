import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, it } from "vitest";

// A `git` whose fetch fails at once with git's own failure status (128), as
// a remote that does not exist does. No network, no real git.
const STUB = '#!/bin/sh\nfor a; do [ "$a" = fetch ] && exit 128; done\nexit 0\n';

let dir = "";
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

it("a failed first fetch keeps its exit status when the container has no stderr", () => {
  dir = mkdtempSync(join(tmpdir(), "relevo-adv-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "git"), STUB);
  chmodSync(join(bin, "git"), 0o755);
  // fd 2 closed before the entrypoint starts: the failure message cannot be
  // written, and the exit status must still be the fetch's own.
  const result = spawnSync(
    "sh",
    ["-c", 'exec 2>&-; exec sh deploy/entrypoint.sh true'],
    {
      encoding: "utf8",
      timeout: 10_000,
      env: {
        PATH: `${bin}:${process.env.PATH ?? ""}`,
        RELEVO_SYNC_DIR: join(dir, "clone"),
        RELEVO_SYNC_URL: "https://example.invalid/relief.git",
        RELEVO_SYNC_TIMEOUT: "5",
      },
    },
  );
  expect(result.status).toBe(128);
});
