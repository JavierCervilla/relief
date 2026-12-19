/**
 * The README may not drift from the code (RELE-33): its route table lists exactly the routes of
 * `ROUTE_TABLE` (`src/http/routes.ts`), each with its scopes, and its tool table exactly the tools the
 * MCP server registers (`src/mcp/tools.ts`, read through `tools/list`). Outside «Qué no hay todavía»,
 * where planned routes and tools may be named, the README names no route or tool that does not exist.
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
/** A method and a desk path, also when the prose wraps between them. */
const ROUTE_MENTION = /\b(GET|POST|PUT|PATCH|DELETE)\s+(\/desk\/[^\s`),]+)/g;
/** An error code such as `feature_request_refused` shares a tool's prefix but is not a tool. */
const TOOL_MENTION = /\b(?:desk|propose|request|feature)_[a-z_]+\b(?<!_refused)/g;

/** The README without its «Qué no hay todavía» section. */
function withoutNotYet(text: string): string {
  const start = text.indexOf(NOT_YET);
  if (start === -1) throw new Error(`the README has no «${NOT_YET.slice(3)}» section`);
  const end = text.indexOf("\n## ", start + NOT_YET.length);
  return text.slice(0, start) + (end === -1 ? "" : text.slice(end));
}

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
    const rest = withoutNotYet(README);
    const routes = new Set([...rest.matchAll(ROUTE_MENTION)].map((m) => `${m[1]} ${m[2]}`));
    expect([...routes].filter((route) => !ROUTE_TABLE.has(route))).toEqual([]);
    const tools = new Set(await registeredTools());
    const named = new Set([...rest.matchAll(TOOL_MENTION)].map((m) => m[0]));
    expect([...named].filter((tool) => !tools.has(tool))).toEqual([]);
  });
});
