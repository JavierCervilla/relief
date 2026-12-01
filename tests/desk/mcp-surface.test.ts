/**
 * The MCP surface of the desk server, over an in-memory transport: only the `tools` capability,
 * and prompts and resources not served. The smoke (`scripts/smoke.mjs`) pins the same on the built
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

  it("does not serve prompts or resources: both lists are «method not found»", async () => {
    expect(await codeOf(client.listPrompts())).toBe(ErrorCode.MethodNotFound);
    expect(await codeOf(client.listResources())).toBe(ErrorCode.MethodNotFound);
  });
});
