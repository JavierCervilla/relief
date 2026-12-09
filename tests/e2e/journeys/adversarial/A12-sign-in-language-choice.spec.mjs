/**
 * Adversarial journey on the language of «Sign in» (RELE-43 round 2), in a real browser, on the built desk
 * and web (see `signin-desk.mjs` and the header of `A8-sign-in-lands-on-sign-in.spec.mjs` for how CI runs
 * these). The README promises that the web saves `?lang=es` as the chosen language, and the language
 * switch says «the choice is remembered». The link and the switch both write that choice, and the one
 * that ran last on page load wins, not the one the person made last:
 *
 * H5 (A12): a person who once clicked «Entrar» on `/es` and now reads the English page `/` clicks «Sign in»
 * and gets «Entrar», in Spanish: the English page's link carries no `?lang`, so the stored Spanish wins.
 * H6 (A3): a person on `/sign-in?lang=es` who switches to EN and reloads the page is back in Spanish, and
 * their EN choice is overwritten in storage.
 *
 * ENDURECIMIENTO, both: a UI language, recoverable with the switch on the same screen, and outside what
 * the round promised (the Spanish page's link). The correct behaviour sits inside `assert.rejects`, so
 * each test is green while the finding is open and turns red once it is fixed (then drop the `rejects`).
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

async function heading(page) {
  const h1 = page.getByRole("heading", { level: 1 });
  await h1.waitFor();
  return (await h1.textContent())?.trim();
}

async function spanishSignIn(page) {
  await page.goto(`${desk.origin}/es`);
  await page.getByRole("link", { name: "Entrar", exact: true }).click();
  await page.waitForURL(/\/sign-in\?lang=es/);
  assert.equal(await heading(page), "Entrar", "precondition: the Spanish link opens a Spanish «Sign in»");
}

test("H5 ENDURECIMIENTO (A12): «Sign in» on the English page opens «Sign in» in English", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await spanishSignIn(page);
    await page.goto(`${desk.origin}/`);
    assert.equal(await page.locator("html").getAttribute("lang"), "en", "precondition: the English page");
    await page.getByRole("link", { name: "Sign in", exact: true }).click();
    await page.waitForURL(/\/sign-in/);
    const seen = await heading(page);
    await assert.rejects(async () => {
      assert.equal(seen, "Sign in", "the English page's «Sign in» opens in English");
    }, "fix-forward H5: the English page's «Sign in» opens in the language stored by an earlier «Entrar»");
  } finally {
    await context.close();
  }
});

test("H6 ENDURECIMIENTO (A3): switching «Sign in» to EN survives a reload", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await spanishSignIn(page);
    await page.getByRole("button", { name: "EN", exact: true }).click();
    assert.equal(await heading(page), "Sign in", "precondition: the switch turns the screen English");
    await page.reload();
    const seen = { heading: await heading(page), stored: await page.evaluate(() => localStorage.getItem("relevo.lang")) };
    await assert.rejects(async () => {
      assert.deepEqual(seen, { heading: "Sign in", stored: "en" }, "the person's EN choice is remembered");
    }, "fix-forward H6: a reload of /sign-in?lang=es overrides and overwrites the person's EN choice");
  } finally {
    await context.close();
  }
});
