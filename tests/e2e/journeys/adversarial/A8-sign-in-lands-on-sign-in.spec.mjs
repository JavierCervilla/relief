/**
 * Adversarial journeys on the web's «Sign in» (RELE-41), in a real browser. The README promises that the
 * web trades the code for the token and the token for the session, and that a session that expires
 * returns to «Sign in» and, once in, to the section where the person was.
 *
 * Needs the built desk and web and Playwright's library (no browser harness in this repo):
 *   npm run build && npm --prefix web run build
 *   PLAYWRIGHT_CORE=/path/to/playwright-core/index.mjs node --test tests/e2e/journeys/adversarial/
 * A plain `test` asserts the promise and is red while its finding is open; `assert.rejects(…, "fix-forward…")`
 * holds the promise of a hardening and turns red the day it is fixed.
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

/** Where the page is and whether it shows the shell (its «Sign out») or «Sign in». */
async function whereIs(page) {
  const path = new URL(page.url()).pathname;
  const shell = await page.getByRole("button", { name: "Sign out" }).isVisible();
  const signIn = await page.getByRole("heading", { name: "Sign in" }).isVisible();
  return { path, shell, signIn };
}

test("H1 BLOQUEANTE (A8): a person whose sign-in worked lands in the shell, not back on «Sign in»", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signInThroughTheWeb(page, desk.origin, "/sign-in");
  const cookies = await context.cookies();
  assert.ok(cookies.some((c) => c.name === "__Host-relevo_session"), "the desk opened the session");
  assert.deepEqual(await whereIs(page), { path: "/inbox", shell: true, signIn: false });
  await context.close();
});

test("H1 BLOQUEANTE (A8), sibling: «Session expired» brings the person back to the section, signed in", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  // The URL the shell itself writes when its poll gets a 401 on /disputes (shell.tsx, `expired`).
  await signInThroughTheWeb(page, desk.origin, "/sign-in?expired=1&next=%2Fdisputes");
  assert.deepEqual(await whereIs(page), { path: "/disputes", shell: true, signIn: false });
  await context.close();
});

test("H3 ENDURECIMIENTO (A8): a signed-out link to a section keeps the section through «Sign in»", async () => {
  await assert.rejects(async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      // A shared link, or yesterday's tab after the 12 h session ran out: no cookie, so the web asks to sign in.
      await page.goto(`${desk.origin}/disputes`);
      await page.waitForURL(/\/sign-in/);
      const next = new URL(page.url()).searchParams.get("next");
      assert.equal(next, "/disputes", "the way back to the section survives the redirect to «Sign in»");
    } finally {
      await context.close();
    }
  }, "fix-forward H3: the web drops the section when it sends a signed-out link to «Sign in» (app.tsx, useWho)");
});
