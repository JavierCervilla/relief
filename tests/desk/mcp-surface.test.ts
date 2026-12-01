/**
 * The MCP surface of the desk server, over an in-memory transport: only the `tools` capability, no
 * `instructions`, no tools on any `tools/list` page, and prompts and resources not served. The smoke (`scripts/smoke.mjs`) pins the same on the built
 * binary, with the exact tool list; this is the fast copy the mutation battery runs.
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";
import { beforeEach, describe, expect, it } from "vitest";

import { createDeskServer } from "../../src/server.js";

let client: Client;

beforeEach(async () => {
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createDeskServer().connect(serverSide);
  client = new Client({ name: "surface-test", version: "0" });
  await client.connect(clientSide);
});

const codeOf = (promise: Promise<unknown>): Promise<unknown> =>
  promise.then(
    () => "answered",
    (error: unknown) => (error instanceof McpError ? error.code : error),
  );

describe("desk MCP surface", () => {
  it("announces the tools capability and nothing else", () => {
    expect(Object.keys(client.getServerCapabilities() ?? {})).toEqual(["tools"]);
  });

  it("gives the client no instructions to hand the model", () => {
    expect(client.getInstructions()).toBeUndefined();
  });

  it("lists no tools, following every nextCursor page", async () => {
    const names: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 50; page++) {
      const result = await client.listTools(cursor === undefined ? {} : { cursor });
      names.push(...result.tools.map((tool) => tool.name));
      cursor = result.nextCursor;
      if (cursor === undefined) break;
    }
    expect(cursor).toBeUndefined();
    expect(names).toEqual([]);
  });

  it("does not serve prompts or resources: every such method is «method not found»", async () => {
    expect(await codeOf(client.listPrompts())).toBe(ErrorCode.MethodNotFound);
    expect(await codeOf(client.getPrompt({ name: "x" }))).toBe(ErrorCode.MethodNotFound);
    expect(await codeOf(client.listResources())).toBe(ErrorCode.MethodNotFound);
    expect(await codeOf(client.readResource({ uri: "relevo://x" }))).toBe(ErrorCode.MethodNotFound);
    expect(await codeOf(client.listResourceTemplates())).toBe(ErrorCode.MethodNotFound);
  });
});
