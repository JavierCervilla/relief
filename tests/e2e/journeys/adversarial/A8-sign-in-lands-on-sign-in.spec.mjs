/**
 * Adversarial journeys on the web's «Sign in» (RELE-41), in a real browser. The README promises that the
 * web trades the code for the token and the token for the session, and that a session that expires
 * returns to «Sign in» and, once in, to the section where the person was.
 *
 * Needs the built desk and web, and Chromium for the pinned playwright-core (a root devDependency).
 * CI («Gate» job) runs them as:
 *   npm run build && npm --prefix web run build
 *   npx playwright-core install --with-deps chromium
 *   node --test tests/e2e/journeys/adversarial/*.spec.mjs
 * With another playwright-core whose browser is already installed, point PLAYWRIGHT_CORE at its
 * `index.mjs`. Node 22 does not take a directory here: list the files, or let the shell's glob do it.
 * Each `test` asserts a promise: H1 and H3 were open findings, fixed, and stay as permanent gates.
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
});
