#!/usr/bin/env node
/**
 * Entry point: the Relevo desk MCP server over stdio.
 *
 * It starts with no tools on purpose: the volunteer tools were retired in RELE-8 and the desk binding
 * (`next`, `beat`, `submit`, `release`…) lands in RELE-10. Declaring the `tools` capability up front
 * makes `tools/list` answer with an empty list instead of «method not found», so the smoke can pin
 * the exact list today and RELE-10 only has to extend it.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

async function main(): Promise<void> {
  const server = new McpServer(
    { name: "relevo-desk", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );
  await server.connect(new StdioServerTransport());
}

main().catch((error: unknown) => {
  // stdout is the protocol channel: anything written there breaks the MCP conversation.
  process.stderr.write(`relevo: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
