/**
 * Adversarial pass on RELE-42, round 4 (qa-adversario): the browser journeys that open the living canvas.
 * Round 4 commits A12-living-canvas-missing-states.spec.mjs with its H5 test as a plain assertion, and
 * CI's «Gate» job runs it with `node --test tests/e2e/journeys/adversarial/*.spec.mjs`. Every shell board
 * of `.living-canvas/screens.mjs` signs in with ONE session, the demo desk's, and a session gets a burst
 * of 30 requests, then one a second (`SESSION_BURST`, src/http/rate-limit.ts). Opening the canvas's 18
 * shell boards spends that burst, so whatever opens the shell next with that session may get its
 * `GET /desk/v1/session` answered 429, and the web sends it to «Sign in». Whether it does depends on
 * pace: under CI's command, A12's H5 control timed out waiting for «Reconnecting to the desk» in 5 of 7
 * runs here (each time on a 429), and passed alone and in CI's one run.
 *
 * This journey opens every board in the canvas's order, as capture.mjs and A12's before() do, records
 * when each desk request of each session left, and replays them through the desk's own bucket: what is
 * left must cover one more shell load (session + inbox). With screens.mjs at 3ee3a02 (32 answers, about
 * 2.3 left) it does; round 4's «Sin-conexion» boards add two (34 answers, about 0.7 left, or the last
 * board, Paleta-es-movil, itself refused).
 *
 * Needs the built desk and web, and Chromium for the pinned playwright-core (see signin-desk.mjs).
 *
 * H9 BLOQUEANTE (A5): a plain test, red until a journey that opens the canvas no longer depends on pace.
 */

import assert from "node:assert/strict";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { chromium } from "./signin-desk.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const { SESSION_BURST, SESSION_REFILL_MS } = await import(join(ROOT, "dist/http/rate-limit.js"));
/** One more shell load (session + inbox): A12's controls open the shell again after the boards. */
const MARGIN = 2;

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

let canvas;
let browser;
let stopDemoDesk = () => {};
/** When the desk answered each request that carried a session, by session. */
const sent = new Map();
const refused = [];
/** Requests whose headers could not be read: they would be missing from the count. */
const unread = [];

async function open(screen) {
  const context = await browser.newContext({ locale: screen.locale, viewport: { width: screen.width, height: 900 } });
  const page = await context.newPage();
  // Answers only: an aborted request never reached the desk. The sign-out the board refuses is a
  // page.route mock (DELETE), so only GETs count.
  const reading = [];
  const record = async (response) => {
    const url = new URL(response.url());
    const request = response.request();
    if (!url.pathname.startsWith("/desk/v1/") || request.method() !== "GET") return;
    const at = Date.now();
    if (response.status() === 429) refused.push(`${screen.id} ${url.pathname}`);
    const session = /__Host-relevo_session=([^;]+)/.exec((await request.allHeaders()).cookie ?? "")?.[1];
    if (session) sent.set(session, [...(sent.get(session) ?? []), at].sort((a, b) => a - b));
  };
  const onResponse = (response) => reading.push(record(response));
  page.on("response", onResponse);
  try {
    if (screen.setup) await screen.setup(page, context);
    await page.goto(screen.url, { waitUntil: "load" });
    if (screen.ready) await screen.ready(page);
  } finally {
    // Closing the context fails the headers still being read, outside any test: read them first.
    page.off("response", onResponse);
    unread.push(...(await Promise.allSettled(reading)).filter((r) => r.status === "rejected").map((r) => `${screen.id}: ${r.reason}`));
    await context.close();
  }
}

/** The desk's bucket (BurstLimiter): the tokens left after these requests, at the last one. */
function tokensLeft(times) {
  let tokens = SESSION_BURST;
  let at = times[0];
  for (const now of times) {
    tokens = Math.min(SESSION_BURST, tokens + Math.max(0, now - at) / SESSION_REFILL_MS);
    at = now;
    if (tokens >= 1) tokens -= 1;
  }
  return tokens;
}

before(async () => {
  process.env.LIVING_CANVAS_DESK_PORT = String(await freePortPair());
  const listeners = new Set(process.listeners("exit"));
  canvas = (await import("../../../../.living-canvas/screens.mjs")).default;
  const added = process.listeners("exit").filter((listener) => !listeners.has(listener));
  stopDemoDesk = () => added.forEach((listener) => listener(0));
  browser = await (await chromium()).launch();
});
after(async () => {
  await browser?.close();
  stopDemoDesk();
});

test("H9 BLOQUEANTE (A5): opening the canvas's boards leaves the demo session room for the next shell load", async () => {
  const unopened = [];
  for (const screen of canvas.screens) await open(screen).catch(() => unopened.push(screen.id));
  assert.deepEqual(unopened, [], "every board of the canvas opened");
  assert.deepEqual(unread, [], "every answered request was counted");
  assert.ok(sent.size > 0, "the shell's boards reached the desk with a session");
  const left = [...sent.values()].map((times) => ({ requests: times.length, left: Number(tokensLeft(times).toFixed(2)) }));
  assert.deepEqual(refused, [], "no request was refused with 429");
  assert.deepEqual(left.filter((s) => s.left < MARGIN), [], `a session keeps ${MARGIN} of its ${SESSION_BURST} requests for the next shell load`);
});
