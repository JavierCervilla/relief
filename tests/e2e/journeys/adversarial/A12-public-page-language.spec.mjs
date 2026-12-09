/**
 * Adversarial journey on the public page (RELE-43), in a real browser, on the built desk and web (see
 * `signin-desk.mjs` and the header of `A8-sign-in-lands-on-sign-in.spec.mjs` for how CI runs these).
 *
 * H3 (A12): a person reading the Spanish page (`/es`) who clicked «Entrar» landed on an English «Sign in»,
 * even with a Spanish browser. Fixed in RELE-43 round 2: the link carries `?lang=es`, which the web takes
 * as the person's choice. The ratchet is now a plain assertion and stays as a gate.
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

test("H3 (A12, fixed in RELE-43 r2): «Entrar» on the Spanish page opens «Sign in» in Spanish", async () => {
  const context = await browser.newContext({ locale: "es-ES" });
  const page = await context.newPage();
  try {
    await page.goto(`${desk.origin}/es`);
    assert.equal(await page.locator("html").getAttribute("lang"), "es");
    await page.getByRole("link", { name: "Entrar", exact: true }).click();
    await page.waitForURL(/\/sign-in/);
    const heading = page.getByRole("heading", { level: 1 });
    await heading.waitFor();
    const seen = { path: new URL(page.url()).pathname, heading: (await heading.textContent())?.trim() };
    assert.deepEqual(seen, { path: "/sign-in", heading: "Entrar" });
  } finally {
    await context.close();
  }
});
