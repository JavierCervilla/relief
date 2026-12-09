/**
 * Adversarial pass on RELE-42, round 3 (qa-adversario): the living canvas against the web it draws. The
 * README promises «Todas las pantallas de la web, tal como son», and «Sign in» «en cada estado». The
 * canvas's boards are the screens `.living-canvas/screens.mjs` lists, written by hand; nothing compares
 * that list with the states the web can show. This journey opens every screen of the canvas the way the
 * skill's capture does (setup, goto, ready) on the demo desk the module starts, and records what each
 * one paints; then it shows, on the same demo desk, that the web reaches a state no board has.
 *
 * Needs the built desk and web, and Chromium for the pinned playwright-core (CI's «Gate» job runs the
 * `*.spec.mjs` journeys after building both; see A8-sign-in-lands-on-sign-in.spec.mjs).
 *
 * H4 BLOQUEANTE: «Sign in» when the sign-in did not finish (`failed`: the person cancels at the issuer,
 * which comes back with `?error=`, or the code is refused) is in no board. A plain `test`, red until the
 * canvas draws it or the README stops promising every state.
 * H5 ENDURECIMIENTO: the shell's link with the desk when it drops («Reconnecting to the desk», then «No
 * connection to the desk»: the dot changes and the counters stay empty) is in no board; the README lists
 * the shell's screens without it. The wanted behaviour sits inside `assert.rejects`, so this test turns
 * red once a board draws it, to be flipped to a plain assertion.
 */

import assert from "node:assert/strict";
import { createServer } from "node:net";
import { after, before, test } from "node:test";

import { chromium } from "./signin-desk.mjs";

/** A port whose next one is free too: the demo desk's issuer takes it. */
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
/** screens.mjs stops its demo desk on the process's exit; the journey stops it when it is done. */
let stopDemoDesk = () => {};
/** What each board of the canvas paints, by screen id. */
const painted = new Map();

/** Opens one screen as capture.mjs does and returns what the state-bearing elements show. */
async function paint(screen) {
  const context = await browser.newContext({ locale: screen.locale, viewport: { width: screen.width, height: 900 } });
  const page = await context.newPage();
  try {
    if (screen.setup) await screen.setup(page, context);
    await page.goto(screen.url, { waitUntil: "load" });
    if (screen.ready) await screen.ready(page);
    return {
      signInError: await page.locator(".signin__error").isVisible(),
      conn: (await page.locator(".conn-dot").count()) ? await page.locator(".conn-dot").first().getAttribute("data-state") : null,
    };
  } finally {
    await context.close();
  }
}

before(async () => {
  process.env.LIVING_CANVAS_DESK_PORT = String(await freePortPair());
  const before = new Set(process.listeners("exit"));
  canvas = (await import("../../../../.living-canvas/screens.mjs")).default;
  const added = process.listeners("exit").filter((listener) => !before.has(listener));
  stopDemoDesk = () => added.forEach((listener) => listener(0));
  browser = await (await chromium()).launch();
  for (const screen of canvas.screens) painted.set(screen.id, await paint(screen));
});
after(async () => {
  await browser?.close();
  stopDemoDesk();
});

const screenOf = (id) => canvas.screens.find((s) => s.id === id);

test("precondition: every board of the canvas opened, and the shell's boards show the link with the desk", () => {
  assert.equal(painted.size, canvas.screens.length);
  const shell = [...painted.entries()].filter(([, p]) => p.conn !== null);
  assert.ok(shell.length >= 10, `the shell's boards were reached (${shell.length})`);
});

test("H4 BLOQUEANTE (A12): «Sign in» after a sign-in that did not finish is a board of the canvas", async () => {
  // Control: the web shows it, on the canvas's own demo desk, to a person who cancelled at the issuer.
  const start = screenOf("Entrar-start-en");
  const context = await browser.newContext({ locale: start.locale });
  const page = await context.newPage();
  try {
    await start.setup(page, context);
    await page.goto(`${new URL(start.url).origin}/sign-in?error=access_denied&state=x`, { waitUntil: "load" });
    await page.locator(".signin__error").waitFor();
    assert.match(await page.locator(".signin__error").innerText(), /did not finish/);
  } finally {
    await context.close();
  }
  const boards = [...painted.entries()].filter(([, p]) => p.signInError).map(([id]) => id);
  assert.notDeepEqual(boards, [], "some board draws «The sign-in did not finish. Try again.»");
});

test("H5 (fixed, RELE-42 r4) (A12, A3): the shell with its link to the desk dropped is a board of the canvas", async () => {
  // Control: the first inbox read fails and the shell says «Reconnecting to the desk».
  const inbox = screenOf("Inbox-en");
  const context = await browser.newContext({ locale: inbox.locale });
  const page = await context.newPage();
  try {
    await inbox.setup(page, context);
    await page.route("**/desk/v1/inbox", (route) => route.abort("internetdisconnected"));
    await page.goto(inbox.url, { waitUntil: "load" });
    await page.locator('.conn-dot[data-state="retrying"]').waitFor();
  } finally {
    await context.close();
  }
  const states = new Set([...painted.values()].map((p) => p.conn).filter((s) => s !== null));
  // Fixed in round 4 (board «Sin-conexion»): the ratchet is now a plain assertion.
  assert.ok(states.has("retrying") || states.has("offline"), `the boards only draw: ${[...states].join(", ")}`);
});
