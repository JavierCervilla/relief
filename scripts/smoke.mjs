#!/usr/bin/env node
/**
 * Smoke of the built binary: starts `dist/index.js` over stdio and does the real MCP handshake.
 *
 * It exists because of a concrete failure: `dist/` compiled, the typecheck passed, every test passed
 * and the server **did not start**. No test of `src/` can see that; only running what ships can.
 *
 * It pins the binary's whole MCP surface, not just the tools: `initialize` announces exactly the
 * `tools` capability, `tools/list` is EXACTLY `EXPECTED_TOOLS` (not a superset), and `prompts/list`
 * and `resources/list` answer «method not found» (-32601). A tool, prompt or resource nobody expected
 * is as much a change of contract as a missing tool (RELE-25).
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
send({ jsonrpc: "2.0", id: 3, method: "prompts/list", params: {} });
send({ jsonrpc: "2.0", id: 4, method: "resources/list", params: {} });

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

/** Every JSON-RPC response the server sent, by id. */
function responses() {
  const byId = new Map();
  for (const line of out.split("\n")) {
    if (line.trim() === "") continue;
    const msg = JSON.parse(line);
    if (msg.id !== undefined) byId.set(msg.id, msg);
  }
  return byId;
}

/** The response with this id, or a failure if the server never sent it. */
function answer(byId, id, method) {
  const response = byId.get(id);
  if (response === undefined) fail(`the server never answered ${method}`);
  return response;
}

const METHOD_NOT_FOUND = -32601;

child.on("close", () => {
  clearTimeout(timer);
  const byId = responses();
  const capabilities = Object.keys(answer(byId, 1, "initialize").result?.capabilities ?? {});
  if (JSON.stringify(capabilities) !== JSON.stringify(["tools"])) {
    fail(`expected only the tools capability and the server announced [${capabilities.join(", ")}]`);
  }
  const tools = answer(byId, 2, "tools/list");
  if (tools.error !== undefined) fail(`tools/list failed: ${JSON.stringify(tools.error)}`);
  const announced = tools.result.tools.map((tool) => tool.name).sort();
  const expected = [...EXPECTED_TOOLS].sort();
  if (JSON.stringify(announced) !== JSON.stringify(expected)) {
    fail(`expected tools [${expected.join(", ")}] and the server announced [${announced.join(", ")}]`);
  }
  for (const [id, method] of [[3, "prompts/list"], [4, "resources/list"]]) {
    const code = answer(byId, id, method).error?.code;
    if (code !== METHOD_NOT_FOUND) fail(`${method} should be method not found and answered ${code ?? "a result"}`);
  }
  console.log(
    `smoke: the binary starts, announces only tools, exactly the ${expected.length} expected, and no prompts or resources.`,
  );
});

// Closing stdin ends the stdio transport and, with it, the process.
setTimeout(() => child.stdin.end(), 1_500);
