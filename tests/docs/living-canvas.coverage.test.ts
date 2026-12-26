/**
 * The living canvas's gate watches what the web is made of (RELE-42, narrowed in RELE-64, and again on 2026-12-20).
 * `.living-canvas/lock.mjs check` only goes red for a file its `ui` globs match. The web's bundle imports the desk's
 * zod schemas, so the web's import graph is walked here and `ui` must name exactly the `src/` files it reaches: one
 * missing lets a changed schema pass with the gate green, one extra turns a desk unit red for a change no screen's
 * code holds. The desk's own code (the store, the handlers, the server) is not watched: Javier chose (2026-12-20)
 * that a fix of the desk fits in its unit without regenerating the canvas, so a changed answer of the desk is seen in
 * its tests and the routes below, not in the gate. Every route the web calls is pinned here: its scopes, and the
 * exact handler `matchRoute` serves it with (RELE-68: by identity, so a swapped or shadowed route is red).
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

/** Only these are read for more imports: a file imported as text (`?raw`) or as an asset has none. */
const CODE = /\.[cm]?[jt]sx?$/;

/** The file a relative specifier names; a Vite query (`?raw`, `?url`) says how to load it, not which it is. */
function resolveSource(from: string, spec: string): string | null {
  const base = resolve(dirname(from), spec.replace(/\?.*$/, ""));
  const tries = [base, base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".tsx"), `${base}.ts`, `${base}.tsx`];
  return tries.find((path) => existsSync(path) && !path.endsWith("/")) ?? null;
}

/**
 * `import type` and `export type … from` are erased from the bundle: a file reached only through them holds no code a
 * screen runs, and watching it would turn a desk unit red for a change no screen's code holds (RELE-73, 2026-12-21).
 */
const TYPE_ONLY = /^\s*(?:import|export)\s+type\b[^;]*?\bfrom\s*["'][^"']+["']/gm;

function importsOf(file: string): string[] {
  if (!CODE.test(file)) return [];
  const text = readFileSync(file, "utf8").replace(TYPE_ONLY, "");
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

function walk(roots: string[], prune: (path: string) => boolean): Set<string> {
  const seen = new Set<string>();
  const queue = [...roots];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    const rel = relative(ROOT, file);
    if (seen.has(rel) || prune(rel)) continue;
    seen.add(rel);
    queue.push(...importsOf(file));
  }
  return seen;
}

/**
 * Every route the web calls: the scopes it is served to, and the module and export that answer it. A change here
 * changes who sees which screen, or what it gets.
 */
const WEB_ROUTES: Record<string, { scopes: readonly string[]; handler: string }> = {
  "GET /desk/v1/inbox": { scopes: ["reader", "human", "maintainer"], handler: "src/http/readings-handlers.ts#inboxHandler" },
  "GET /desk/v1/units": { scopes: ["reader", "human", "maintainer"], handler: "src/http/readings-handlers.ts#unitsHandler" },
  "GET /desk/v1/units/:id": { scopes: ["agent", "reader", "human", "maintainer"], handler: "src/http/readings-handlers.ts#unitHandler" },
  "POST /desk/v1/units/:id/publish": { scopes: ["human", "maintainer"], handler: "src/http/decide-handlers.ts#publishHandler" },
  "POST /desk/v1/units/:id/reject": { scopes: ["human", "maintainer"], handler: "src/http/decide-handlers.ts#rejectHandler" },
  "GET /desk/v1/login": { scopes: ["public"], handler: "src/http/session.ts#loginClientHandler" },
  "POST /desk/v1/session": { scopes: ["person"], handler: "src/http/session.ts#exchange" },
  "GET /desk/v1/session": { scopes: ["human"], handler: "src/http/session.ts#sessionHandler" },
  "DELETE /desk/v1/session": { scopes: ["human"], handler: "src/http/session.ts#endSessionHandler" },
  "GET /desk/v1/feature-requests": {
    scopes: ["agent", "adversary", "proposer", "reader", "human"],
    handler: "src/http/feature-request-handlers.ts#featureRequestsHandler",
  },
  "POST /desk/v1/feature-requests/:id/decision": {
    scopes: ["human"],
    handler: "src/http/feature-request-handlers.ts#featureRequestDecisionHandler",
  },
  "GET /desk/v1/tokens": { scopes: ["human"], handler: "src/http/token-handlers.ts#tokensHandler" },
  "POST /desk/v1/tokens": { scopes: ["human"], handler: "src/http/token-handlers.ts#mintTokenHandler" },
  "DELETE /desk/v1/tokens/:id": { scopes: ["human"], handler: "src/http/token-handlers.ts#revokeTokenHandler" },
};
/** A concrete path for a route key's path: `:id` as a unit id. */
const concrete = (path: string): string => path.replace(":id", "U-1");

