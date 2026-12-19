/**
 * The living canvas's gate watches what the screens are made of (RELE-42, narrowed in RELE-64). `.living-canvas/lock.mjs
 * check` only goes red for a file its `ui` globs match. The web's bundle imports the desk's zod schemas, and the demo
 * desk that draws the canvas's data runs the built desk, so a screen depends on two import graphs: the web's, and the
 * desk's from what answers the routes the web calls. Both are walked here; the desk's walk stops only at SILENT, the
 * parts that paint nothing (the judge, the forge adapter, intake, the runner, and the route table with the handlers of
 * routes no screen calls). `ui` must name exactly the `src/` files reached: one missing lets a changed answer pass with
 * the gate green, one extra turns `main` red for a change no screen shows (before RELE-64 every desk unit did, since a
 * unit cannot restamp the lock). The route table is silent, so every route the web calls is pinned here: its scopes,
 * and the exact handler `matchRoute` serves it with (RELE-68: by identity, so a swapped or shadowed route is red).
 * SILENT prunes the desk's walk only: what the web imports joins the bundle, so the web's walk reaches all of it.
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
  "GET /desk/v1/inbox": { scopes: ["reader", "human"], handler: "src/http/readings-handlers.ts#inboxHandler" },
  "GET /desk/v1/units": { scopes: ["reader", "human"], handler: "src/http/readings-handlers.ts#unitsHandler" },
  "GET /desk/v1/units/:id": { scopes: ["agent", "reader", "human"], handler: "src/http/readings-handlers.ts#unitHandler" },
  "POST /desk/v1/units/:id/publish": { scopes: ["human"], handler: "src/http/decide-handlers.ts#publishHandler" },
  "POST /desk/v1/units/:id/reject": { scopes: ["human"], handler: "src/http/decide-handlers.ts#rejectHandler" },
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
/** The modules that answer them: the walk of the desk starts here and at what the demo desk loads. */
const HANDLERS = ["src/http/readings-handlers.ts", "src/http/decide-handlers.ts", "src/http/session.ts",
  "src/http/feature-request-handlers.ts", "src/http/token-handlers.ts"];

describe("the living canvas watches exactly what the screens are made of", () => {
  const watches = lock.watcher(CONFIG);
  const demo = join(ROOT, "scripts/demo-desk.mjs");
  const web = walk(webSources(join(ROOT, "web/src")), () => false);
  const desk = walk([demo, ...HANDLERS.map((path) => join(ROOT, path))], silent);
  const reached = [...new Set([...web, ...desk])].filter((path) => !path.startsWith("tests/") && !/\.test\.tsx?$/.test(path));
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

  it("every route the web calls keeps its scopes and is served by its handler, as matchRoute resolves it", async () => {
    type Served = { scopes: readonly string[]; run?: unknown; serve?: unknown; exchange?: unknown };
    const { matchRoute } = (await import(join(ROOT, "src/http/routes.ts"))) as {
      matchRoute: (method: string, pathname: string) => { route: Served } | null;
    };
    for (const [key, { scopes, handler }] of Object.entries(WEB_ROUTES)) {
      const [method = "", path = ""] = key.split(" ");
      const [module = "", name = ""] = handler.split("#");
      expect(reachedSrc, `${key}: ${module} is not watched`).toContain(module);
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
