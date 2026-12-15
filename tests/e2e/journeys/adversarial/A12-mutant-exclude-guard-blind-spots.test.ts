/**
 * Adversarial pass on RELE-65, round 2 (qa-adversario): the guard of MUTANT_RUN_EXCLUDES.
 *
 * Promise (RELE-65, tests/integration/mutate-battery.test.ts): a test outside tests/integration
 * that reads the battery's list goes red under every mutant, so the guard fails unless that test
 * is in MUTANT_RUN_EXCLUDES. The guard matches files by their text and by a path prefix, while
 * vitest excludes the test files it runs, so two readers stay in every mutant run with the guard
 * green:
 *
 * 1. A shared helper holds the path. The guard names the helper, not the test that imports it;
 *    listing the helper, which is what the guard's output asks for, turns it green, and vitest's
 *    `--exclude <helper>` leaves the importing test in the mutant runs.
 * 2. A folder whose name starts with `integration` (`tests/integration-adv/`): the guard skips it
 *    by prefix, but the battery only excludes `tests/integration/**`.
 *
 * Each case runs the real guard on a throwaway copy holding only the guard, mutate.mjs and the
 * reader, so no mutant of the battery can turn this file red. Fixed in RELE-62: the guard refuses
 * a reader that is not a test file and matches `tests/integration/` with its separator.
 */

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const ROOT = resolve(".");
// Spelled in parts so this file is not itself a reader for the guard: it reads only its copy.
const LIST = ["mutations", "json"].join(".");
const GUARD = "tests/integration/mutate-battery.test.ts";
const A12 = "tests/e2e/journeys/adversarial/A12-battery-anchors-on-head.test.ts";
const READS = `readFileSync("scripts/${LIST}", "utf8")`;

let dir = "";

afterEach(() => {
  if (dir !== "") rmSync(dir, { recursive: true, force: true });
  dir = "";
});

function put(box: string, file: string, text: string): void {
  mkdirSync(dirname(join(box, file)), { recursive: true });
  writeFileSync(join(box, file), text);
}

/** A copy with the guard, mutate.mjs (its list extended by `listed`) and the given files. */
function sandbox(files: Record<string, string>, listed: string[] = []): string {
  dir = mkdtempSync(join(tmpdir(), "rele65-r2-"));
  for (const file of [GUARD, "scripts/mutate.mjs", "scripts/mutant-targets.mjs", "vitest.config.ts"]) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    copyFileSync(join(ROOT, file), join(dir, file));
  }
  const script = join(dir, "scripts/mutate.mjs");
  const extra = listed.map((file) => `  "${file}",\n`).join("");
  writeFileSync(script, readFileSync(script, "utf8").replace("const MUTANT_RUN_EXCLUDES = [\n", (m) => m + extra));
  writeFileSync(join(dir, "package.json"), '{ "type": "module" }\n');
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
  put(dir, `scripts/${LIST}`, "[]");
  put(dir, A12, `// reads ${LIST}\n`);
  for (const [file, text] of Object.entries(files)) put(dir, file, text);
  return dir;
}

/** Exit status of the guard alone, run by vitest in the copy. */
function guard(box: string): number | null {
  const run = spawnSync(process.execPath, ["node_modules/vitest/vitest.mjs", "run", GUARD, "-t", "every test outside"], {
    cwd: box, encoding: "utf8",
  });
  return run.status;
}

describe("A12 · a reader of the battery's list cannot stay in the mutant runs with the guard green", () => {
  // Control: the same copy with a direct reader proves the guard runs here and can go red.
  it("the guard goes red on a direct reader left out of the list", () => {
    const box = sandbox({
      "tests/unit/anchors.test.ts":
        `import { readFileSync } from "node:fs";\nimport { expect, it } from "vitest";\n` +
        `it("reads the battery", () => { expect(${READS}).toBe("[]"); });\n`,
    });
    expect(guard(box)).toBe(1);
  }, 60_000);

  it("a test that reads the list through a shared helper", () => {
    const box = sandbox({
      "tests/support/battery.ts": `import { readFileSync } from "node:fs";\nexport const battery = () => ${READS};\n`,
      "tests/unit/anchors.test.ts":
        'import { expect, it } from "vitest";\nimport { battery } from "../support/battery";\n' +
        'it("reads the battery", () => { expect(battery()).toBe("[]"); });\n',
    }, ["tests/support/battery.ts"]);
    expect(guard(box)).not.toBe(0);
  }, 60_000);

  it("a test in a folder whose name starts with integration", () => {
    const box = sandbox({
      "tests/integration-adv/anchors.test.ts":
        `import { readFileSync } from "node:fs";\nimport { expect, it } from "vitest";\n` +
        `it("reads the battery", () => { expect(${READS}).toBe("[]"); });\n`,
    });
    expect(guard(box)).not.toBe(0);
  }, 60_000);
});