describe("the living canvas watches exactly what the web is made of", () => {
  const watches = lock.watcher(CONFIG);
  const web = walk(webSources(join(ROOT, "web/src")), () => false);
  /** What the canvas's screens import: a mock moved to a shared module still says what a board shows. */
  const screens = walk([join(ROOT, ".living-canvas/screens.mjs")], () => false);
  const reached = [...web].filter((path) => !path.startsWith("tests/") && !/\.test\.tsx?$/.test(path));
  const reachedSrc = reached.filter((path) => path.startsWith("src/"));

  it("the walk reaches the schemas the web imports", () => {
    for (const path of ["src/desk/readings.ts", "src/desk/primitives.ts"]) expect(reached).toContain(path);
  });

  it("every file reached and every build file is watched", () => {
    expect([...reached, ...BUILD_FILES].filter((path) => !watches(path))).toEqual([]);
  });

  it("every module the canvas's screens import is watched, one under tests/ too", () => {
    expect([...screens].filter((path) => !watches(path))).toEqual([]);
  });

  it("every file of Vite's public folder is watched: it is served as it is, with no import to walk", () => {
    const args = ["ls-files", "--cached", "--others", "--exclude-standard", "web/public"];
    const served = execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
    expect(served.filter((path) => !watches(path))).toEqual([]);
  });

  it("no src file is watched that the walk does not reach", () => {
    const tracked = execFileSync("git", ["ls-files", "src"], { cwd: ROOT, encoding: "utf8" }).split("\n").filter(Boolean);
    const extra = tracked.filter((path) => watches(path) && !reachedSrc.includes(path) && !BUILD_FILES.includes(path));
    expect(extra).toEqual([]);
  });

  it("the desk's own code (store, handlers, server, judge, runner) is not watched", () => {
    const samples = ["src/desk/judge/judge.ts", "src/desk/github/checks.ts", "src/desk/intake.ts",
      "src/desk/runner/checkout.ts", "src/http/judge-wiring.ts", "src/http/routes.ts",
      "src/desk/store/sqlite-store.ts", "src/desk/store/adversarial-ops.ts", "src/http/server.ts",
      "src/http/readings-handlers.ts"];
    expect(samples.filter((path) => existsSync(join(ROOT, path)))).toEqual(samples);
    expect(samples.filter((path) => watches(path))).toEqual([]);
  });

  it("every route the web calls keeps its scopes and is served by its handler, as matchRoute resolves it", async () => {
    type Served = { scopes: readonly string[]; run?: unknown; serve?: unknown; exchange?: unknown };
    const { matchRoute } = (await import(join(ROOT, "src/http/routes.ts"))) as {
      matchRoute: (method: string, pathname: string) => { route: Served } | null;
    };
    for (const [key, { scopes, handler }] of Object.entries(WEB_ROUTES)) {
      const [method = "", path = ""] = key.split(" ");
      const [module = "", name = ""] = handler.split("#");
      const route = matchRoute(method, concrete(path))?.route;
      expect(route, key).toBeDefined();
      expect([...(route?.scopes ?? [])].sort(), key).toEqual([...scopes].sort());
      const expected = ((await import(join(ROOT, module))) as Record<string, unknown>)[name];
      expect(expected, `${handler} is not an export`).toBeTypeOf("function");
      expect(route?.run ?? route?.serve ?? route?.exchange, `${key} is not served by ${handler}`).toBe(expected);
    }
  });

  it("every desk path the web names is one of WEB_ROUTES, sub-routes built with templates included", () => {
    const sources = webSources(join(ROOT, "web/src")).map((file) => readFileSync(file, "utf8"));
    // The web's own constants (`const UNITS = "/desk/v1/units"`), substituted where a template names them.
    const constants = new Map(sources.flatMap((text) =>
      [...text.matchAll(/\bconst (\w+) = "(\/desk\/v1\/[^"]*)"/g)].map((m) => [m[1] ?? "", m[2] ?? ""] as const)));
    const literals = sources.flatMap((text) => [...text.matchAll(/"(\/desk\/v1\/[^"]*)"|`([^`]*)`/g)]
      .map((m) => m[1] ?? m[2] ?? ""));
    // A template's other parts are a segment each (an id, or a decision kind); a query string is not the route.
    const named = literals
      .map((text) => text.replace(/\$\{(\w+)\}/g, (all, id: string) => constants.get(id) ?? all))
      .filter((text) => text.startsWith("/desk/v1/"))
      .map((text) => text.split("?")[0] ?? "");
    const known = Object.keys(WEB_ROUTES).map((key) => concrete(key.split(" ")[1] ?? ""));
    const matches = (path: string): boolean => {
      const parts = path.split(/\$\{[^}]*\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      const pattern = new RegExp(`^${parts.join("[^/]+")}$`);
      return known.some((route) => pattern.test(route));
    };
    expect(named.length).toBeGreaterThan(0);
    expect([...new Set(named)].filter((path) => !matches(path))).toEqual([]);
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
