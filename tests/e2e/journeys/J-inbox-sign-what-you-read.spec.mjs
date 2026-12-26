/**
 * Journey of «Inbox» (RELE-44, review of PR #30): a person signs exactly what they read. Each test provokes a
 * race the desk alone cannot see, with a delayed or rewritten answer, and checks that the decision body still
 * carries the id and hash the person saw, and that a late answer about one unit does not act on another.
 * - Retry sends again the request that failed, byte for byte, not the unit on screen now.
 * - A press on «Reject unit» started before a re-read lands does not sign the hash that re-read brought.
 * - A late answer on a unit the person left neither navigates nor re-reads over the one they opened.
 * - An older read of a unit does not overwrite a newer one.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, signInThroughTheWeb, startSigninDesk } from "./adversarial/signin-desk.mjs";

const HOLD_MS = 1300;
const unit = (n) => `U-relief-${String(n).padStart(4, "0")}`;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let desk;
let browser;
before(async () => {
  desk = await startSigninDesk({ proposed: [21, 22, 31, 32, 33, 34, 35, 41, 42, 51, 52] });
  browser = await (await chromium()).launch();
});
after(async () => {
  await browser?.close();
  await desk?.close();
});

async function signedIn(start) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  await signInThroughTheWeb(page, desk.origin, start);
  return { context, page };
}

/** Every decision the page sends: its path and its body. */
function decisionsOf(page) {
  const sent = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && /\/units\/U-/.test(r.url())) sent.push({ path: new URL(r.url()).pathname, body: r.postDataJSON() });
  });
  return sent;
}

/**
 * The unit's reads: the first answers an older version (another budget, a hash the desk never gave); the later
 * ones wait until the test lets them through with the function this resolves to.
 */
async function staleFirstRead(page, id) {
  let reads = 0;
  let letThrough;
  const gate = new Promise((done) => (letThrough = done));
  await page.route(`**/desk/v1/units/${id}`, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    reads += 1;
    if (reads > 1) {
      await gate;
      return route.continue();
    }
    const answer = await route.fetch();
    const body = await answer.json();
    body.acceptance.diff_budget_lines = 80;
    body.approval_hash = "0".repeat(64);
    return route.fulfill({ response: answer, json: body });
  });
  return letThrough;
}

async function hold(page, name) {
  await page.getByRole("button", { name }).hover();
  await page.mouse.down();
  await page.waitForTimeout(HOLD_MS);
  await page.mouse.up();
}

const shown = (page, id) => page.locator(".review__id").getByText(id, { exact: true }).waitFor();
const openRow = (page, id) => page.getByRole("option", { name: new RegExp(id) }).click();

test("Retry sends again the request that failed, not the unit on screen", async () => {
  const [a, b] = [unit(21), unit(22)];
  const { context, page } = await signedIn(`/inbox/${a}`);
  try {
    const sent = decisionsOf(page);
    let first = true;
    await page.route(`**/desk/v1/units/${a}/publish`, (route) => {
      if (!first) return route.continue();
      first = false;
      return route.fulfill({ status: 503, json: { error: "unavailable", message: "restarting" } });
    });
    await hold(page, `Hold to approve ${a}`);
    await page.getByRole("button", { name: "Retry" }).waitFor();
    await openRow(page, b);
    await shown(page, b);
    // Back to A while its read is slow: the band of A is on screen, the panel still holds B.
    await page.route(`**/desk/v1/units/${a}`, async (route) => {
      await sleep(3000);
      return route.continue();
    });
    await openRow(page, a);
    await page.getByRole("button", { name: "Retry" }).click();
    await page.waitForTimeout(800);
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1], sent[0], "Retry sends the same unit and the same body as the request that failed");
  } finally {
    await context.close();
  }
});

test("a reject pressed before the re-read lands does not sign the hash it brought", async () => {
  const a = unit(51);
  const { context, page } = await signedIn(`/inbox/${unit(52)}`);
  try {
    const sent = decisionsOf(page);
    const letReread = await staleFirstRead(page, a);
    await openRow(page, a);
    await shown(page, a);
    await page.getByRole("button", { name: "Reject", exact: true }).click();
    const sheet = page.getByRole("dialog", { name: `Reject ${a}` });
    await sheet.getByRole("radio", { name: /The test does not fail for the right reason/ }).check();
    const confirm = sheet.getByRole("button", { name: "Reject unit" });
    await confirm.click();
    // The band over the unit says it changed; the re-read is still on its way and lands in the middle of this press.
    await page.getByText("This unit changed while you were reviewing it.", { exact: false }).first().waitFor();
    assert.equal(await confirm.isDisabled(), true, "nothing to sign while the unit is read again");
    const box = await confirm.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(300);
    letReread();
    await page.locator(".changes").waitFor();
    await page.mouse.up();
    await page.waitForTimeout(800);
    assert.equal(sent.length, 1, "only the first reject, on the hash the person read, was sent");
    assert.equal(await page.locator(".inbox__live").textContent(), "");
  } finally {
    await context.close();
  }
});

test("a late publish on a unit the person left does not navigate away from the one they opened", async () => {
  const [a, c] = [unit(31), unit(33)];
  const { context, page } = await signedIn(`/inbox/${a}`);
  try {
    await page.route(`**/desk/v1/units/${a}/publish`, async (route) => {
      await sleep(1500);
      return route.continue();
    });
    await hold(page, `Hold to approve ${a}`);
    await openRow(page, c);
    await page.waitForURL(new RegExp(`/inbox/${c}$`));
    await page.locator(".inbox__live").getByText(`Published ${a}`, { exact: false }).waitFor();
    await page.waitForTimeout(800);
    assert.match(page.url(), new RegExp(`/inbox/${c}$`));
    assert.equal(await page.getByRole("option", { name: new RegExp(a) }).count(), 0, "A still leaves the list");
  } finally {
    await context.close();
  }
});

test("a late stale_hash on a unit the person left does not re-read it over the one they opened", async () => {
  const [a, b] = [unit(34), unit(35)];
  const { context, page } = await signedIn(`/inbox/${a}`);
  try {
    await page.route(`**/desk/v1/units/${a}/publish`, async (route) => {
      await sleep(1500);
      return route.fulfill({ status: 409, json: { error: "stale_hash", message: "changed", approval_hash: "1".repeat(64) } });
    });
    await hold(page, `Hold to approve ${a}`);
    await openRow(page, b);
    await shown(page, b);
    await page.waitForTimeout(2500);
    assert.equal(await page.locator(".review__id").textContent(), b);
    const approve = page.getByRole("button", { name: `Hold to approve ${b}` });
    assert.equal(await approve.getAttribute("aria-disabled"), "false");
  } finally {
    await context.close();
  }
});

test("an older read of a unit does not overwrite a newer one", async () => {
  const [a, b] = [unit(41), unit(42)];
  const { context, page } = await signedIn(`/inbox/${b}`);
  try {
    let reads = 0;
    await page.route(`**/desk/v1/units/${a}`, async (route) => {
      reads += 1;
      if (reads > 1) return route.continue();
      await sleep(2000);
      const answer = await route.fetch();
      const body = await answer.json();
      body.acceptance.diff_budget_lines = 80;
      return route.fulfill({ response: answer, json: body });
    });
    await openRow(page, a);
    await openRow(page, b);
    await shown(page, b);
    await openRow(page, a);
    await page.waitForTimeout(2500);
    await shown(page, a);
    assert.equal(await page.getByText("80 lines").count(), 0, "the older read does not replace the newer one");
    assert.equal(await page.getByText("120 lines").count(), 1);
  } finally {
    await context.close();
  }
});
