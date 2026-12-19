/**
 * The MCP surface of the desk server, over an in-memory transport: only the `tools` capability, no
 * `instructions`, exactly the ten desk tools on every `tools/list` page, an unlisted tool not
 * callable, and prompts, resources and completion not served. The smoke (`scripts/smoke.mjs`) pins
 * the same on the built binary; this is the fast copy the mutation battery runs.
 */

import { readFileSync } from "node:fs";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ErrorCode, McpError, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { leaseBranch } from "../../src/desk/store/desk-store.js";
import { createDeskServer } from "../../src/server.js";

const TEN = [
  "desk_beat",
  "desk_join",
  "desk_next",
  "desk_release",
  "desk_status",
  "desk_submit",
  "desk_unit",
  "feature_requests",
  "propose_unit",
  "request_feature",
];
/** RELE-1's retired tools. */
const UNLISTED = ["list_tasks", "get_task", "claim_task", "release_task", "submit_result"];
/** Nothing listens on port 9; no test here reaches the network. */
const CONFIG = { deskUrl: "http://127.0.0.1:9", token: `rlv_${"A".repeat(43)}`, model: "m", harness: "h" };

let client: Client;

beforeEach(async () => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createDeskServer(CONFIG).connect(serverSide);
  client = new Client({ name: "surface-test", version: "0" });
  await client.connect(clientSide);
});

const codeOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => "answered",
    (error: unknown) => (error instanceof McpError ? error.code : error),
  );

async function allTools(): Promise<Tool[]> {
  const tools: Tool[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const result = await client.listTools(cursor === undefined ? {} : { cursor });
    tools.push(...result.tools);
    cursor = result.nextCursor;
    if (cursor === undefined) return tools;
  }
  throw new Error("tools/list never ended");
}

describe("desk MCP surface", () => {
  it("announces the tools capability and nothing else", () => {
    expect(Object.keys(client.getServerCapabilities() ?? {})).toEqual(["tools"]);
  });

  it("gives the client no instructions to hand the model", () => {
    expect(client.getInstructions()).toBeUndefined();
  });

  it("lists exactly the ten desk tools, following every nextCursor page", async () => {
    expect((await allTools()).map((tool) => tool.name).sort()).toEqual(TEN);
  });

  it("every input schema is closed and has no handle: who calls is the token's business", async () => {
    for (const tool of await allTools()) {
      expect({ tool: tool.name, closed: tool.inputSchema.additionalProperties }).toEqual({ tool: tool.name, closed: false });
      expect(Object.keys(tool.inputSchema.properties ?? {})).not.toContain("handle");
    }
    const out = await client.callTool({ name: "desk_status", arguments: { handle: "alice" } });
    expect(out.isError).toBe(true);
  });

  it("desk_submit and JOIN.md name the lease's head branch, and JOIN.md no GitHub login (RELE-54)", async () => {
    const branch = leaseBranch("<lease_id>");
    const submit = (await allTools()).find((tool) => tool.name === "desk_submit");
    expect(submit?.description).toContain(branch);
    const join = readFileSync("JOIN.md", "utf8");
    expect(join).toContain(branch);
    expect(join).not.toMatch(/github login/i);
  });

  it("an unlisted tool cannot be called", async () => {
    for (const name of UNLISTED) {
      const out = await client.callTool({ name, arguments: {} }).catch((error: unknown) => ({ isError: true, error }));
      expect({ name, isError: out.isError }).toEqual({ name, isError: true });
    }
  });

  it("does not serve prompts, resources or completion: every such method is «method not found»", async () => {
    expect(await codeOf(client.listPrompts())).toBe(ErrorCode.MethodNotFound);
    expect(await codeOf(client.getPrompt({ name: "x" }))).toBe(ErrorCode.MethodNotFound);
    expect(await codeOf(client.listResources())).toBe(ErrorCode.MethodNotFound);
    expect(await codeOf(client.readResource({ uri: "relevo://x" }))).toBe(ErrorCode.MethodNotFound);
    expect(await codeOf(client.listResourceTemplates())).toBe(ErrorCode.MethodNotFound);
    const complete = { method: "completion/complete", params: { ref: { type: "ref/prompt", name: "x" }, argument: { name: "a", value: "" } } };
    expect(await codeOf(client.request(complete, z.unknown()))).toBe(ErrorCode.MethodNotFound);
  });
});
