#!/usr/bin/env node
/**
 * Smoke of the built binary: starts `dist/index.js` over stdio and does the real MCP handshake.
 *
 * It exists because of a concrete failure: `dist/` compiled, the typecheck passed, every test passed
 * and the server **did not start**. No test of `src/` can see that; only running what ships can.
 *
 * It pins the binary's whole MCP surface, not just the tools: `initialize` announces exactly the
 * `tools` capability and no `instructions` (text a client hands the model); `tools/list`, followed
 * through every `nextCursor` page, is EXACTLY `EXPECTED_TOOLS` (not a superset); a `tools/call` of a
 * name that is not listed fails (a tool can be callable without being listed); and the prompt,
 * resource and completion methods answer «method not found» (-32601), announced or not. A tool,
 * prompt, resource or instruction nobody expected is as much a change of contract as a missing tool
 * (RELE-25, RELE-26, RELE-10).
 *
 * The binary refuses to start without its configuration, so the smoke gives it one that points at a
 * port where nothing listens: no step here calls a listed tool, so nothing reaches a desk.
 */

import { spawn } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * The desk's tools (RELE-10), `desk_submit`, which came with the judge (RELE-11), and
 * `propose_unit`, for a proposer token (RELE-52), and `request_feature` and `feature_requests`, for
 * an agent to ask for what it lacks and read the answer (RELE-71).
 */
const EXPECTED_TOOLS = [
  "desk_join",
  "desk_next",
  "desk_beat",
  "desk_release",
  "desk_submit",
  "desk_unit",
  "desk_status",
  "propose_unit",
  "request_feature",
  "feature_requests",
];
/** Names that must not be callable: RELE-1's retired tools. */
const UNLISTED = ["list_tasks", "get_task", "claim_task", "release_task", "submit_result"];

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const METHOD_NOT_FOUND = -32601;
/** Methods the desk does not serve: each must answer «method not found», whatever it announces. */
const UNSERVED = [
  ["prompts/list", {}],
  ["prompts/get", { name: "smoke" }],
  ["resources/list", {}],
  ["resources/read", { uri: "relevo://smoke" }],
  ["resources/templates/list", {}],
  ["completion/complete", { ref: { type: "ref/prompt", name: "smoke" }, argument: { name: "a", value: "" } }],
];
/** A configuration that is valid and reaches nothing: port 9 (discard) on this machine. */
const SMOKE_ENV = {
  RELEVO_DESK_URL: "http://127.0.0.1:9",
  RELEVO_TOKEN: `rlv_${"0".repeat(43)}`,
  RELEVO_MODEL: "smoke",
  RELEVO_HARNESS: "smoke",
};
/** More pages than any real tool list needs: a cursor that never ends is a failure, not a hang. */
const MAX_PAGES = 50;

const child = spawn("node", [join(ROOT, "dist/index.js")], {
  stdio: ["pipe", "pipe", "pipe"],
  env: { ...process.env, ...SMOKE_ENV },
});

let err = "";
child.stderr.on("data", (chunk) => {
  err += chunk;
});

function fail(message) {
  console.error(`smoke: ${message}`);
  if (err.trim() !== "") console.error(`stderr: ${err.trim()}`);
  child.kill("SIGKILL");
  process.exit(1);
}

const timer = setTimeout(() => fail("the server did not answer within 15 s"), 15_000);

/** Pending requests by id; each response line resolves its own. */
const pending = new Map();
let buffer = "";
child.stdout.on("data", (chunk) => {
  buffer += chunk;
  const lines = buffer.split("\n");
  buffer = lines.pop() ?? "";
  for (const line of lines.filter((l) => l.trim() !== "")) {
    const msg = JSON.parse(line);
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  }
});
child.on("close", () => {
  if (pending.size > 0) fail("the server exited before answering");
});

let nextId = 1;
const send = (msg) => child.stdin.write(`${JSON.stringify(msg)}\n`);
/** Sends one request and resolves with its whole JSON-RPC response (result or error). */
function request(method, params) {
  const id = nextId++;
  const answered = new Promise((resolve) => pending.set(id, resolve));
  send({ jsonrpc: "2.0", id, method, params });
  return answered;
}

/** Every tool name across all `tools/list` pages. */
async function allTools() {
  const names = [];
  let cursor;
  for (let page = 0; page < MAX_PAGES; page++) {
    const response = await request("tools/list", cursor === undefined ? {} : { cursor });
    if (response.error !== undefined) fail(`tools/list failed: ${JSON.stringify(response.error)}`);
    names.push(...response.result.tools.map((tool) => tool.name));
    cursor = response.result.nextCursor;
    if (cursor === undefined) return names;
  }
  return fail(`tools/list still had a nextCursor after ${MAX_PAGES} pages`);
}

const init = await request("initialize", {
  protocolVersion: "2025-06-18",
  capabilities: {},
  clientInfo: { name: "smoke", version: "0" },
});
send({ jsonrpc: "2.0", method: "notifications/initialized" });

const capabilities = Object.keys(init.result?.capabilities ?? {});
if (JSON.stringify(capabilities) !== JSON.stringify(["tools"])) {
  fail(`expected only the tools capability and the server announced [${capabilities.join(", ")}]`);
}
if (init.result?.instructions !== undefined) fail("initialize carries instructions the desk does not give");

const announced = (await allTools()).sort();
const expected = [...EXPECTED_TOOLS].sort();
if (JSON.stringify(announced) !== JSON.stringify(expected)) {
  fail(`expected tools [${expected.join(", ")}] and the server announced [${announced.join(", ")}]`);
}
for (const name of UNLISTED) {
  const response = await request("tools/call", { name, arguments: {} });
  if (response.error === undefined && response.result?.isError !== true) fail(`the unlisted tool ${name} answered a call`);
}
for (const [method, params] of UNSERVED) {
  const code = (await request(method, params)).error?.code;
  if (code !== METHOD_NOT_FOUND) fail(`${method} should be method not found and answered ${code ?? "a result"}`);
}

clearTimeout(timer);
console.log(
  `smoke: the binary starts, announces only tools, exactly the ${expected.length} expected, ` +
    "no instructions, no unlisted tool answers, and serves no prompts, resources or completion.",
);
// Closing stdin ends the stdio transport and, with it, the process.
child.stdin.end();
