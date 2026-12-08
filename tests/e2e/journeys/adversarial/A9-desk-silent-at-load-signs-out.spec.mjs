/**
 * Adversarial journey on loading the web while the desk does not answer (RELE-41, round 4), in a real
 * browser. The README promises that only a session that ends, or a section opened without one, leads to
 * «Sign in», and that when the desk does not answer «Sign in» says so. Here the person's session is alive
 * and the desk only misses the first `GET /desk/v1/session` (a restart, or its own 503 when the store is
 * busy): the web shows the plain «Sign in» card, says nothing about the connection, and keeps showing it
 * after the desk is back, because a signed-in person on `/sign-in` is never sent on.
 *
 * H7 ENDURECIMIENTO: the correct behaviour sits inside `assert.rejects`, so this test is green while the
 * finding is open and turns red once it is fixed (then drop the `rejects` and keep it as a gate).
 * Run it as A8-sign-in-lands-on-sign-in.spec.mjs says.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, signInThroughTheWeb, startSigninDesk } from "./signin-desk.mjs";

let desk;
let browser;
before(async () => {
  desk = await startSigninDesk();
  browser = await (await chromium()).launch();
});
after(async () => {
  await browser?.close();
  await desk?.close();
});

const SESSION_ROUTE = "**/desk/v1/session";
const BUSY = '{"error":"unavailable","reason":"the desk is busy"}';

for (const [name, miss] of [
  ["the request gets no answer", (route) => route.abort("connectionrefused")],
  ["the desk answers 503 busy", (route) => route.fulfill({ status: 503, contentType: "application/json", body: BUSY })],
]) {
  test(`H7 ENDURECIMIENTO (A9): a live session is not sent to «Sign in» when the desk misses the load (${name})`, async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await signInThroughTheWeb(page, desk.origin, "/sign-in");
      await page.route(SESSION_ROUTE, (route) => (route.request().method() === "GET" ? miss(route) : route.continue()));
      await page.goto(`${desk.origin}/disputes`);
      await page.waitForTimeout(800);
      const during = await page.locator("body").innerText();
      const path = new URL(page.url()).pathname;
      await page.unroute(SESSION_ROUTE);
      const alive = await context.request.get(`${desk.origin}/desk/v1/session`);
      assert.equal(alive.status(), 200, "precondition: the person's session is still alive");
      await page.reload();
      await page.waitForLoadState("networkidle");
      const afterBack = await page.getByRole("button", { name: "Sign out" }).isVisible();
      await assert.rejects(async () => {
        const told = path !== "/sign-in" || /No connection to the desk|Reconnecting to the desk/.test(during);
        assert.ok(told, `with the desk silent the page went to ${path} and said: ${during.replace(/\n/g, " | ")}`);
        assert.ok(afterBack, "once the desk answers again, a reload shows the person signed in");
      }, "fix-forward H7: a desk that misses the load is shown as «signed out»");
    } finally {
      await context.close();
    }
  });
}
