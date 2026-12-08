/**
 * Adversarial journey on «Sign out» (RELE-41), in a real browser. The README promises «quién eres y
 * salir»: signing out revokes the session (`DELETE /desk/v1/session`). Here the desk never gets that
 * request (the network drops it, or the desk answers 503 busy), and the web must not show the person
 * signed out while the cookie still signs them in. Run it as A8-sign-in-lands-on-sign-in.spec.mjs says.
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

for (const [name, fail] of [
  ["the network drops the DELETE", (route) => route.abort()],
  ["the desk answers 503 busy", (route) => route.fulfill({ status: 503, contentType: "application/json", body: '{"error":"unavailable","reason":"the desk is busy"}' })],
]) {
  test(`H2 BLOQUEANTE (A3): «Sign out» never shows a person signed out whose session still works (${name})`, async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await signInThroughTheWeb(page, desk.origin, "/sign-in");
    await page.goto(`${desk.origin}/inbox`);
    await page.getByRole("button", { name: "Sign out" }).waitFor();
    await page.route(SESSION_ROUTE, (route) => (route.request().method() === "DELETE" ? fail(route) : route.continue()));
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForTimeout(800);
    const showsSignedOut = await page.getByRole("heading", { name: "Sign in" }).isVisible();
    await page.unroute(SESSION_ROUTE);
    // The next person at this browser opens the desk.
    await page.goto(`${desk.origin}/inbox`);
    await page.waitForLoadState("networkidle");
    const stillSignedIn = await page.getByRole("button", { name: "Sign out" }).isVisible();
    assert.equal(showsSignedOut && stillSignedIn, false, `shown signed out: ${showsSignedOut}; session still works: ${stillSignedIn}`);
    await context.close();
  });
}
