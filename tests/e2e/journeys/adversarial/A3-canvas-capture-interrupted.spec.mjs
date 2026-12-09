/**
 * Adversarial pass on RELE-42, round 3 (qa-adversario): a capture of the living canvas stopped half way.
 * The README promises that `.living-canvas/screens.mjs`, once loaded, starts `scripts/demo-desk.mjs` «y
 * lo para al terminar». It stops it on the process's `exit` event, which Node does not emit when a signal
 * ends the process: a capture stopped with Ctrl-C leaves the demo desk listening, with its session for
 * the sample person, and the next capture on that port dies with «built with npm run build?».
 *
 * Needs the built desk (`npm run build`); CI's «Gate» job runs the `*.spec.mjs` journeys after it.
 *
 * H6 ENDURECIMIENTO: fails closed (no capture is made from a stale desk, the gate is not touched) and
 * leaves a local demo process; the wanted behaviour sits inside `assert.rejects`, so this test turns red
 * once fixed, to be flipped to a plain assertion.
 */

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { connect, createServer } from "node:net";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const SCREENS = join(ROOT, ".living-canvas/screens.mjs");

async function freePortPair() {
  for (;;) {
    const port = await new Promise((done) => {
      const probe = createServer().listen(0, "127.0.0.1", () => {
        const { port: p } = probe.address();
        probe.close(() => done(p));
      });
    });
    const nextFree = await new Promise((done) => {
      const probe = createServer().once("error", () => done(false));
      probe.listen(port + 1, "127.0.0.1", () => probe.close(() => done(true)));
    });
    if (nextFree) return port;
  }
}

const listening = (port) =>
  new Promise((done) => {
    const socket = connect(port, "127.0.0.1");
    socket.once("connect", () => socket.end(() => done(true)));
    socket.once("error", () => done(false));
  });

const pause = (ms) => new Promise((done) => setTimeout(done, ms));

async function until(what, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await pause(100)) if (await what()) return true;
  return false;
}

/** A capture: a process that loads the canvas's screens and waits, as capture.mjs does while it draws. */
function capture(port) {
  const code = `await import(${JSON.stringify(SCREENS)}); process.stdout.write("loaded\\n"); setInterval(() => {}, 1000);`;
  return spawn(process.execPath, ["--input-type=module", "-e", code], {
    env: { ...process.env, LIVING_CANVAS_DESK_PORT: String(port) },
    stdio: ["ignore", "pipe", "ignore"],
  });
}

test("H6 ENDURECIMIENTO (A3): a capture stopped with Ctrl-C stops the demo desk it started", async () => {
  const port = await freePortPair();
  const first = capture(port);
  try {
    const loaded = await new Promise((done) => {
      first.stdout.on("data", (chunk) => String(chunk).includes("loaded") && done(true));
      first.once("exit", () => done(false));
    });
    assert.equal(loaded, true, "precondition: the screens loaded and their demo desk listens");
    assert.equal(await listening(port), true, "precondition: the demo desk listens");
    first.kill("SIGINT");
    await new Promise((done) => first.once("exit", done));
    const stillThere = !(await until(async () => !(await listening(port)), 3000));
    await assert.rejects(async () => {
      assert.equal(stillThere, false, "the demo desk stops with the capture that started it");
    }, "fix-forward H6: Ctrl-C on a capture leaves its demo desk listening, and the next capture on the port dies");
  } finally {
    first.kill("SIGKILL");
    spawnSync("pkill", ["-f", `demo-desk.mjs --port=${port}`]);
  }
});
