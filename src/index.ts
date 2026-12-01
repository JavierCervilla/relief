#!/usr/bin/env node
/**
 * Entry point: the Relevo desk MCP server (`server.ts`) over stdio.
 *
 * Its configuration comes from the environment only (`mcp/config.ts`): `RELEVO_DESK_URL`,
 * `RELEVO_TOKEN`, `RELEVO_MODEL` and `RELEVO_HARNESS`. A malformed one stops it before it speaks.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { resolveMcpConfig } from "./mcp/config.js";
import { createDeskServer } from "./server.js";

// stdout is the protocol channel: anything written there breaks the MCP conversation.
const resolved = resolveMcpConfig(process.env);
if (!resolved.ok) {
  process.stderr.write(`relevo: ${resolved.error}\n`);
  process.exit(1);
}

createDeskServer(resolved.config)
  .connect(new StdioServerTransport())
  .catch((error: unknown) => {
    process.stderr.write(`relevo: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
