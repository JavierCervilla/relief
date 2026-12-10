/**
 * Journey of the «Inbox» list and reading (RELE-44, review of PR #30): a unit decided while the list was still
 * on its way does not come back; Home and End bring the row they select into view; the test path the proposer
 * wrote is fenced like the rest of what they wrote.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, signInThroughTheWeb, startSigninDesk } from "./adversarial/signin-desk.mjs";

const unit = (n) => `U-relief-${String(n).padStart(4, "0")}`;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const MANY = Array.from({ length: 30 }, (_, i) => 101 + i);
let desk;
let browser;
before(async () => {
  desk = await startSigninDesk({ proposed: [...MANY, 201, 202] });
  browser = await (await chromium()).launch();
});
after(async () => {
  await browser?.close();
  await desk?.close();
});

async function signedIn(start, height = 900) {
  const context = await browser.newContext({ viewport: { width: 1440, height } });
  const page = await context.newPage();
  await signInThroughTheWeb(page, desk.origin, start);
  return { context, page };
}

test("a unit decided while the list is on its way does not come back when it lands", async () => {
  const id = unit(201);
  const { context, page } = await signedIn(`/inbox/${id}`);
  try {
    // The desk answers at once; the answer reaches the page four seconds later.
    await page.route("**/desk/v1/units?*", async (route) => {
      const answer = await route.fetch();
      await sleep(4000);
      return route.fulfill({ response: answer });
    });
    await page.reload();
    const approve = page.getByRole("button", { name: `Hold to approve ${id}` });
    await page.waitForFunction((name) => {
      const el = [...globalThis.document.querySelectorAll("button")].find((b) => b.getAttribute("aria-label") === name);
      return el?.getAttribute("aria-disabled") === "false";
    }, `Hold to approve ${id}`);
    await approve.hover();
    await page.mouse.down();
    await page.waitForTimeout(1300);
    await page.mouse.up();
    await page.locator(".inbox__live").getByText(`Published ${id}`, { exact: false }).waitFor();
    await page.getByRole("option").first().waitFor({ timeout: 8000 });
    await page.waitForTimeout(300);
    assert.equal(await page.getByRole("option", { name: new RegExp(id) }).count(), 0);
  } finally {
    await context.close();
  }
});

/** Whether the option is inside the window, top to bottom. */
const inView = (option) => option.evaluate((el) => {
  const box = el.getBoundingClientRect();
  return box.top >= -1 && box.bottom <= globalThis.innerHeight + 1;
});

test("Home and End bring the row they select into view and keep the focus on the list", async () => {
  const { context, page } = await signedIn("/inbox", 600);
  try {
    const list = page.getByRole("listbox");
    await list.focus();
    await page.keyboard.press("End");
    const last = page.getByRole("option").last();
    await page.waitForFunction(() => globalThis.document.querySelector('.unit-list [role="option"]:last-child')?.getAttribute("aria-selected") === "true");
    assert.equal(await inView(last), true, "End shows the last row");
    await page.keyboard.press("Home");
    const first = page.getByRole("option").first();
    await page.waitForFunction(() => globalThis.document.querySelector('.unit-list [role="option"]:first-child')?.getAttribute("aria-selected") === "true");
    assert.equal(await inView(first), true, "Home shows the first row");
    assert.equal(await list.evaluate((el) => el === globalThis.document.activeElement), true);
  } finally {
    await context.close();
  }
});

test("the red test's path, which the proposer wrote, is fenced", async () => {
  const { context, page } = await signedIn(`/inbox/${unit(202)}`);
  try {
    await page.locator(".part__path").waitFor();
    assert.equal(await page.locator(".fence .part__path").count(), 1);
  } finally {
    await context.close();
  }
});
