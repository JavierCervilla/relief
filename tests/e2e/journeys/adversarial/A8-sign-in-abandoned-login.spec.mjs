/**
 * Adversarial journey on «Sign in» with a live session (RELE-43 round 2), in a real browser, on the built
 * desk and web (see `signin-desk.mjs` and the header of `A8-sign-in-lands-on-sign-in.spec.mjs` for how CI
 * runs these). The README promises: «quien abre «Sign in» con una sesión viva pasa directamente a su
 * sección». It does not when the tab still holds a login it abandoned:
 *
 * H7 (A8): in tab A the person clicks «Continue with email» and comes back from the issuer with Back (the
 * login in flight stays in the tab's session storage). They sign in in tab B. Back in tab A, the public
 * page's «Sign in» shows «Check your email», not the desk, though the session is live.
 *
 * ENDURECIMIENTO: it takes two tabs and an abandoned login, and the person can still finish signing in;
 * nothing about the session or its data is wrong. The correct behaviour sits inside `assert.rejects`, so
 * this test is green while the finding is open and turns red once it is fixed (then drop the `rejects`).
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

test("H7 ENDURECIMIENTO (A8): a tab with an abandoned login, opened on «Sign in» with a live session, reaches the desk", async () => {
  const context = await browser.newContext();
  const tabA = await context.newPage();
  try {
    await tabA.goto(`${desk.origin}/sign-in`);
    await tabA.getByRole("button", { name: "Continue with email" }).click();
    await tabA.waitForURL(/127\.0\.0\.1/);
    await tabA.goBack();
    await tabA.getByText("Check your email").waitFor();
    const tabB = await context.newPage();
    await signInThroughTheWeb(tabB, desk.origin, "/sign-in");
    assert.equal(await tabB.getByRole("button", { name: "Sign out" }).isVisible(), true, "precondition: the session is live");
    await tabA.goto(`${desk.origin}/`);
    await tabA.getByRole("link", { name: "Sign in", exact: true }).click();
    await tabA.waitForURL(/\/sign-in/);
    await tabA.waitForLoadState("networkidle");
    await tabA.waitForTimeout(1000);
    const seen = {
      shell: await tabA.getByRole("button", { name: "Sign out" }).isVisible(),
      checkEmail: await tabA.getByText("Check your email").isVisible(),
    };
    await assert.rejects(async () => {
      assert.deepEqual(seen, { shell: true, checkEmail: false }, "a live session goes on to the desk");
    }, "fix-forward H7: a stale login in flight keeps a signed-in person on «Check your email»");
  } finally {
    await context.close();
  }
});
