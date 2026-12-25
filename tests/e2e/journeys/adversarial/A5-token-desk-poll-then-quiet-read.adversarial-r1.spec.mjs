/**
 * qa-adversario, RELE-95 round 1. «Tokens» on the built desk and web (`signin-desk.mjs`). The promise:
 * with the request budget spent, the quiet read after a change that worked leaves the request that comes
 * back for the person's next change, so a «Retry» after the wait the desk asked goes through.
 *
 * G2 (A5, gate): the «Retry» comes late in the quiet read's own wait, when a shorter one would have run.
 *
 * H12 (A5): the shell reads the desk too, every 30 s and when the tab comes back. When that read takes
 * the request the person waited for, the «Retry» is refused; the quiet read runs before the second wait
 * ends and takes the next one, so the second «Retry» is refused too. Open: `assert.rejects` keeps it as
 * an expected failure, and turns red when it is fixed.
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
 * With one request left, revokes the first token, and the second `gapMs` later. Each wait of `waits` is
 * counted from the refusal before it, and ends in one more press; the tab comes back `backMs` after the
 * first refusal. All of it in the page: the bucket refills by the clock, and a runner drifts.
 */
async function revokeAndRetry(page, plan) {
  await page.evaluate(async ({ gapMs, waits, backMs }) => {
    const { document } = globalThis;
    const find = (css) => document.querySelector(css);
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
    await pause(gapMs);
    await open();
    press();
    await until(() => find(".sheet .band") !== null);
    if (backMs !== null) setTimeout(() => document.dispatchEvent(new Event("visibilitychange")), backMs);
    for (const wait of waits) {
      await pause(wait);
      press();
    }
  }, plan);
  await page.waitForTimeout(500);
}

/** The answers of the desk to the revokes and to the shell's read, in order. */
async function answersOf(plan) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  try {
    await signInThroughTheWeb(page, desk.origin, "/tokens");
    await mintReader(page);
    await mintReader(page);
    await page.locator(".tokens__table tbody tr").nth(1).waitFor();
    const seen = { revokes: [], shell: [] };
    page.on("response", (r) => {
      if (r.request().method() === "DELETE") seen.revokes.push(r.status());
      if (r.url().includes("/desk/v1/inbox")) seen.shell.push(r.status());
    });
    await revokeAndRetry(page, plan);
    return seen;
  } finally {
    await context.close();
  }
}

test("G2 (A5, gate): a «Retry» late in the quiet read's wait goes through", async () => {
  const { revokes } = await answersOf({ gapMs: 600, waits: [1100], backMs: null });
  assert.deepEqual(revokes, [204, 429, 204]);
});

test("H12 (A5): after the shell took one request, the quiet read does not take the next", async () => {
  const { revokes, shell } = await answersOf({ gapMs: 0, waits: [1300, 1100], backMs: 1050 });
  assert.deepEqual(shell, [200], "control: the shell's read took the request that came back");
  assert.deepEqual(revokes.slice(0, 3), [204, 429, 429], "control: the first «Retry» was refused");
  assert.equal(revokes.length, 4, "control: the second «Retry» was sent");
  await assert.rejects(async () => {
    assert.equal(revokes[3], 204, "1 s was asked and 1.1 s were given");
  }, "fix-forward: with the shell's read in between, the quiet read still takes the person's request");
});
