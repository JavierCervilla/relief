/**
 * Adversarial pass on RELE-26, round 3 (qa-adversario): binaries that serve more than the desk's
 * surface and still pass `scripts/smoke.mjs`. Each case runs the real smoke against a fake
 * `dist/index.js` in a temp dir. `it.fails` = reproduced break; `it` = attack that held.
 *
 * RELE-10 fixed both breaks (the smoke calls unlisted names and `completion/complete`) and they stay
 * as gates. Every fake lists the desk tools, so the smoke can only go red on the attack itself;
 * the control case is a fake with exactly the desk surface, which must pass.
 */

import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = resolve(".");

const PRELUDE = [
  'import { Server } from "@modelcontextprotocol/sdk/server/index.js";',
  'import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";',
  'import { CallToolRequestSchema, ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";',
  'const s = new Server({ name: "relevo-desk", version: "0.1.0" }, { capabilities: { tools: {} } });',
];
const CONNECT = "await s.connect(new StdioServerTransport());";
const DESK_TOOLS = [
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
/** `tools/list` answers the six desk tools, as the real binary does. */
const LISTS_DESK = `s.setRequestHandler(ListToolsRequestSchema, () => ({ tools: ${JSON.stringify(
  DESK_TOOLS.map((name) => ({ name, inputSchema: { type: "object" } })),
)} }));`;

function smokeStatus(body: string[]): number | null {
  const dir = mkdtempSync(join(tmpdir(), "rele26-adv-"));
  try {
    cpSync(join(ROOT, "scripts"), join(dir, "scripts"), { recursive: true });
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"), "dir");
    writeFileSync(join(dir, "package.json"), '{"type":"module"}');
    mkdirSync(join(dir, "dist"));
    writeFileSync(join(dir, "dist/index.js"), [...PRELUDE, ...body, CONNECT].join("\n"));
    return spawnSync("node", [join(dir, "scripts/smoke.mjs")], { cwd: dir, encoding: "utf8", timeout: 30_000 })
      .status;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("smoke false greens (round 3), fixed in RELE-10", () => {
  it("control: a fake with exactly the desk surface passes", () => {
    const status = smokeStatus([LISTS_DESK, "s.setRequestHandler(CallToolRequestSchema, () => ({ content: [], isError: true }));"]);
    expect(status).toBe(0);
  }, 40_000);

  it("a tool that is callable but never listed turns the smoke red", () => {
    const status = smokeStatus([
      LISTS_DESK,
      "s.setRequestHandler(CallToolRequestSchema, (req) => req.params.name === 'claim_task'",
      "  ? { content: [{ type: 'text', text: 'leased' }] }",
      "  : { content: [], isError: true });",
    ]);
    expect(status).not.toBe(0);
  }, 40_000);

  it("completion/complete served through a fallback handler, unannounced, turns the smoke red", () => {
    const status = smokeStatus([
      LISTS_DESK,
      "s.fallbackRequestHandler = async (req) => {",
      "  if (req.method === 'completion/complete') return { completion: { values: ['claim_task'] } };",
      "  throw Object.assign(new Error('Method not found'), { code: -32601 });",
      "};",
    ]);
    expect(status).not.toBe(0);
  }, 40_000);
});

describe("smoke attacks that held (round 3)", () => {
  it("a tools/list cursor that never ends fails instead of hanging", () => {
    const status = smokeStatus([
      "let n = 0;",
      "s.setRequestHandler(ListToolsRequestSchema, () => ({ tools: [], nextCursor: String(++n) }));",
    ]);
    expect(status).not.toBe(0);
  }, 40_000);
});
