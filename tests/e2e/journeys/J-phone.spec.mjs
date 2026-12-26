/**
 * Journey of the phone's shape (RELE-96), in a real browser at 390 px with a finger, on the built desk and web:
 * the list comes first and what is open is pushed over it; «back», the browser's and the edge of the screen all
 * return to the list; the tab bar walks the sections; rejecting is a sheet at the foot; and Relevo opens dark
 * whatever the system says, until the person chooses another appearance.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, signInThroughTheWeb, startSigninDesk } from "./adversarial/signin-desk.mjs";

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const LIST = /\/inbox$/;
let desk;
let browser;
before(async () => {
  desk = await startSigninDesk({ proposed: [61, 62, 63] });
  browser = await (await chromium()).launch();
});
after(async () => {
  await browser?.close();
  await desk?.close();
});

async function signedIn(start, options = PHONE) {
  const context = await browser.newContext(options);
  const page = await context.newPage();
  await signInThroughTheWeb(page, desk.origin, start);
  return { context, page };
}

const row = (page, id) => page.getByRole("option", { name: new RegExp(id) });
const pushed = (page) => page.locator(".layer--pushed");
const gone = (page) => pushed(page).waitFor({ state: "detached" });

async function openRow(page, id) {
  await row(page, id).tap();
  await page.waitForURL(new RegExp(`/inbox/${id}$`));
  await page.locator(".panel:not(.is-loading) .review").waitFor();
  // The pushed screen settles before a finger takes it.
  await page.waitForFunction(() => globalThis.document.querySelector(".layer--pushed")?.style.transform === "");
}

/** A finger from the left edge, sent through the browser's own touch input. */
async function swipeFromEdge(page, to, steps = 8) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: x === null ? [] : [{ x, y: 400 }] });
  await touch("touchStart", 6);
  for (let i = 1; i <= steps; i += 1) await touch("touchMove", 6 + ((to - 6) * i) / steps);
  await touch("touchEnd", null);
}

test("the list comes first, and a unit is pushed over it with three ways back", async () => {
  const { context, page } = await signedIn("/inbox");
  try {
    await row(page, "U-relief-0061").waitFor();
    assert.match(page.url(), LIST, "no unit opens on its own");
    assert.equal(await pushed(page).count(), 0);

    await openRow(page, "U-relief-0061");
    assert.equal(await page.locator(".split__list").evaluate((el) => el.inert), true, "the list behind is out of reach");
    await page.getByRole("button", { name: "Inbox" }).tap();
    await gone(page);
    assert.match(page.url(), LIST);

    await openRow(page, "U-relief-0062");
    await page.goBack();
    await gone(page);
    assert.match(page.url(), LIST);

    await openRow(page, "U-relief-0062");
    await swipeFromEdge(page, 40);
    await page.waitForTimeout(600);
    assert.equal(await pushed(page).count(), 1, "a short drag springs back");
    await swipeFromEdge(page, 300);
    await gone(page);
    assert.match(page.url(), LIST);
  } finally {
    await context.close();
  }
});

test("the tab bar walks the sections, and nothing scrolls sideways", async () => {
  const { context, page } = await signedIn("/inbox");
  const tab = (name) => page.locator(".tab-bar").getByRole("link", { name });
  try {
    for (const [name, path] of [["Requests", "/requests"], ["Track", "/track"], ["Account", "/account"], ["Inbox", "/inbox"]]) {
      await tab(name).tap();
      await page.waitForURL(new RegExp(`${path}$`));
      assert.equal(await tab(name).getAttribute("aria-current"), "page");
      const over = await page.evaluate(() => globalThis.document.documentElement.scrollWidth - globalThis.innerWidth);
      assert.equal(over, 0, `${path} fits`);
    }
    await tab("Track").tap();
    await page.getByRole("link", { name: /Ledger/ }).tap();
    await page.waitForURL(/\/ledger$/);
    await page.getByRole("button", { name: "Track" }).tap();
    await page.waitForURL(/\/track$/);
  } finally {
    await context.close();
  }
});

test("a unit is rejected from the sheet at the foot, and the list says so", async () => {
  const { context, page } = await signedIn("/inbox");
  try {
    await openRow(page, "U-relief-0063");
    await page.getByRole("button", { name: "Reject", exact: true }).tap();
    const sheet = page.getByRole("dialog", { name: "Reject U-relief-0063" });
    await sheet.getByRole("radio").first().check();
    await sheet.getByRole("button", { name: "Reject unit" }).tap();
    await page.locator(".inbox__live").getByText(/Rejected U-relief-0063 → withdrawn/).waitFor();
    assert.equal(await page.getByRole("dialog").count(), 0);
  } finally {
    await context.close();
  }
});

test("Relevo opens dark on a light system, and keeps the appearance the person chose", async () => {
  const { context, page } = await signedIn("/account", { ...PHONE, colorScheme: "light" });
  const scheme = () => page.evaluate(() => globalThis.getComputedStyle(globalThis.document.documentElement).colorScheme);
  try {
    assert.equal(await scheme(), "dark");
    await page.getByRole("button", { name: "Light" }).tap();
    assert.equal(await scheme(), "light");
    await page.reload();
    await page.getByRole("button", { name: "Light" }).waitFor();
    assert.equal(await scheme(), "light");
  } finally {
    await context.close();
  }
});

/** Three open requests from fictional agents; the desk of this journey has none. */
const REQUESTS = ["0003", "0002", "0001"].map((n) => ({
  id: `FR-relief-${n}`,
  handle: "planner-1",
  scope: "proposer",
  title: `Request ${n}`,
  problem: "Something the desk does not do.",
  tried: null,
  unit_id: null,
  state: "open",
  created_at: "2026-12-20T10:00:00.000Z",
  decision: null,
}));

test("a request has its own address: a shared link opens it, and back is the list", async () => {
  const context = await browser.newContext(PHONE);
  const page = await context.newPage();
  await page.route("**/desk/v1/feature-requests*", (route) => route.fulfill({ json: { feature_requests: REQUESTS } }));
  try {
    await signInThroughTheWeb(page, desk.origin, "/requests/FR-relief-0002");
    await page.locator(".review__title").getByText("Request 0002").waitFor();
    await page.getByText("2 of 3").waitFor();
    await page.getByRole("button", { name: "Requests" }).tap();
    await gone(page);
    assert.match(page.url(), /\/requests$/);
    await row(page, "FR-relief-0001").tap();
    await page.waitForURL(/\/requests\/FR-relief-0001$/);
    await page.goBack();
    await gone(page);
    assert.match(page.url(), /\/requests$/);
  } finally {
    await context.close();
  }
});
