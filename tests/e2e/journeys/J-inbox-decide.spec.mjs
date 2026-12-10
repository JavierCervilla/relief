/**
 * Journey of «Inbox» (RELE-44), in a real browser, on the built desk and web (`adversarial/signin-desk.mjs`):
 * a person publishes one proposal by holding «Hold to approve», rejects another with a reason by holding «Hold
 * to reject», and signs a third again after the desk answers `409 stale_hash`. The stale hash is provoked by
 * rewriting the first read of U-relief-0014 (a changed `diff_budget_lines` and a hash the desk never gave): the
 * publish is refused, the web reads the unit again, names the changed field and the second hold publishes.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, signInThroughTheWeb, startSigninDesk } from "./adversarial/signin-desk.mjs";

const HOLD_MS = 1300;
let desk;
let browser;
before(async () => {
  desk = await startSigninDesk({ proposed: [12, 13, 14] });
  browser = await (await chromium()).launch();
});
after(async () => {
  await browser?.close();
  await desk?.close();
});

/** The first read of U-relief-0014 answers an older version of it; every later read is the desk's own. */
async function staleFirstRead(page) {
  let reads = 0;
  await page.route("**/desk/v1/units/U-relief-0014", async (route) => {
    reads += 1;
    if (reads > 1 || route.request().method() !== "GET") return route.continue();
    const answer = await route.fetch();
    const unit = await answer.json();
    unit.acceptance.diff_budget_lines = 80;
    unit.approval_hash = "0".repeat(64);
    return route.fulfill({ response: answer, json: unit });
  });
}

async function holdWithPointer(page, name) {
  await page.getByRole("button", { name }).hover();
  await page.mouse.down();
  await page.waitForTimeout(HOLD_MS);
  await page.mouse.up();
}

const status = (page) => page.locator(".inbox__live");
const options = (page) => page.getByRole("option");

test("Inbox: hold to publish, reject with a reason, and sign again after stale_hash", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const blocked = [];
  page.on("console", (m) => /Content Security Policy/i.test(m.text()) && blocked.push(m.text()));
  try {
    await staleFirstRead(page);
    await signInThroughTheWeb(page, desk.origin, "/inbox");
    assert.equal(await options(page).count(), 3);
    await page.getByRole("option", { name: /U-relief-0012/ }).click();
    await page.waitForURL(/\/inbox\/U-relief-0012$/);

    // Letting go early publishes nothing.
    await page.getByRole("button", { name: "Hold to approve U-relief-0012" }).hover();
    await page.mouse.down();
    await page.waitForTimeout(300);
    await page.mouse.up();
    await page.waitForTimeout(500);
    assert.equal(await status(page).textContent(), "");

    // Holding Enter for a second publishes: the row leaves and the next unit opens.
    await page.getByRole("button", { name: "Hold to approve U-relief-0012" }).focus();
    await page.keyboard.down("Enter");
    await page.waitForTimeout(HOLD_MS);
    await page.keyboard.up("Enter");
    await status(page).getByText(/Published U-relief-0012 → open · D-[0-9a-f]{32}/).waitFor();
    await page.waitForURL(/\/inbox\/U-relief-0013$/);
    assert.equal(await options(page).count(), 2);

    // Reject: Esc closes the sheet and gives the focus back; a reason is required, then hold in red.
    const reject = page.getByRole("button", { name: "Reject", exact: true });
    await reject.click();
    await page.getByRole("dialog").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await page.getByRole("dialog").count(), 0);
    assert.equal(await reject.evaluate((el) => el === globalThis.document.activeElement), true);
    await reject.click();
    const sheet = page.getByRole("dialog", { name: "Reject U-relief-0013" });
    await sheet.waitFor();
    assert.equal(await sheet.getByRole("button", { name: "Hold to reject U-relief-0013" }).getAttribute("aria-disabled"), "true");
    await sheet.getByRole("radio", { name: /The test does not fail for the right reason/ }).check();
    await sheet.getByRole("textbox").fill("The failing assertion checks the error text.");
    await holdWithPointer(page, "Hold to reject U-relief-0013");
    await status(page).getByText(/Rejected U-relief-0013 → withdrawn · D-[0-9a-f]{32}/).waitFor();
    await page.waitForURL(/\/inbox\/U-relief-0014$/);

    // stale_hash: the band, the changed field, then a second hold publishes the version read now.
    await holdWithPointer(page, "Hold to approve U-relief-0014");
    await page.getByText("This unit changed while you were reviewing it.", { exact: false }).waitFor();
    await page.locator(".changes").getByText("acceptance.diff_budget_lines").waitFor();
    assert.equal(await status(page).textContent(), "");
    await holdWithPointer(page, "Hold to approve U-relief-0014");
    await status(page).getByText(/Published U-relief-0014 → open/).waitFor();
    await page.getByText("Nothing to approve.").waitFor();
    await page.locator(".nav-item .count").first().getByText("0", { exact: true }).waitFor();
    assert.deepEqual(blocked, []);
  } finally {
    await context.close();
  }
});
