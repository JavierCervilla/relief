/**
 * Adversarial pass, round 4, on «Inbox» (RELE-44). Round 4 lets a person leave a unit while its decision is
 * still on its way: «a late answer on a unit the person left neither navigates nor re-reads over the one they
 * opened». The README still promises, for every decision, «sin respuesta o con un `5xx`, «Retry»».
 *
 * H6 ENDURECIMIENTO (A3): the person holds «Hold to approve» on A, the desk is slow, and they open B. The desk
 * then answers A with a `503`. Nothing on B says so (no band, nothing in the live region), and once they decide
 * B the failure of A is gone for good: back on A there is no band and no «Retry». A is still in the list, so
 * nothing is lost but the approval the person believes they gave.
 * H7 ENDURECIMIENTO (A10): while A's decision is on its way, B's action bar says «Sending…» and inks all 32
 * ticks of B's fingerprint, the drawing of what would be signed, though nothing about B is being sent.
 *
 * Both stay as expected failures (`assert.rejects`, «fix-forward»): they turn red when the behaviour is fixed.
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, signInThroughTheWeb, startSigninDesk } from "./signin-desk.mjs";

const HOLD_MS = 1300;
const SLOW_MS = 2000;
const unit = (n) => `U-relief-${String(n).padStart(4, "0")}`;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
let desk;
let browser;
before(async () => {
  desk = await startSigninDesk({ proposed: [101, 102, 103, 111, 112] });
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

async function hold(page, name) {
  await page.getByRole("button", { name }).hover();
  await page.mouse.down();
  await page.waitForTimeout(HOLD_MS);
  await page.mouse.up();
}

const shown = (page, id) => page.locator(".review__id").getByText(id, { exact: true }).waitFor();
const openRow = (page, id) => page.getByRole("option", { name: new RegExp(id) }).click();

/** A's publish waits, then the desk answers `503`: the person has moved to B by then. */
async function slowFailure(page, id) {
  await page.route(`**/desk/v1/units/${id}/publish`, async (route) => {
    await sleep(SLOW_MS);
    return route.fulfill({ status: 503, json: { error: "unavailable", message: "restarting" } });
  });
}

test("H6 ENDURECIMIENTO (A3): a 5xx on a unit the person left is told, and «Retry» survives deciding another unit", async () => {
  const [a, b] = [unit(101), unit(102)];
  const { context, page } = await signedIn(`/inbox/${a}`);
  try {
    await slowFailure(page, a);
    await hold(page, `Hold to approve ${a}`);
    await openRow(page, b);
    await shown(page, b);
    await page.waitForTimeout(SLOW_MS + 500);
    const onB = { bands: await page.locator(".band").allTextContents(), live: await page.locator(".inbox__live").textContent() };
    await hold(page, `Hold to approve ${b}`);
    await page.locator(".inbox__live").getByText(`Published ${b}`, { exact: false }).waitFor();
    await openRow(page, a);
    await shown(page, a);
    await page.waitForTimeout(500);
    const retryOnA = await page.getByRole("button", { name: "Retry" }).count();
    await assert.rejects(async () => {
      assert.ok(onB.bands.length > 0 || /U-relief-0101/.test(onB.live ?? ""),
        `on B nothing says that the approval of ${a} failed: ${JSON.stringify(onB)}`);
      assert.equal(retryOnA, 1, `back on ${a}, after deciding ${b}, there is no «Retry» for the approval that failed`);
    }, "fix-forward: H6, the failure of a decision on a unit the person left is never told once they decide another");
  } finally {
    await context.close();
  }
});

test("H7 ENDURECIMIENTO (A10): while A's decision is on its way, B's action bar does not say it is sending B", async () => {
  const [a, b] = [unit(111), unit(112)];
  const { context, page } = await signedIn(`/inbox/${a}`);
  try {
    await slowFailure(page, a);
    await hold(page, `Hold to approve ${a}`);
    await openRow(page, b);
    await shown(page, b);
    await page.waitForTimeout(200);
    const bar = page.getByRole("region", { name: new RegExp(b) });
    const status = (await bar.locator(".action-bar__status").textContent()) ?? "";
    await assert.rejects(async () => {
      assert.doesNotMatch(status, /Sending/, `B's action bar says «${status}» while only ${a} is being sent`);
    }, "fix-forward: H7, the open unit's action bar says «Sending…» for another unit's decision");
  } finally {
    await context.close();
  }
});
