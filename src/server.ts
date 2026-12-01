/**
 * The desk's MCP server, built apart from its transport so a test can talk to it in memory.
 *
 * It announces only the `tools` capability, and no tools until RELE-10 binds the desk. Declaring
 * `tools` up front makes `tools/list` answer an empty list instead of «method not found»; prompts
 * and resources are not served at all, and the client gets no `instructions` (RELE-25, RELE-26).
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export function createDeskServer(): McpServer {
  return new McpServer({ name: "relevo-desk", version: "0.1.0" }, { capabilities: { tools: {} } });
}
