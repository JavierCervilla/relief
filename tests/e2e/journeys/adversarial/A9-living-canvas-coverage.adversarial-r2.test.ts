/**
 * RELE-64 round 2, adversarial pass. The promise: «Sigue vigilado todo lo que cambia una pantalla» —
 * what the web imports, and what answers the routes the web calls; the route table is silent, so the
 * coverage test pins every route the web calls instead.
 *
 * Each case copies the files the coverage test reads into a throwaway repo, applies one change a
 * person could make, and runs `living-canvas.coverage.test.ts` there. The change alters what a screen
 * gets, so the coverage test should go red. `it.fails` is an open hardening finding: its body asserts
 * the promise, so it goes red the day the coverage test catches the change (then drop `.fails`).
 * The two plain cases prove the harness: a clean copy is green and a change the test pins is red.
 */

import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import { afterAll, describe, expect, it } from "vitest";

const ROOT = resolve(".");
const COPIED = [
  "src", ".living-canvas", "package.json", "package-lock.json", "tsconfig.json", "vitest.config.ts",
  "web/src", "web/index.html", "web/pages", "web/package.json", "web/package-lock.json", "web/tsconfig.json",
  "web/vite.config.ts", "scripts/demo-desk.mjs", "docs/contracts/examples",
  "tests/docs/living-canvas.coverage.test.ts",
];
const made: string[] = [];

type Edit = (dir: string) => void;

/** A throwaway repo with the coverage test's inputs, `edit` applied, its files in the git index. */
function copyWith(edit: Edit): string {
  const dir = mkdtempSync(join(tmpdir(), "relevo-canvas-adv-"));
  made.push(dir);
  for (const path of COPIED) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    cpSync(join(ROOT, path), join(dir, path), { recursive: true });
  }
  symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
  edit(dir);
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["add", "-A"], { cwd: dir });
  return dir;
}

/** Whether the coverage test is green in `dir`. */
function coverageGreen(dir: string): boolean {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("VITEST")));
  try {
    execFileSync(join(ROOT, "node_modules/.bin/vitest"), ["run", "tests/docs/living-canvas.coverage.test.ts"],
      { cwd: dir, env, stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

function replaceIn(file: string, from: string, to: string): Edit {
  return (dir) => {
    const path = join(dir, file);
    const text = readFileSync(path, "utf8");
    if (!text.includes(from)) throw new Error(`${file} no longer has ${from}`);
    writeFileSync(path, text.replace(from, to));
  };
}

function appendTo(file: string, text: string): Edit {
  return (dir) => writeFileSync(join(dir, file), readFileSync(join(dir, file), "utf8") + text);
}

const ROUTES = "src/http/routes.ts";
const SLOW = 60_000;

afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

describe("harness: the coverage test runs in the copy and can go red", () => {
  it("a clean copy is green", () => {
    expect(coverageGreen(copyWith(() => undefined))).toBe(true);
  }, SLOW);

  it("a change of the inbox's scopes in the route table is red (a change the test pins)", () => {
    const edit = replaceIn(ROUTES, "scopes: READERS, body: null, agentHeaders: false, run: inboxHandler",
      "scopes: HUMAN, body: null, agentHeaders: false, run: inboxHandler");
    expect(coverageGreen(copyWith(edit))).toBe(false);
  }, SLOW);

  // An `it.fails` case whose edit no longer applies would pass for the wrong reason: its anchors are checked here.
  it("every edit below still finds its anchor", () => {
    const routes = readFileSync(join(ROOT, ROUTES), "utf8");
    for (const anchor of ["decision(PublishRequestSchema, publishHandler)", "run: inboxHandler }",
      '  ["POST /desk/v1/units", PROPOSE_ROUTE],\n']) {
      expect(routes, anchor).toContain(anchor);
    }
    expect(readFileSync(join(ROOT, "web/src/api/units.ts"), "utf8")).toContain("const UNITS = \"/desk/v1/units\";");
    expect(readFileSync(join(ROOT, "src/desk/judge/report.ts"), "utf8")).toContain("export const MAX_TITLE_CHARS");
  });
});

describe("A9 ·a web route answered by other code than before, with the coverage test green", () => {
  // Publish and reject swapped in the route table: «Publicar» would reject. Both handlers live in a watched file,
  // so «answered by a function of a watched module» still holds.
  it.fails("swapping the handlers of publish and reject turns the coverage test red", () => {
    const edit = replaceIn(ROUTES, "decision(PublishRequestSchema, publishHandler)",
      "decision(PublishRequestSchema, rejectHandler)");
    expect(coverageGreen(copyWith(edit))).toBe(false);
  }, SLOW);

  // The inbox's counters answered by the unit list: the shell's counts no longer parse.
  it.fails("binding GET /desk/v1/inbox to unitsHandler turns the coverage test red", () => {
    const edit = replaceIn(ROUTES, "run: inboxHandler }", "run: unitsHandler }");
    expect(coverageGreen(copyWith(edit))).toBe(false);
  }, SLOW);

  // A new `:id` route written next to `POST /desk/v1/units` in ROUTES comes first in PARAM_ROUTES and takes
  // `/units/U-1/publish` and `/units/U-1/reject` (tests/http/decide.test.ts goes red with it); ROUTE_TABLE.get()
  // still returns the right entries, and matchRoute, which actually serves them, is never asked.
  it.fails("a new param route that shadows publish and reject turns the coverage test red", () => {
    const edit = replaceIn(ROUTES, '  ["POST /desk/v1/units", PROPOSE_ROUTE],\n',
      '  ["POST /desk/v1/units", PROPOSE_ROUTE],\n' +
      '  ["POST /desk/v1/units/:id", { scopes: PROPOSER, body: null, agentHeaders: false, run: proposeHandler }],\n');
    expect(coverageGreen(copyWith(edit))).toBe(false);
  }, SLOW);
});

describe("A3 · what the web reaches but the coverage test does not see", () => {
  // The web already builds `${UNITS}/${id}/${kind}`; a call to `/units/:id/submissions` written the same way is
  // read as `/desk/v1/units` by the «every desk path the web names» check, so its scopes are never pinned.
  it.fails("a web call to a units sub-route missing from WEB_ROUTES turns the coverage test red", () => {
    const edit = appendTo("web/src/api/units.ts", [
      "",
      "export function getSubmissions(fetchFn: Fetch, id: string): Promise<Result<unknown>> {",
      "  const path = `${UNITS}/${encodeURIComponent(id)}/submissions`;",
      "  return call(fetchFn, { method: \"GET\", path } as const, null);",
      "}",
      "",
    ].join("\n"));
    expect(coverageGreen(copyWith(edit))).toBe(false);
  }, SLOW);

  // SILENT prunes the web's walk too: a constant the web imports from the judge's report module joins the bundle,
  // and the file stays unwatched, so changing MAX_TITLE_CHARS there changes a screen with the gate green.
  it.fails("a web import of a SILENT module turns the coverage test red (or makes it watched)", () => {
    const edit = appendTo("web/src/api/units.ts", [
      "",
      "export { MAX_TITLE_CHARS } from \"../../../src/desk/judge/report.js\";",
      "",
    ].join("\n"));
    expect(coverageGreen(copyWith(edit))).toBe(false);
  }, SLOW);
});
