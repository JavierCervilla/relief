#!/usr/bin/env node
/**
 * Smoke of the built binary: starts `dist/index.js` over stdio and does the real MCP handshake.
 *
 * It exists because of a concrete failure: `dist/` compiled, the typecheck passed, every test passed
 * and the server **did not start**. No test of `src/` can see that; only running what ships can.
 *
 * It asserts the announced tool list is EXACTLY `EXPECTED_TOOLS`, not that it contains it: a tool
 * nobody expected is as much a change of contract as a missing one.
 */

import { spawn } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/** The desk's tools. Empty until RELE-10 binds the desk; that trajectory extends this list. */
const EXPECTED_TOOLS = [];

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const child = spawn("node", [join(ROOT, "dist/index.js")], { stdio: ["pipe", "pipe", "pipe"] });

const send = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
send({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "smoke", version: "0" },
  },
});
send({ jsonrpc: "2.0", method: "notifications/initialized" });
send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });

let out = "";
let err = "";
child.stdout.on("data", (chunk) => {
  out += chunk;
});
child.stderr.on("data", (chunk) => {
  err += chunk;
});

const timer = setTimeout(() => child.kill("SIGKILL"), 15_000);

function fail(message) {
  console.error(`smoke: ${message}`);
  if (err.trim() !== "") console.error(`stderr: ${err.trim()}`);
  process.exit(1);
}

/** The `tools/list` response (id 2), or undefined if the server never sent it. */
function toolsListResponse() {
  for (const line of out.split("\n")) {
    if (line.trim() === "") continue;
    const msg = JSON.parse(line);
    if (msg.id === 2) return msg;
  }
  return undefined;
}

child.on("close", () => {
  clearTimeout(timer);
  const response = toolsListResponse();
  if (response === undefined) fail("the server never answered tools/list");
  if (response.error !== undefined) fail(`tools/list failed: ${JSON.stringify(response.error)}`);
  const announced = response.result.tools.map((tool) => tool.name).sort();
  const expected = [...EXPECTED_TOOLS].sort();
  if (JSON.stringify(announced) !== JSON.stringify(expected)) {
    fail(`expected tools [${expected.join(", ")}] and the server announced [${announced.join(", ")}]`);
  }
  console.log(`smoke: the binary starts and announces exactly the ${expected.length} expected tools.`);
});

// Closing stdin ends the stdio transport and, with it, the process.
setTimeout(() => child.stdin.end(), 1_500);
