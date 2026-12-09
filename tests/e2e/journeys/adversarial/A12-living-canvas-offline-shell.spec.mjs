/**
 * Adversarial pass on RELE-42, round 4 (qa-adversario): the shell's «No connection to the desk».
 * Round 4 adds a class check (tests/docs/living-canvas.coverage.test.ts) that every ConnState has a shell
 * board, and exempts `offline` because it «needs two missed reads 30 s apart». It does not: the web reads
 * the inbox again whenever the tab becomes visible (web/src/shell/connection.ts), so a person whose desk
 * dropped and who switches tabs and back sees «No connection to the desk» in a second. The README still
 * promises «Todas las pantallas de la web, tal como son» and now names «sin conexión con el desk» among
 * the shell's boards; the board it means shows «Reconnecting to the desk», and neither «Qué no hay
 * todavía» nor ROADMAP.md says the offline shell is missing.
 *
 * Needs the built desk and web, and Chromium for the pinned playwright-core (see signin-desk.mjs).
 *
 * H10 ENDURECIMIENTO (A12): the offline shell is the rest of round 3's H5 (fix-forward, RELE-49). The
 * wanted behaviour sits inside `assert.rejects`, so this test turns red once a board draws it or the
 * README says it is missing; then flip it to a plain assertion.
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";

import { chromium } from "./signin-desk.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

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

test("H10 (fixed, RELE-42 r5): «No connection to the desk» is a board, or the README says it is missing", async () => {
  // Control: no 30 s wait. The first read fails, the tab comes back, the second read fails: offline.
  const inbox = canvas.screens.find((s) => s.id === "Inbox-en");
  const context = await browser.newContext({ locale: inbox.locale });
  const page = await context.newPage();
  try {
    await inbox.setup(page, context);
    await page.route("**/desk/v1/inbox", (route) => route.abort("internetdisconnected"));
    await page.goto(inbox.url, { waitUntil: "load" });
    await page.locator('.conn-dot[data-state="retrying"]').waitFor();
    const started = Date.now();
    // The tab comes back: the page runs this, so `document` is the browser's.
    await page.evaluate(() => globalThis.document.dispatchEvent(new Event("visibilitychange")));
    await page.locator('.conn-dot[data-state="offline"]').waitFor({ timeout: 5_000 });
    assert.ok(Date.now() - started < 5_000, "offline is reached without waiting for the 30 s poll");
    assert.match(await page.locator(".session").innerText(), /No connection to the desk/);
  } finally {
    await context.close();
  }

  const screens = readFileSync(join(ROOT, ".living-canvas/screens.mjs"), "utf8");
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  const roadmap = readFileSync(join(ROOT, "ROADMAP.md"), "utf8");
  const missing = readme.slice(readme.indexOf("## Qué no hay todavía"), readme.indexOf("## Arquitectura"));
  // Fixed in round 5 (board «Sin-conexion-total»): the ratchet is now a plain assertion.
  const drawn = screens.includes('data-state="offline"');
  const told = /sin conexión con la mesa|offline/i.test(missing) || /RELE-49/.test(roadmap);
  assert.ok(drawn || told, "the canvas draws the offline shell, or the README says it does not");
});
