/**
 * Adversarial journey on «Sign in» without a connection (RELE-41), in a real browser. The web has an
 * «offline» state (sign-in-state.ts) and the shell's «No connection to the desk» text, but when the
 * request for `GET /desk/v1/login` never gets an answer the card says the desk does not sign people in
 * at all. Run it as A8-sign-in-lands-on-sign-in.spec.mjs says.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, startSigninDesk } from "./signin-desk.mjs";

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

test("H6 ENDURECIMIENTO (A9): a dropped connection is not told «This desk does not sign people in»", async () => {
  await assert.rejects(async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(`${desk.origin}/sign-in`);
      await page.route("**/desk/v1/login", (route) => route.abort("internetdisconnected"));
      await page.getByRole("button", { name: "Continue with email" }).click();
      await page.waitForTimeout(600);
      const card = await page.locator(".signin__card").innerText();
      assert.doesNotMatch(card, /does not sign people in/, "the desk's login exists; only the connection failed");
    } finally {
      await context.close();
    }
  }, "fix-forward H6: a failed request to the desk reads as a desk without login (sign-in.tsx, start)");
});
