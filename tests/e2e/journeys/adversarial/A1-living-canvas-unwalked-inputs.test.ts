/**
 * Adversarial pass on RELE-42, round 2 (qa-adversario): the living canvas's gate and the test that
 * keeps its `ui` as wide as the web. The promise: a PR that changes what a screen shows turns
 * `lock.mjs check` red, and `living-canvas.coverage.test.ts` fails when a file the web or the demo
 * desk pulls in is not watched. Each case runs in a throwaway copy of the repo (`git init`, never a
 * commit): it adds an input of a kind a real web picks up, stamps, edits that input, and asks both.
 * `it.fails` is a reproduced break left for fix forward: its body asserts the wanted behaviour and
 * turns red once fixed, to be flipped to `it`. The `it` cases are probes that held.
 */

import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = resolve(".");
const VITEST = join(ROOT, "node_modules/vitest/vitest.mjs");
const COVERAGE = "tests/docs/living-canvas.coverage.test.ts";

type Change = { add: Record<string, string>; wire?: (dir: string) => void; edit: (dir: string) => void };
type Outcome = { coverage: number | null; staleCheck: number | null; output: string };

function write(dir: string, path: string, text: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), text);
}

function rewrite(dir: string, path: string, from: string, to: string): void {
  const text = readFileSync(join(dir, path), "utf8");
  if (!text.includes(from)) throw new Error(`fixture drift: «${from}» not in ${path}`);
  writeFileSync(join(dir, path), text.replace(from, to));
}

const lock = (dir: string, command: string) =>
  spawnSync("node", [".living-canvas/lock.mjs", command], { cwd: dir, encoding: "utf8" });

/** Adds the input, stamps, runs the coverage test, edits the input and runs the gate. */
function afterEditing(change: Change): Outcome {
  const dir = mkdtempSync(join(tmpdir(), "rele42-adv-"));
  try {
    cpSync(ROOT, dir, { recursive: true, filter: (src) => !/[/\\](\.git|node_modules|dist)$/.test(src) });
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
    spawnSync("git", ["init", "-q", dir]);
    for (const [path, text] of Object.entries(change.add)) write(dir, path, text);
    change.wire?.(dir);
    const stamped = lock(dir, "stamp");
    if (stamped.status !== 0) throw new Error(`stamp failed: ${stamped.stdout}`);
    const run = spawnSync("node", [VITEST, "run", COVERAGE], { cwd: dir, encoding: "utf8", env: { ...process.env, CI: "1" } });
    change.edit(dir);
    const check = lock(dir, "check");
    return { coverage: run.status, staleCheck: check.status, output: check.stdout };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The wanted behaviour: the coverage test refuses the tree, or the edit turns the gate red. */
function expectCaught(outcome: Outcome): void {
  expect(outcome.coverage !== 0 || outcome.staleCheck === 1, outcome.output).toBe(true);
}

describe("A1 · the gate and its coverage test miss what the web pulls in without a relative TS import", () => {
  it.fails(
    "H1 · a Vite query import (`?raw`) of a file outside `ui` is dropped by the walk, and editing that file keeps the gate green",
    () => {
      expectCaught(
        afterEditing({
          add: { "web/src/join-help.ts": 'import joinText from "../../JOIN.md?raw";\n\nexport const JOIN_HELP: string = joinText;\n' },
          edit: (dir) => writeFileSync(join(dir, "JOIN.md"), `${readFileSync(join(dir, "JOIN.md"), "utf8")}\nOne more rule.\n`),
        }),
      );
    },
    120_000,
  );

  it.fails(
    "H2 · a file in Vite's public dir (`web/public/`), linked from index.html, is not watched, and editing it keeps the gate green",
    () => {
      expectCaught(
        afterEditing({
          add: { "web/public/favicon.svg": '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1" fill="red"/></svg>\n' },
          wire: (dir) => rewrite(dir, "web/index.html", "<title>Relevo</title>", '<title>Relevo</title>\n    <link rel="icon" href="/favicon.svg" />'),
          edit: (dir) => {
            rewrite(dir, "web/public/favicon.svg", "red", "blue");
          },
        }),
      );
    },
    120_000,
  );

  it.fails(
    "H3 · a mock module that `.living-canvas/screens.mjs` imports from tests/ is not walked nor watched, and editing it keeps the gate green",
    () => {
      const shared = "tests/e2e/journeys/mocks.mjs";
      expectCaught(
        afterEditing({
          add: { [shared]: 'export const BUSY = "the desk is busy";\n' },
          wire: (dir) => {
            const screens = ".living-canvas/screens.mjs";
            rewrite(dir, screens, 'import { fileURLToPath } from "node:url";', 'import { fileURLToPath } from "node:url";\nimport { BUSY } from "../tests/e2e/journeys/mocks.mjs";');
            // The refused sign-out's body now takes its reason from the shared mock.
            rewrite(
              dir,
              screens,
              `body: '{"error":"unavailable","reason":"the desk is busy"}'`,
              "body: JSON.stringify({ error: \"unavailable\", reason: BUSY })",
            );
          },
          edit: (dir) => rewrite(dir, shared, "is busy", "is on fire"),
        }),
      );
    },
    120_000,
  );

  it("held · an edit to a desk schema the web imports (src/desk/readings.ts) turns the gate red", () => {
    const outcome = afterEditing({
      add: {},
      edit: (dir) => writeFileSync(join(dir, "src/desk/readings.ts"), `${readFileSync(join(dir, "src/desk/readings.ts"), "utf8")}// x\n`),
    });
    expect(outcome.coverage).toBe(0);
    expect(outcome.staleCheck).toBe(1);
  }, 120_000);
});
