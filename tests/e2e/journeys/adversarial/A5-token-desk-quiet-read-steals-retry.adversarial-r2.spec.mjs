/**
 * qa-adversario, RELE-90 round 2. «Tokens» on the built desk and web (`signin-desk.mjs`), against the
 * fixes of round 1. The promise: with the request budget spent, a change is not blamed for the list's
 * read, and that read does not take the request the desk told the person to wait for.
 *
 * H11 (A5): H9's fix stops the read after a REFUSED change. The read of the change BEFORE it, the one
 * that worked, still waits for the same second: revoke one token, then the next, and the «Retry» of the
 * second is refused again after the wait the desk asked. Open: `assert.rejects` keeps it as an expected
 * failure, and turns red when it is fixed.
 */

import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";

import { chromium, signInThroughTheWeb, startSigninDesk } from "./signin-desk.mjs";

let desk;
let browser;
before(async () => {
  browser = await (await chromium()).launch();
});
after(async () => {
  await browser?.close();
});
beforeEach(async () => {
  desk = await startSigninDesk();
});
afterEach(async () => {
  await desk?.close();
});

async function mintReader(page) {
  await page.getByRole("radio", { name: /reader/ }).check();
  await page.getByRole("button", { name: "Mint token" }).click();
  await page.getByRole("button", { name: "I've saved it" }).click();
}

/**
 * With one request left, revokes the first token and at once the second, and presses again `waitMs` after
 * the desk refused that one. All of it in the page: the bucket refills by the clock, and a runner drifts.
 */
async function revokeTwoInARow(page, waitMs) {
  await page.evaluate(async (wait) => {
    const find = (css) => globalThis.document.querySelector(css);
    const pause = (ms) => new Promise((done) => setTimeout(done, ms));
    const until = async (seen) => {
      while (!seen()) await pause(5);
    };
    const read = async () => (await fetch("/desk/v1/tokens")).status;
    const press = () => find(".sheet .btn--reject").click();
    const open = async () => {
      find(".tokens__table tbody button").click();
      await until(() => find(".sheet") !== null);
    };
    await open();
    while ((await read()) !== 429);
    // The read that goes through again took the only request there was: the bucket is empty.
    while ((await read()) === 429) await pause(20);
    await pause(1050);
    press();
    await until(() => find(".sheet") === null);
    await open();
    press();
    await until(() => find(".sheet .band") !== null);
    await pause(wait);
    press();
  }, waitMs);
  await page.waitForTimeout(500);
}

test("H11 (A5): the read of a revoke that worked does not take the next one's «Retry»", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  try {
    await signInThroughTheWeb(page, desk.origin, "/tokens");
    await mintReader(page);
    await mintReader(page);
    await page.locator(".tokens__table tbody tr").nth(1).waitFor();
    const revokes = [];
    page.on("response", (r) => {
      if (r.request().method() === "DELETE") revokes.push(r.status());
    });
    await revokeTwoInARow(page, 1300);
    assert.equal(revokes.length, 3, "control: two revokes, and the second sent again");
    assert.deepEqual(revokes.slice(0, 2), [204, 429], "control: the first worked and spent the budget");
    await assert.rejects(async () => {
      assert.equal(revokes[2], 204, "1 s was asked and 1.3 s were given");
    }, "fix-forward: the read of the change before still takes the request the person waits for");
  } finally {
    await context.close();
  }
});
