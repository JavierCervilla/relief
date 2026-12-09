/**
 * Adversarial journey on the public page (RELE-43), in a real browser, on the built desk and web (see
 * `signin-desk.mjs` and the header of `A8-sign-in-lands-on-sign-in.spec.mjs` for how CI runs these).
 *
 * H4 (A8): before RELE-43, a signed-in person who opened `/` saw the desk. Now `/` is the public page,
 * whose only way in is «Sign in», and «Sign in» with a live session showed the sign-in screen again.
 * Fixed in RELE-43 round 2: «Sign in» opened with a live session goes on to the desk
 * (`web/src/auth/already-in.ts`). The ratchet is now a plain assertion and stays as a gate.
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

test("H4 (A8, fixed in RELE-43 r2): a signed-in person who opens / and clicks «Sign in» reaches the desk", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await signInThroughTheWeb(page, desk.origin, "/inbox");
    // Control: the session is live, the shell is on screen.
    assert.equal(await page.getByRole("button", { name: "Sign out" }).isVisible(), true);
    await page.goto(`${desk.origin}/`);
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    await page.waitForURL(/\/sign-in/);
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(1000);
    const seen = {
      shell: await page.getByRole("button", { name: "Sign out" }).isVisible(),
      signIn: await page.getByRole("button", { name: "Continue with email" }).isVisible(),
    };
    assert.deepEqual(seen, { shell: true, signIn: false });
  } finally {
    await context.close();
  }
});
