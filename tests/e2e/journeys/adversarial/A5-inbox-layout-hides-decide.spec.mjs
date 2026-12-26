/**
 * Adversarial pass on «Inbox» (RELE-44). The README promises the open unit to read, with what the proposer wrote
 * fenced, and «Hold to approve» (or «Slide to approve» on narrow touch screens) to publish the version read.
 * The living canvas and the qa pass look at 1440 px and 390 px only.
 *
 * H1 BLOQUEANTE (A5): with the seeded example unit, any window from 768 px to about 1240 px wide (an iPad in
 * portrait, half of a 1920 px screen, a 1024 px laptop window) scrolls sideways: the reading column is squeezed
 * (48 px at 820 px, one word per line) and the decide control sits past the right edge of the screen.
 * H2 BLOQUEANTE (A5): at 390 px, an ordinary Python test path (`tests/desk/test_lease_…_minutes.py`, no hyphen to
 * break at) widens the page to 591 px; the slide track runs past the screen edge, and dragging the thumb to the
 * edge of the phone publishes nothing.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, signInThroughTheWeb, startSigninDesk } from "./signin-desk.mjs";

const UNIT = "U-relief-0012";
const PY_PATH = "tests/desk/test_lease_expiry_without_a_beat_after_fifteen_minutes.py";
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

/** The page's width against the screen, the reading column and the decide control's right edge. */
function measure(page) {
  return page.evaluate(() => {
    const doc = globalThis.document;
    const box = (selector) => doc.querySelector(selector)?.getBoundingClientRect() ?? null;
    const control = box(".hold") ?? box(".slide");
    return {
      pageWidth: doc.documentElement.scrollWidth,
      screen: doc.documentElement.clientWidth,
      reading: Math.round(box(".review")?.width ?? 0),
      controlRight: Math.round(control?.right ?? Infinity),
    };
  });
}

const WINDOWS = [
  { name: "iPad in portrait", width: 820, height: 1180, touch: true },
  { name: "half of a 1920 px screen", width: 960, height: 1000, touch: false },
  { name: "a 1024 px laptop window", width: 1024, height: 768, touch: false },
  { name: "the first width with the whole sidebar", width: 1100, height: 800, touch: false },
  { name: "a small laptop", width: 1280, height: 720, touch: false },
  { name: "the narrowest phone", width: 320, height: 568, touch: true },
];

for (const win of WINDOWS) {
  test(`H1 BLOQUEANTE (A5): at ${win.width} px (${win.name}) the unit is readable and its decide control on screen`, async () => {
    const context = await browser.newContext({
      viewport: { width: win.width, height: win.height }, hasTouch: win.touch, isMobile: win.touch,
    });
    const page = await context.newPage();
    try {
      await signInThroughTheWeb(page, desk.origin, `/inbox/${UNIT}`);
      await page.locator(".review").waitFor();
      const got = await measure(page);
      assert.ok(got.pageWidth <= got.screen, `the page scrolls sideways: ${got.pageWidth} px on a ${got.screen} px screen`);
      assert.ok(got.controlRight <= got.screen, `the decide control ends at ${got.controlRight} px, past the ${got.screen} px screen`);
      assert.ok(got.reading >= 280, `the reading column is ${got.reading} px wide`);
    } finally {
      await context.close();
    }
  });
}

test("H2 BLOQUEANTE (A5): at 390 px a Python test path keeps the page on screen and the slide publishes", async () => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  try {
    await page.route(`**/desk/v1/units/${UNIT}`, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      const answer = await route.fetch();
      const unit = await answer.json();
      unit.red_test.path = PY_PATH;
      return route.fulfill({ response: answer, json: unit });
    });
    await signInThroughTheWeb(page, desk.origin, `/inbox/${UNIT}`);
    const thumb = page.getByRole("button", { name: `Slide to approve ${UNIT}` });
    await thumb.scrollIntoViewIfNeeded();
    const got = await measure(page);
    // The person drags the thumb as far as the phone goes: its right edge.
    const box = await thumb.boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    for (let x = box.x + box.width / 2; x < got.screen - 1; x += 20) await page.mouse.move(x, y);
    await page.mouse.move(got.screen - 1, y);
    await page.mouse.up();
    await page.waitForTimeout(1200);
    const live = await page.locator(".inbox__live").textContent();
    assert.deepEqual(
      { scrollsSideways: got.pageWidth > got.screen, published: /Published U-relief-0012/.test(live ?? "") },
      { scrollsSideways: false, published: true },
      `page ${got.pageWidth} px on a ${got.screen} px screen; status «${live}»`,
    );
  } finally {
    await context.close();
  }
});
