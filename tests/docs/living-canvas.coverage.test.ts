/**
 * The living canvas's gate watches what the screens are made of (RELE-42, narrowed in RELE-64). `.living-canvas/lock.mjs
 * check` only goes red for a file its `ui` globs match. The web's bundle imports the desk's zod schemas, and the demo
 * desk that draws the canvas's data runs the built desk, so a screen depends on two import graphs: the web's, and the
 * desk's from what answers the routes the web calls. Both are walked here; the desk's walk stops only at SILENT, the
 * parts that paint nothing (the judge, the forge adapter, intake, the runner, and the route table with the handlers of
 * routes no screen calls). `ui` must name exactly the `src/` files reached: one missing lets a changed answer pass with
 * the gate green, one extra turns `main` red for a change no screen shows (before RELE-64 every desk unit did, since a
 * unit cannot restamp the lock). The route table is silent, so every route the web calls is pinned here: its scopes,
 * and a handler exported by a file the walk reached.
 */

import { execFileSync } from "node:child_process";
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

/**
 * What paints nothing, never walked and never watched. Each entry says why. The route table (`routes.ts`) only binds
 * paths to handlers: the bindings of the routes the web calls are pinned by WEB_ROUTES below instead.
 */
const SILENT = [
  "src/desk/judge/", // decides verdicts; a screen reads the verdict through the store
  "src/desk/github/", // the forge adapter
  "src/desk/runner/", // runs batteries in the runner service
  "src/desk/intake.ts", // checks a proposal before it is stored
  "src/desk/intake-red.ts",
  "src/http/judge-wiring.ts",
  "src/http/routes.ts",
  "src/http/main.ts", // process start-up: config and wiring
];
const silent = (path: string): boolean => SILENT.some((entry) => (entry.endsWith("/") ? path.startsWith(entry) : path === entry));

function walk(roots: string[]): Set<string> {
  const seen = new Set<string>();
  const queue = [...roots];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    const rel = relative(ROOT, file);
    if (seen.has(rel) || silent(rel)) continue;
    seen.add(rel);
    queue.push(...importsOf(file));
  }
  return seen;
}

/** Every route the web calls, with the scopes it is served to. A change here changes who sees which screen. */
const WEB_ROUTES: Record<string, readonly string[]> = {
  "GET /desk/v1/inbox": ["reader", "human"],
  "GET /desk/v1/units": ["reader", "human"],
  "GET /desk/v1/units/:id": ["agent", "reader", "human"],
  "POST /desk/v1/units/:id/publish": ["human"],
  "POST /desk/v1/units/:id/reject": ["human"],
  "GET /desk/v1/login": ["public"],
  "POST /desk/v1/session": ["person"],
  "GET /desk/v1/session": ["human"],
  "DELETE /desk/v1/session": ["human"],
};
/** The modules that answer them: the walk of the desk starts here and at what the demo desk loads. */
const HANDLERS = ["src/http/readings-handlers.ts", "src/http/decide-handlers.ts", "src/http/session.ts"];

describe("the living canvas watches exactly what the screens are made of", () => {
  const watches = lock.watcher(CONFIG);
  const demo = join(ROOT, "scripts/demo-desk.mjs");
  const roots = [...webSources(join(ROOT, "web/src")), demo, ...HANDLERS.map((path) => join(ROOT, path))];
  const reached = [...walk(roots)].filter((path) => !path.startsWith("tests/") && !/\.test\.tsx?$/.test(path));
  const reachedSrc = reached.filter((path) => path.startsWith("src/"));

  it("the walk reaches the schemas through the web, and the store, server and unit detail through the desk", () => {
    for (const path of ["src/desk/readings.ts", "src/desk/primitives.ts", "src/desk/store/sqlite-store.ts",
      "src/http/server.ts", "src/desk/approval-hash.ts", "src/desk/store/decision-ops.ts", "src/http/body.ts"]) {
      expect(reached).toContain(path);
    }
  });

  it("every file reached and every build file is watched", () => {
    expect([...reached, ...BUILD_FILES].filter((path) => !watches(path))).toEqual([]);
  });

  it("no src file is watched that the walk does not reach", () => {
    const tracked = execFileSync("git", ["ls-files", "src"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
    const extra = tracked.filter((path) => watches(path) && !reachedSrc.includes(path) && !BUILD_FILES.includes(path));
    expect(extra).toEqual([]);
  });

  it("the judge, the forge adapter, intake, the runner and the route table are not watched", () => {
    const samples = ["src/desk/judge/judge.ts", "src/desk/github/checks.ts", "src/desk/intake.ts",
      "src/desk/runner/checkout.ts", "src/http/judge-wiring.ts", "src/http/routes.ts"];
    expect(samples.filter((path) => existsSync(join(ROOT, path)))).toEqual(samples);
    expect(samples.filter((path) => watches(path))).toEqual([]);
  });

  it("every route the web calls keeps its scopes and is answered by a function of a watched module", async () => {
    const { ROUTE_TABLE } = (await import(join(ROOT, "src/http/routes.ts"))) as {
      ROUTE_TABLE: ReadonlyMap<string, { scopes: readonly string[]; run?: unknown; serve?: unknown; exchange?: unknown }>;
    };
    const watchedHttp = reachedSrc.filter((path) => path.startsWith("src/http/"));
    const exported = new Set<unknown>();
    for (const path of watchedHttp) for (const value of Object.values(await import(join(ROOT, path)))) exported.add(value);
    for (const [key, scopes] of Object.entries(WEB_ROUTES)) {
      const route = ROUTE_TABLE.get(key);
      expect(route, key).toBeDefined();
      expect([...(route?.scopes ?? [])].sort(), key).toEqual([...scopes].sort());
      const answer = route?.run ?? route?.serve ?? route?.exchange;
      expect(exported.has(answer), `${key} is answered by a function of an unwatched module`).toBe(true);
    }
  });

  it("every desk path the web names is one of WEB_ROUTES", () => {
    const named = webSources(join(ROOT, "web/src")).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/["'`](\/desk\/v1\/[a-z]+)/g)].map((m) => m[1] ?? ""));
    const known = new Set(Object.keys(WEB_ROUTES).map((key) => key.split(" ")[1]?.split("/").slice(0, 4).join("/")));
    expect([...new Set(named)].filter((path) => !known.has(path))).toEqual([]);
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
