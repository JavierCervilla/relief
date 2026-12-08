/**
 * Adversarial journey on where a finished sign-in lands (RELE-41, round 4), in a real browser. `safeNext`
 * lets through a `next` that the page then cannot go to: `/\t/evil.example` (the browser drops the tab
 * and reads `//evil.example`, another origin, so `history.replaceState` throws) and `/sign-in` (the same
 * screen, so nothing re-renders). The sign-in works and the desk opens the session, but the person stays
 * on «Signing you in…» for good, with no way on. The open redirect does not happen.
 *
 * H8 ENDURECIMIENTO: the link must be crafted. The correct behaviour sits inside `assert.rejects`, so this
 * test is green while the finding is open and turns red once it is fixed (then drop the `rejects`).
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

for (const next of ["%2F%09%2Fevil.example", "%2Fsign-in"]) {
  test(`H8 ENDURECIMIENTO (A2): a sign-in with next=${next} does not stay on «Signing you in…»`, async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await signInThroughTheWeb(page, desk.origin, `/sign-in?next=${next}`);
      const cookies = await context.cookies();
      assert.ok(cookies.some((c) => c.name === "__Host-relevo_session"), "precondition: the desk opened the session");
      assert.equal(new URL(page.url()).origin, desk.origin, "the open redirect does not happen");
      const stuck = await page.getByText("Signing you in…").isVisible();
      const shell = await page.getByRole("button", { name: "Sign out" }).isVisible();
      await assert.rejects(async () => {
        assert.equal(stuck, false, "the person is not left on «Signing you in…»");
        assert.equal(shell, true, "a signed-in person lands in the shell");
      }, "fix-forward H8: a next the page cannot go to leaves the sign-in hanging");
    } finally {
      await context.close();
    }
  });
}
