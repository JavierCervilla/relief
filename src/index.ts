#!/usr/bin/env node
/**
 * Entry point: the Relevo desk MCP server (`server.ts`) over stdio.
 *
 * It starts with no tools on purpose: the volunteer tools were retired in RELE-8 and the desk binding
 * (`next`, `beat`, `submit`, `release`…) lands in RELE-10.
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { createDeskServer } from "./server.js";

createDeskServer()
  .connect(new StdioServerTransport())
  .catch((error: unknown) => {
    // stdout is the protocol channel: anything written there breaks the MCP conversation.
    process.stderr.write(`relevo: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
