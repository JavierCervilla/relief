/**
 * The living canvas's gate watches what the screens are made of (RELE-42, narrowed in RELE-64). `.living-canvas/lock.mjs
 * check` only goes red for a file its `ui` globs match, so `ui` must cover every file the web's bundle imports, directly
 * or through others (the web imports the desk's zod schemas from `src/desk/`): a `ui` narrower than the bundle let a
 * changed schema empty the shell's counters with the gate green. The import graph is walked here from the web and every
 * file reached outside `tests/` must be watched. The demo desk that draws the canvas's data runs the whole built desk,
 * but only what shapes the answers the screens read is watched: the modules it loads by name, the read and decide
 * handlers, the session and its sign-in, and the store reads (listed in `config.json`, file by file, so a rename
 * leaves a dead glob that `lock.mjs` refuses). The judge, the forge adapter, intake and the runner paint nothing, and a
 * change there must not ask for a new canvas: before RELE-64 every desk unit left `main` red, since a unit cannot
 * restamp the lock.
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
  const reached = closure(webSources(join(ROOT, "web/src")));
  const demo = join(ROOT, "scripts/demo-desk.mjs");
  const loadedByDemo = importsOf(demo).map((path) => relative(ROOT, path));

  it("the walk reaches the desk's schemas through the web, and the demo desk loads the store and the server", () => {
    expect(reached).toContain("src/desk/readings.ts");
    expect(reached).toContain("src/desk/primitives.ts");
    expect(loadedByDemo).toContain("src/desk/store/sqlite-store.ts");
    expect(loadedByDemo).toContain("src/http/server.ts");
  });

  it("every file the web reaches outside tests, what the demo loads, and every build file is watched", () => {
    const outsideTests = [...reached].filter((path) => !path.startsWith("tests/") && !/\.test\.tsx?$/.test(path));
    const unwatched = [...outsideTests, ...loadedByDemo, ...BUILD_FILES].filter((path) => !watches(path));
    expect(unwatched).toEqual([]);
  });

  // RELE-64: what shapes the answers the screens read stays watched; the parts of the desk that paint nothing do not.
  it("a read handler, the session, a store read and a schema are watched", () => {
    const shaping = ["src/http/readings-handlers.ts", "src/http/decide-handlers.ts", "src/http/session.ts",
      "src/http/oauth/login-config.ts", "src/desk/store/unit-list-ops.ts", "src/desk/protocol.ts"];
    expect(shaping.filter((path) => !watches(path))).toEqual([]);
  });

  it("the judge, the forge adapter, intake and the runner are not watched", () => {
    const silent = ["src/desk/judge/judge.ts", "src/desk/github/checks.ts", "src/desk/intake.ts",
      "src/desk/intake-red.ts", "src/desk/runner/checkout.ts", "src/http/judge-wiring.ts", "src/http/routes.ts"];
    expect(silent.filter((path) => existsSync(join(ROOT, path)))).toEqual(silent);
    expect(silent.filter((path) => watches(path))).toEqual([]);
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

  // `online` is every other shell board, which waits for the counters instead of the dot.
  const CONN_WITHOUT_BOARD = new Set(["online"]);
  it("every ConnState but online has a shell board that waits for it", () => {
    const conn = readFileSync(join(ROOT, "web/src/shell/connection.ts"), "utf8");
    const states = (conn.match(/export type ConnState = ([^;]+);/)?.[1] ?? "").match(/"([a-z]+)"/g)?.map((s) => s.slice(1, -1)) ?? [];
    expect(states).toContain("retrying");
    expect(states.filter((s) => !CONN_WITHOUT_BOARD.has(s) && !screens.includes(`data-state="${s}"`))).toEqual([]);
  });
});
