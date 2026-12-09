/**
 * The living canvas's gate watches what the web is made of (RELE-42). `.living-canvas/lock.mjs check` only goes red
 * for a file its `ui` globs match, so `ui` must cover every file the web's bundle imports, directly or through others
 * (the web imports the desk's zod schemas from `src/desk/`), and every file the demo desk that draws the canvas's
 * data runs (`scripts/demo-desk.mjs` loads the built desk, `dist/<x>.js`, whose source is `src/<x>.ts`). The import
 * graph is walked here from both roots, following relative imports, and every file reached outside `tests/` must be
 * watched: a `ui` narrower than the bundle let a changed schema empty the shell's counters with the gate green.
 */

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = resolve(".");
const CONFIG = JSON.parse(readFileSync(".living-canvas/config.json", "utf8")) as { ui: string[]; exclude: string[] };
/** The gate's own matcher, so the test reads `ui` and `exclude` exactly as `check` does. */
const lock = (await import(join(ROOT, ".living-canvas/lock.mjs"))) as {
  watcher: (config: { ui: string[]; exclude: string[] }) => (path: string) => boolean;
};

/** Specifiers of the static and dynamic imports and re-exports of a source file. */
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g;
/** demo-desk.mjs's `load("desk/x.js")`: the built `dist/desk/x.js`, whose source is `src/desk/x.ts`. */
const LOAD = /\bload\(\s*["']([^"']+)["']\s*\)/g;

function resolveSource(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec);
  const tries = [base, base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".tsx"), `${base}.ts`, `${base}.tsx`];
  return tries.find((path) => existsSync(path) && !path.endsWith("/")) ?? null;
}

function importsOf(file: string): string[] {
  const text = readFileSync(file, "utf8");
  const relativeSpecs = [...text.matchAll(IMPORT)].map((m) => m[1] ?? "").filter((s) => s.startsWith("."));
  const loaded = [...text.matchAll(LOAD)].map((m) => join(ROOT, "src", (m[1] ?? "").replace(/\.js$/, ".ts")));
  const reached = relativeSpecs.map((spec) => resolveSource(file, spec)).filter((p): p is string => p !== null);
  return [...reached, ...loaded.filter((path) => existsSync(path))];
}

function closure(roots: string[]): Set<string> {
  const seen = new Set<string>();
  const queue = [...roots];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (seen.has(file)) continue;
    seen.add(file);
    queue.push(...importsOf(file));
  }
  return new Set([...seen].map((path) => relative(ROOT, path)));
}

function webSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return webSources(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** What builds the web and serves it, besides the sources: the manifests that pin zod, preact and the fonts. */
const BUILD_FILES = [
  "package.json",
  "package-lock.json",
  "web/package.json",
  "web/package-lock.json",
  "web/tsconfig.json",
  "web/vite.config.ts",
  "web/index.html",
  "src/http/web.ts",
  ".living-canvas/screens.mjs",
];

describe("the living canvas watches everything the web is made of", () => {
  const watches = lock.watcher(CONFIG);
  const reached = closure([...webSources(join(ROOT, "web/src")), join(ROOT, "scripts/demo-desk.mjs")]);

  it("the walk reaches the desk's schemas through the web, and the desk's store through the demo desk", () => {
    expect(reached).toContain("src/desk/readings.ts");
    expect(reached).toContain("src/desk/primitives.ts");
    expect(reached).toContain("src/desk/store/sqlite-store.ts");
    expect(reached).toContain("src/http/server.ts");
  });

  it("every file reached outside tests, and every build file, is watched by ui minus exclude", () => {
    const outsideTests = [...reached].filter((path) => !path.startsWith("tests/") && !/\.test\.tsx?$/.test(path));
    const unwatched = [...outsideTests, ...BUILD_FILES].filter((path) => !watches(path));
    expect(unwatched).toEqual([]);
  });
});

/**
 * RELE-42 round 3 (H4): the canvas's board list is written by hand, so a state the web can paint went missing.
 * Every kind of SignInState needs a «Sign in» board, and every link state of the shell needs a shell board.
 */
describe("the living canvas has a board for every state the web can paint", () => {
  const screens = readFileSync(join(ROOT, ".living-canvas/screens.mjs"), "utf8");
  const camel = (kind: string): string => kind.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

  it("every kind of SignInState is a key of SIGN_IN", () => {
    const union = readFileSync(join(ROOT, "web/src/auth/sign-in-state.ts"), "utf8");
    const kinds = [...union.matchAll(/kind: "([a-z-]+)"/g)].map((m) => m[1] as string);
    const block = screens.slice(screens.indexOf("const SIGN_IN = {"), screens.indexOf("\n};", screens.indexOf("const SIGN_IN = {")));
    const keys = new Set([...block.matchAll(/^ {2}(\w+): \{/gm)].map((m) => m[1]));
    expect(kinds.length).toBeGreaterThan(0);
    expect(kinds.filter((kind) => !keys.has(camel(kind)))).toEqual([]);
  });

  // `offline` needs two missed reads 30 s apart; RELE-49 tracks its board.
  const CONN_WITHOUT_BOARD = new Set(["online", "offline"]);
  it("every ConnState but online and offline has a shell board that waits for it", () => {
    const conn = readFileSync(join(ROOT, "web/src/shell/connection.ts"), "utf8");
    const states = (conn.match(/export type ConnState = ([^;]+);/)?.[1] ?? "").match(/"([a-z]+)"/g)?.map((s) => s.slice(1, -1)) ?? [];
    expect(states).toContain("retrying");
    expect(states.filter((s) => !CONN_WITHOUT_BOARD.has(s) && !screens.includes(`data-state="${s}"`))).toEqual([]);
  });
});
