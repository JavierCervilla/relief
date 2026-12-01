/**
 * Pins the test_id contract against the REAL installed vitest: the argv the desk builds from
 * desk.config.json selects exactly one case, and `parseVitestJson` reads vitest's own report. Slow
 * (it spawns vitest), so it lives here and `npm run mutate` skips this folder; `npm test` runs it.
 */

import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { loadDeskConfig, resolveCommand } from "../../src/desk/config.js";
import { intake } from "../../src/desk/intake.js";
import { casePath, type RunResult } from "../../src/desk/ports.js";
import { parseVitestJson } from "../../src/desk/vitest-report.js";
import { added, proposal, world } from "../desk/intake-fakes.js";

const VITEST = resolve("node_modules/vitest/vitest.mjs");
const INNER = "inner (x.y)+?";
const META = "a.b (c)+? [d] $e ^f |g";
const SIB = "tests/sib.test.ts";

const FIXTURE = `import { describe, expect, it } from "vitest";
describe("outer", () => {
  describe(${JSON.stringify(INNER)}, () => {
    it("case one", () => { expect(1).toBe(2); });
    it("case one more", () => { expect(1).toBe(2); });
    it(${JSON.stringify(META)}, () => { expect(1).toBe(2); });
  });
});
`;

let dir: string;
const runs: Record<string, Pick<RunResult, "loadError" | "cases">> = {};

/** The relief command entry, with npx swapped for the installed vitest, plus the JSON reporter. */
function runVitest(name: string, path: string, testId: string): Promise<void> {
  const template = loadDeskConfig("desk.config.json").commands["vitest-one"] ?? [];
  const argv = resolveCommand(template, path, testId);
  expect(argv.slice(0, 2)).toEqual(["npx", "vitest"]);
  const report = join(dir, `${name}.json`);
  const args = [VITEST, ...argv.slice(2), "--reporter=json", `--outputFile=${report}`];
  const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? dir };
  return new Promise((done) => {
    // A red run exits 1: the result is read from the report, never from the exit code.
    execFile(process.execPath, args, { cwd: dir, env, timeout: 60_000 }, () => {
      let parsed: unknown = null;
      try {
        parsed = JSON.parse(readFileSync(report, "utf8"));
      } catch {
        // No report: parseVitestJson turns that into a load error.
      }
      runs[name] = parseVitestJson(parsed, dir);
      done();
    });
  });
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "desk-vitest-"));
  writeFileSync(join(dir, "fixture.test.ts"), FIXTURE);
  writeFileSync(join(dir, "broken.test.ts"), 'import "./missing.js";\nit("x", () => {});\n');
  // `vitest run tests/sib.test.ts` also runs this sibling: the path filter is a substring.
  mkdirSync(join(dir, "tests"));
  writeFileSync(join(dir, SIB), 'import { it } from "vitest";\nit("other", () => {});\n');
  writeFileSync(join(dir, `${SIB}.bak.test.ts`), 'import { expect, it } from "vitest";\nit("case", () => { expect(1).toBe(2); });\n');
  await Promise.all([
    runVitest("one", "fixture.test.ts", `outer > ${INNER} > case one`),
    runVitest("meta", "fixture.test.ts", `outer > ${INNER} > ${META}`),
    runVitest("spaces", "fixture.test.ts", `outer ${INNER} case one`),
    runVitest("broken", "broken.test.ts", "x"),
    runVitest("sibling", SIB, "case"),
  ]);
}, 90_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const ran = (name: string) => (runs[name]?.cases ?? []).filter((c) => c.status !== "skipped");

describe("test_id against real vitest", () => {
  it("the ' > ' path selects exactly that case, not «case one more»", () => {
    expect(runs.one?.loadError).toBe(false);
    expect(ran("one").map((c) => [c.ancestorTitles, c.title, c.status])).toEqual([[["outer", INNER], "case one", "failed"]]);
    expect(casePath(ran("one")[0] ?? { ancestorTitles: [], title: "" })).toBe(`outer > ${INNER} > case one`);
  });

  it("regex metacharacters in the names are matched literally", () => {
    expect(ran("meta").map(casePath)).toEqual([`outer > ${INNER} > ${META}`]);
  });

  it("the space-joined fullName form selects nothing", () => {
    expect(ran("spaces")).toEqual([]);
  });

  it("a file that does not load is a load error with no case", () => {
    expect(runs.broken).toEqual({ loadError: true, cases: [] });
  });

  it("a sibling whose path contains red_test.path runs too, and intake refuses its case", async () => {
    expect(ran("sibling").map((c) => [c.file, casePath(c), c.status])).toEqual([[`${SIB}.bak.test.ts`, "case", "failed"]]);
    const w = world();
    try {
      w.git.diff = [added(SIB), added(`${SIB}.bak.test.ts`)];
      w.runner.results = [{ exitCode: 1, output: "FAIL", root: dir, ...(runs.sibling ?? { loadError: true, cases: [] }) }];
      const base = proposal();
      const result = await intake({ ...base, red_test: { path: SIB, test_id: "case", cmd: "vitest-one" } }, w);
      expect(result.accepted ? "accepted" : result.reason).toBe("red_wrong_file");
    } finally {
      w.store.close();
    }
  });
});
