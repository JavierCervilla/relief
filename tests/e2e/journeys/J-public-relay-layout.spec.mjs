/**
 * Journey on the public page (`/es`), in a real browser, on the built desk and web (see `signin-desk.mjs`).
 *
 * Found by a person on a phone (2026-12-10): the relay list stayed stuck at the top while the text scrolled
 * under it. public-parts.css is imported first, so the equal-specificity rules of public.css after it undid
 * the phone layout and kept `position: sticky` where the relay sits above the text. Now the relay sticks
 * only beside the text. This stays as a gate at a phone, a tablet and a desktop width.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, startSigninDesk } from "./adversarial/signin-desk.mjs";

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

/** Where the relay sits against the text once the reader has scrolled past the first section. */
async function relayAfterScroll(width) {
  const page = await browser.newPage({ viewport: { width, height: 800 } });
  try {
    await page.goto(`${desk.origin}/es`);
    await page.locator(".pub-relay").waitFor();
    await page.evaluate(() => globalThis.scrollTo(0, 900));
    return await page.evaluate(() => {
      const relay = globalThis.document.querySelector(".pub-relay").getBoundingClientRect();
      const text = globalThis.document.querySelector(".pub-text").getBoundingClientRect();
      const covers =
        relay.right > text.left && text.right > relay.left && relay.bottom > text.top && text.bottom > relay.top;
      return { covers, beside: relay.right <= text.left };
    });
  } finally {
    await page.close();
  }
}

for (const [width, beside] of [
  [390, false],
  [820, false],
  [1280, true],
]) {
  test(`at ${width} px the relay never covers the text after scrolling`, async () => {
    assert.deepEqual(await relayAfterScroll(width), { covers: false, beside });
  });
}
