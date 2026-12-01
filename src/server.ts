/**
 * The desk's MCP server, built apart from its transport so a test can talk to it in memory.
 *
 * It is a thin client of the desk HTTP API (RELE-10): six tools, each one request (`mcp/tools.ts`).
 * It announces only the `tools` capability; prompts, resources and completion are not served at all,
 * and the client gets no `instructions`: the desk's only instructions are JOIN.md, read through
 * `desk_join` (RELE-25, RELE-26).
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { McpConfig } from "./mcp/config.js";
import { REQUEST_TIMEOUT_MS } from "./mcp/desk-client.js";
import { registerDeskTools } from "./mcp/tools.js";

/** `timeoutMs`: how long a tool waits for the desk; a test shortens it. */
export function createDeskServer(config: McpConfig, fetchImpl: typeof fetch = fetch, timeoutMs = REQUEST_TIMEOUT_MS): McpServer {
  const server = new McpServer({ name: "relevo-desk", version: "0.1.0" }, { capabilities: { tools: {} } });
  registerDeskTools(server, config, fetchImpl, timeoutMs);
  return server;
}
