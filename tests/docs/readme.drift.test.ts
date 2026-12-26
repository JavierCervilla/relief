/**
 * The README may not drift from the code (RELE-33): its route table lists exactly the routes of
 * `ROUTE_TABLE` (`src/http/routes.ts`), each with its scopes, and its tool table exactly the tools the
 * MCP server registers (`src/mcp/tools.ts`, read through `tools/list`). Outside «Qué no hay todavía»,
 * where planned routes and tools may be named, the README names no route or tool that does not exist, also
 * when it leaves out the path's `/desk/v1` or the method. That section, in turn, says of no route or tool that is
 * served that it does not exist.
 * Only names and scopes are checked: whether a description is true is the reviewer's to read.
 */

import { readFileSync } from "node:fs";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";

import { matchRoute, ROUTE_TABLE } from "../../src/http/routes.js";
import { createDeskServer } from "../../src/server.js";

const README = readFileSync(new URL("../../README.md", import.meta.url), "utf8");
/** The section that may name what does not exist yet. */
const NOT_YET = "## Qué no hay todavía";
/** Nothing listens on port 9; listing tools reaches no network. */
const CONFIG = { deskUrl: "http://127.0.0.1:9", token: `rlv_${"A".repeat(43)}`, model: "m", harness: "h" };

const ROUTE_ROW = /^\| `((?:GET|POST|PUT|PATCH|DELETE) \/\S+)` \| ([^|]+) \|/gm;
/**
 * Tool names: `desk_*`, `propose_*` since RELE-52's `propose_unit`, and RELE-71's `request_feature`
 * and `feature_requests`.
 */
const TOOL_ROW = /^\| `((?:desk|propose|request|feature)_[a-z_]+)` \|/gm;
/** A method and a path, also when the prose wraps between them. */
const ROUTE_MENTION = /\b(GET|POST|PUT|PATCH|DELETE)\s+(\/[^\s`),]+)/g;
/** A desk path, with or without its method; its query string is not part of the route. */
const PATH_MENTION = /\/desk\/v1\/[\w:/-]*[\w-]/g;
/** What answers these is not a route of the desk's table: the health check, and the runner's own API. */
const NOT_THE_TABLE = new Set(["GET /health", "POST /run"]);
/** How the README says that something is not there. */
const ABSENT = /\bno (?:existe|hay|está)|(?:todavía|aún) no\b|\btampoco existe/i;
/** An error code such as `feature_request_refused` shares a tool's prefix but is not a tool. */
const TOOL_MENTION = /\b(?:desk|propose|request|feature)_[a-z_]+\b(?<!_refused)/g;

/** The README's «Qué no hay todavía» section, and the README without it. */
function splitNotYet(text: string): { notYet: string; rest: string } {
  const start = text.indexOf(NOT_YET);
  if (start === -1) throw new Error(`the README has no «${NOT_YET.slice(3)}» section`);
  const found = text.indexOf("\n## ", start + NOT_YET.length);
  const end = found === -1 ? text.length : found;
  return { notYet: text.slice(start + NOT_YET.length, end), rest: text.slice(0, start) + text.slice(end) };
}

const routesIn = (text: string): string[] => [...text.matchAll(ROUTE_MENTION)].map((m) => `${m[1]} ${m[2]}`);
const toolsIn = (text: string): string[] => [...text.matchAll(TOOL_MENTION)].map((m) => m[0]);
/** One bullet's sentences: a full stop, a semicolon or a new bullet ends one. */
const sentences = (text: string): string[] => text.split(/[.;]\s|\n- /);

async function registeredTools(): Promise<string[]> {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createDeskServer(CONFIG).connect(serverSide);
  const client = new Client({ name: "readme-drift", version: "0" });
  await client.connect(clientSide);
  const names: string[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const result = await client.listTools(cursor === undefined ? {} : { cursor });
    names.push(...result.tools.map((tool) => tool.name));
    cursor = result.nextCursor;
    if (cursor === undefined) return names.sort();
  }
  throw new Error("tools/list never ended");
}

const scopesOf = (cell: string): string[] => cell.split(",").map((scope) => scope.trim().replaceAll("`", "")).sort();

describe("README drift", () => {
  it("ROUTE_TABLE is the router: each name, its :id filled in, matches that same route", () => {
    for (const [name, route] of ROUTE_TABLE) {
      const [method, path] = name.split(" ");
      expect({ name, same: matchRoute(method ?? "", (path ?? "").replace(":id", "u_x"))?.route === route }).toEqual({
        name,
        same: true,
      });
    }
  });

  it("the route table lists exactly the desk's routes, each with its scopes", () => {
    const rows = [...README.matchAll(ROUTE_ROW)].map((m) => ({ route: m[1] ?? "", scopes: scopesOf(m[2] ?? "") }));
    const expected = [...ROUTE_TABLE].map(([name, route]) => ({ route: name, scopes: [...route.scopes].sort() }));
    const byName = (a: { route: string }, b: { route: string }): number => a.route.localeCompare(b.route);
    expect(rows.sort(byName)).toEqual(expected.sort(byName));
  });

  it("the tool table lists exactly the tools the MCP server registers", async () => {
    const rows = [...README.matchAll(TOOL_ROW)].map((m) => m[1]).sort();
    expect(rows).toEqual(await registeredTools());
  });

  it("outside «Qué no hay todavía», every route and tool the README names exists", async () => {
    const { rest } = splitNotYet(README);
    const unknown = routesIn(rest).filter((route) => !ROUTE_TABLE.has(route) && !NOT_THE_TABLE.has(route));
    expect(unknown).toEqual([]);
    const paths = new Set([...ROUTE_TABLE.keys()].map((route) => route.split(" ")[1]));
    expect([...rest.matchAll(PATH_MENTION)].map((m) => m[0]).filter((path) => !paths.has(path))).toEqual([]);
    const tools = new Set(await registeredTools());
    expect(toolsIn(rest).filter((tool) => !tools.has(tool))).toEqual([]);
  });

  it("«Qué no hay todavía» does not say that a served route or tool does not exist", async () => {
    const tools = new Set(await registeredTools());
    const stale = sentences(splitNotYet(README).notYet)
      .filter((sentence) => ABSENT.test(sentence))
      .filter((sentence) => routesIn(sentence).some((r) => ROUTE_TABLE.has(r)) || toolsIn(sentence).some((t) => tools.has(t)));
    expect(stale).toEqual([]);
  });
});
