/**
 * Adversarial pass on «Inbox» (RELE-44). The README promises: if the unit changed (`409 stale_hash`), the web reads
 * it again, marks the approved fields that changed with their before and after, and asks to sign again.
 *
 * H4 ENDURECIMIENTO (A3): when that re-read fails once (a `503` while the desk restarts) and the person presses
 * «Retry» on it, the screen shows the new version and says «No field you approve changed: only its hash did.»,
 * while `acceptance.diff_budget_lines` did change (80 → 120) and no field is marked. The desk still binds the
 * signature to the version on screen; the screen tells the person there is nothing to check.
 * The correct behaviour sits inside `assert.rejects`, so this test is green while the bug is open and turns red
 * the day it is fixed: then drop the `rejects` and keep the assertions as a gate.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, signInThroughTheWeb, startSigninDesk } from "./signin-desk.mjs";

const UNIT = "U-relief-0014";
let desk;
let browser;
before(async () => {
  desk = await startSigninDesk({ proposed: [14] });
  browser = await (await chromium()).launch();
});
after(async () => {
  await browser?.close();
  await desk?.close();
});

/** First read: an older version (another budget, a hash the desk never gave). Second read: a 503. Then the desk. */
async function staleThenFailedReread(page) {
  let reads = 0;
  await page.route(`**/desk/v1/units/${UNIT}`, async (route) => {
    if (route.request().method() !== "GET") return route.continue();
    reads += 1;
    if (reads === 2) return route.fulfill({ status: 503, json: { error: "unavailable", message: "restarting" } });
    const answer = await route.fetch();
    const unit = await answer.json();
    if (reads === 1) {
      unit.acceptance.diff_budget_lines = 80;
      unit.approval_hash = "0".repeat(64);
    }
    return route.fulfill({ response: answer, json: unit });
  });
}

test("H4 ENDURECIMIENTO (A3): after stale_hash and a failed re-read, the changed field is still named", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  try {
    await staleThenFailedReread(page);
    await signInThroughTheWeb(page, desk.origin, `/inbox/${UNIT}`);
    await page.getByRole("button", { name: `Hold to approve ${UNIT}` }).hover();
    await page.mouse.down();
    await page.waitForTimeout(1300);
    await page.mouse.up();
    await page.getByText("This unit changed while you were reviewing it.", { exact: false }).waitFor();
    await page.getByRole("button", { name: "Retry" }).click();
    await page.waitForTimeout(800);
    // Control: the screen now holds the desk's version (budget 120).
    await page.getByText("120 lines").waitFor();
    await assert.rejects(async () => {
      assert.equal(await page.getByText("No field you approve changed", { exact: false }).count(), 0);
      assert.equal(await page.locator(".changes").getByText("acceptance.diff_budget_lines").count(), 1);
    }, "fix-forward H4: after a failed re-read, the stale band says no approved field changed and marks none");
  } finally {
    await context.close();
  }
});
