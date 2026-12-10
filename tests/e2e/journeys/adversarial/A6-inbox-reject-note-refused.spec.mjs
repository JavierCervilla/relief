/**
 * Adversarial pass on «Inbox» (RELE-44). The README promises «Reject» with a reason from the closed list and an
 * optional note, confirmed by holding. The note field takes anything up to its length.
 *
 * H3 BLOQUEANTE (A6): a person's note with an everyday emoji written with a zero-width joiner (the shrug,
 * U+1F937 U+200D U+2642 U+FE0F), or text pasted with a soft hyphen or a zero-width space, is refused by the desk (`400 bad_request`: hidden codepoints are
 * not allowed in a note). The sheet has already closed, so the reason and the note are gone, and the screen says only
 * «The desk refused it (400 bad_request).» — nothing tells the person that the note is the cause.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, signInThroughTheWeb, startSigninDesk } from "./signin-desk.mjs";

const HOLD_MS = 1300;
const NOTES = [
  { what: "an emoji with a zero-width joiner", note: "Not a real failure \u{1F937}\u200D\u2642\uFE0F the assertion checks the message text." },
  { what: "text pasted with a soft hyphen", note: "The assertion checks the mes\u00adsage text, not the state." },
];
let desk;
let browser;
before(async () => {
  desk = await startSigninDesk({ proposed: [12, 13] });
  browser = await (await chromium()).launch();
});
after(async () => {
  await browser?.close();
  await desk?.close();
});

for (const [i, { what, note }] of NOTES.entries()) {
  const id = `U-relief-00${12 + i}`;
  test(`H3 BLOQUEANTE (A6): a reject note with ${what} either lands or stays for the person to fix`, async () => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    try {
      await signInThroughTheWeb(page, desk.origin, `/inbox/${id}`);
      await page.getByRole("button", { name: "Reject", exact: true }).click();
      const sheet = page.getByRole("dialog", { name: `Reject ${id}` });
      await sheet.getByRole("radio", { name: /The test does not fail for the right reason/ }).check();
      await sheet.getByRole("textbox").fill(note);
      await page.getByRole("button", { name: `Hold to reject ${id}` }).hover();
      await page.mouse.down();
      await page.waitForTimeout(HOLD_MS);
      await page.mouse.up();
      await page.waitForTimeout(1200);
      const live = (await page.locator(".inbox__live").textContent()) ?? "";
      const rejected = new RegExp(`Rejected ${id}`).test(live);
      const kept = (await sheet.count()) === 1 ? await sheet.getByRole("textbox").inputValue() : null;
      const bands = await page.locator(".band").allTextContents();
      assert.ok(rejected || kept === note,
        `not rejected, and the note is gone: sheet open=${kept !== null}, bands=${JSON.stringify(bands)}`);
    } finally {
      await context.close();
    }
  });
}
