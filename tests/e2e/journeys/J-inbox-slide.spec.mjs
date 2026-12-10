/**
 * Journey of «Slide to approve» (RELE-44, review of PR #30) on a phone, with real touches (Chrome's
 * `Input.dispatchTouchEvent`): only the finger that took the thumb decides, and only by letting go near the end;
 * a cancelled touch decides nothing; near the end the words say that letting go confirms.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, signInThroughTheWeb, startSigninDesk } from "./adversarial/signin-desk.mjs";

const unit = (n) => `U-relief-${String(n).padStart(4, "0")}`;
let desk;
let browser;
before(async () => {
  desk = await startSigninDesk({ proposed: [71, 72, 73] });
  browser = await (await chromium()).launch();
});
after(async () => {
  await browser?.close();
  await desk?.close();
});

async function onPhone(id) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await signInThroughTheWeb(page, desk.origin, `/inbox/${id}`);
  const sent = [];
  page.on("request", (r) => r.method() === "POST" && /\/units\/U-/.test(r.url()) && sent.push(r.url()));
  const cdp = await context.newCDPSession(page);
  const touch = (type, touchPoints) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });
  return { context, page, sent, touch };
}

const centre = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

/** Finger 1 takes the thumb and drags it to the end of the track; resolves to where it is now. */
async function dragToEnd(page, touch, id) {
  const thumb = page.getByRole("button", { name: `Slide to approve ${id}` });
  await thumb.scrollIntoViewIfNeeded();
  const from = centre(await thumb.boundingBox());
  const track = await page.locator(".slide").boundingBox();
  const to = { x: track.x + track.width - 4, y: from.y };
  await touch("touchStart", [{ ...from, id: 1 }]);
  for (let i = 1; i <= 10; i += 1) {
    await touch("touchMove", [{ x: from.x + ((to.x - from.x) * i) / 10, y: from.y, id: 1 }]);
  }
  await page.waitForTimeout(100);
  return { to, thumb };
}

const status = (page) => page.locator(".inbox__live");

test("near the end of the track the words say that letting go approves", async () => {
  const id = unit(71);
  const { context, page, touch } = await onPhone(id);
  try {
    const { to } = await dragToEnd(page, touch, id);
    assert.equal(await page.locator(".slide__text").textContent(), "Release to approve");
    await touch("touchEnd", []);
    await status(page).getByText(`Published ${id}`, { exact: false }).waitFor();
    assert.ok(to.x > 0);
  } finally {
    await context.close();
  }
});

test("a cancelled touch at the end of the track decides nothing", async () => {
  const id = unit(72);
  const { context, page, sent, touch } = await onPhone(id);
  try {
    await dragToEnd(page, touch, id);
    await touch("touchCancel", []);
    await page.waitForTimeout(800);
    assert.deepEqual(sent, []);
    assert.equal(await status(page).textContent(), "");
  } finally {
    await context.close();
  }
});

test("a second finger letting go does not decide the first finger's slide", async () => {
  const id = unit(73);
  const { context, page, sent, touch } = await onPhone(id);
  try {
    const { to, thumb } = await dragToEnd(page, touch, id);
    const second = centre(await thumb.boundingBox());
    await touch("touchStart", [{ ...to, id: 1 }, { ...second, id: 2 }]);
    // `touchEnd` lifts the fingers it lists: here the second one only.
    await touch("touchEnd", [{ ...second, id: 2 }]);
    await page.waitForTimeout(800);
    assert.deepEqual(sent, [], "the second finger's release decides nothing");
    await touch("touchEnd", [{ ...to, id: 1 }]);
    await status(page).getByText(`Published ${id}`, { exact: false }).waitFor();
  } finally {
    await context.close();
  }
});
