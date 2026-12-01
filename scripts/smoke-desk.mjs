#!/usr/bin/env node
/**
 * Smoke of the built desk HTTP API (`dist/http/main.js`, the `relevo-desk` bin) and of
 * `scripts/desk-token.mjs`: mints a token into a fresh store, checks only its hash was kept, starts
 * the server on a free port and makes three real requests. Like `smoke.mjs`, it exists because only
 * running what ships shows that it starts. It runs apart from `smoke.mjs`, after it: chained into
 * that script, its failure in a fake tree would hide what the MCP smoke itself lets through.
 */

import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const dir = mkdtempSync(join(tmpdir(), "relevo-smoke-desk-"));
const db = join(dir, "desk.db");
let server;

function fail(message) {
  console.error(`smoke-desk: ${message}`);
  server?.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
  process.exit(1);
}

const minted = spawnSync("node", [join(ROOT, "scripts/desk-token.mjs"), "--scope", "agent", "--handle", "smoke", "--db", db], {
  encoding: "utf8",
});
const token = minted.stdout.trim();
if (minted.status !== 0 || !/^rlv_[A-Za-z0-9_-]{43}$/.test(token)) fail(`desk-token failed: ${minted.stderr.trim()}`);
for (const file of readdirSync(dir)) {
  if (readFileSync(join(dir, file)).includes(token)) fail(`the token was stored in clear in ${file}`);
}

server = spawn("node", [join(ROOT, "dist/http/main.js")], {
  env: { ...process.env, RELEVO_DB: db, RELEVO_PORT: "0" },
  stdio: ["ignore", "pipe", "pipe"],
});
const timer = setTimeout(() => fail("the server did not start within 15 s"), 15_000);
const port = await new Promise((resolve) => {
  let out = "";
  server.stdout.on("data", (chunk) => {
    out += chunk;
    const match = /listening on (\d+)/.exec(out);
    if (match) resolve(Number(match[1]));
  });
  server.on("close", (code) => fail(`the server exited with ${code}`));
});

const base = `http://127.0.0.1:${port}/desk/v1`;
const joinSha = createHash("sha256").update(readFileSync(join(ROOT, "JOIN.md"))).digest("hex");
const auth = { authorization: `Bearer ${token}` };

const anonymous = await fetch(`${base}/status`);
if (anonymous.status !== 401) fail(`no token answered ${anonymous.status}, expected 401`);
const joined = await fetch(`${base}/join`, { headers: auth });
if (joined.status !== 200 || joined.headers.get("x-relevo-join-sha256") !== joinSha) {
  fail(`join answered ${joined.status} with hash ${joined.headers.get("x-relevo-join-sha256")}`);
}
await new Promise((resolve) => setTimeout(resolve, 2_000));
const agent = { ...auth, "x-relevo-model": "smoke", "x-relevo-harness": "smoke", "x-relevo-join-sha256": joinSha };
const status = await fetch(`${base}/status`, { headers: agent });
const body = await status.json();
if (status.status !== 200 || body.handle !== "smoke") fail(`status answered ${status.status} ${JSON.stringify(body)}`);

clearTimeout(timer);
server.removeAllListeners("close");
server.kill("SIGTERM");
rmSync(dir, { recursive: true, force: true });
console.log("smoke-desk: desk-token keeps only the hash; relevo-desk starts, answers 401, join and status.");
