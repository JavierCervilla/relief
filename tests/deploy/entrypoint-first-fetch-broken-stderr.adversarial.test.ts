import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, expect, it } from "vitest";

// A `git` whose fetch fails with git's own status 128 after a short wait,
// long enough for the stderr reader below to be gone.
const STUB =
  '#!/bin/sh\nfor a; do [ "$a" = fetch ] && { sleep 0.5; exit 128; }; done\n' +
  "exit 0\n";

let dir = "";
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = "";
});

it("a first fetch failure keeps its exit status when stderr is a broken pipe", () => {
  dir = mkdtempSync(join(tmpdir(), "relevo-adv-"));
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(join(bin, "git"), STUB);
  chmodSync(join(bin, "git"), 0o755);
  const statusFile = join(dir, "status");
  const entry = resolve("deploy/entrypoint.sh");
  // stderr goes into a pipe whose reader (`:`) exits at once: a broken
  // stderr, which the entrypoint says must not change the exit status.
  const script =
    `{ sh "${entry}" true 2>&1 >/dev/null; echo $? > "${statusFile}"; } | :`;
  spawnSync("sh", ["-c", script], {
    encoding: "utf8",
    timeout: 20_000,
    env: {
      PATH: `${bin}:${process.env.PATH ?? ""}`,
      RELEVO_SYNC_DIR: join(dir, "clone"),
      RELEVO_SYNC_URL: "https://example.invalid/relief.git",
      RELEVO_SYNC_TIMEOUT: "10",
    },
  });
  expect(readFileSync(statusFile, "utf8").trim()).toBe("128");
});
