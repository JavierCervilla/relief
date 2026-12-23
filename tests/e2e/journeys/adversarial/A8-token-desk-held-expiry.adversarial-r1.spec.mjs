/**
 * qa-adversario, RELE-90 round 1. «Tokens» on the built desk and web (`signin-desk.mjs`). The
 * promise: a new token stays until the person says they saved it, and only then an ended session
 * leaves for «Sign in»; and with the request budget spent, a change is not blamed for the list's read.
 *
 * H8 (A8): the session ends with a token unsaved, and the person signs in again in another tab. The
 * page's own reads work again, but «I've saved it» still leaves for «Session expired».
 *
 * H9 (A5): the desk refuses a revoke and says «Try again in 1 s». The page's quiet read, sent after
 * that same second, takes the request that came back, and the person's «Retry» is refused again.
 *
 * H10 (A1, older than RELE-90): «Retry» after a failed mint stays on while the mint is on its way. A
 * double click mints two tokens and the second takes the place of the first, which nobody saw.
 *
 * All three are open and not blocking: the correct behaviour sits inside `assert.rejects`, so each
 * test turns red once its finding is fixed (then drop the `rejects`, and it stays as a gate).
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
// A desk per scene: the scenes of one desk share its request budget.
beforeEach(async () => {
  desk = await startSigninDesk();
});
afterEach(async () => {
  await desk?.close();
});

async function onTokens(scene) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  try {
    await signInThroughTheWeb(page, desk.origin, "/tokens");
    await scene(page, context);
  } finally {
    await context.close();
  }
}

const saved = (page) => page.getByRole("button", { name: "I've saved it" });

async function mintReader(page) {
  await page.getByRole("radio", { name: /reader/ }).check();
  await page.getByRole("button", { name: "Mint token" }).click();
}

/** The shell's own read of the desk, as when the tab comes back; resolves to its status. */
async function pollNow(page) {
  const answer = page.waitForResponse((r) => r.url().includes("/desk/v1/inbox"));
  await page.evaluate(() => void globalThis.document.dispatchEvent(new Event("visibilitychange")));
  return (await answer).status();
}

test("H8 ENDURECIMIENTO (A8): signed in again in another tab, «I've saved it» stays in the desk", async () => {
  await onTokens(async (page, context) => {
    await mintReader(page);
    await saved(page).waitFor();
    await context.clearCookies();
    assert.equal(await pollNow(page), 401);
    const other = await context.newPage();
    await signInThroughTheWeb(other, desk.origin, "/inbox");
    // Control: the session is live again for this page too, and the token is still on it.
    assert.equal(await pollNow(page), 200);
    await saved(page).click();
    await page.waitForTimeout(1000);
    const seen = new URL(page.url()).pathname;
    await assert.rejects(async () => {
      assert.equal(seen, "/tokens", "the session is live: there is nothing to sign in to");
    }, "fix-forward H8: an end put off is not forgotten when the session is live again");
  });
});

/**
 * Spends the budget, presses «Revoke token» in the same tick, and presses it again `waitMs` after the
 * desk refused it. All of it in the page: the bucket refills by the clock, and a slow runner drifts.
 */
async function revokeTwice(page, waitMs) {
  await page.evaluate(async (wait) => {
    const press = () => globalThis.document.querySelector(".sheet .btn--reject").click();
    const pause = (ms) => new Promise((done) => setTimeout(done, ms));
    const read = async () => (await fetch("/desk/v1/tokens")).status;
    while ((await read()) !== 429);
    // The read that goes through again took the only request there was: the bucket is empty.
    while ((await read()) === 429) await pause(20);
    press();
    while (globalThis.document.querySelector(".sheet .band") === null) await pause(10);
    await pause(wait);
    press();
  }, waitMs);
  await page.waitForTimeout(500);
}

test("H9 ENDURECIMIENTO (A5): a refused revoke, sent again after the wait the desk asked, goes through", async () => {
  await onTokens(async (page) => {
    await mintReader(page);
    await saved(page).click();
    await page.getByRole("button", { name: "Revoke", exact: true }).click();
    const revokes = [];
    page.on("response", (r) => {
      if (r.request().method() === "DELETE") revokes.push(r.status());
    });
    await revokeTwice(page, 1300);
    assert.equal(revokes[0], 429, "control: the budget was spent");
    assert.equal(revokes.length, 2, "control: it was sent again");
    await assert.rejects(async () => {
      assert.equal(revokes[1], 204, "1 s was asked and 1.3 s were given");
    }, "fix-forward H9: the page's quiet read takes the request the person was told to wait for");
  });
});

test("H10 ENDURECIMIENTO (A1): a double click on «Retry» never mints a token nobody sees", async () => {
  await onTokens(async (page) => {
    const minted = [];
    let sent = 0;
    await page.route("**/desk/v1/tokens", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      if (++sent === 1) return route.abort();
      const answer = await route.fetch();
      minted.push((await answer.json()).token);
      await new Promise((done) => setTimeout(done, 200));
      return route.fulfill({ response: answer });
    });
    await mintReader(page);
    await page.getByRole("button", { name: "Retry" }).dblclick();
    await saved(page).waitFor();
    await page.waitForTimeout(700);
    const shown = await page.locator(".tokens__minted input").inputValue();
    assert.ok(minted.includes(shown), "control: the desk minted the token on screen");
    // Compared as a boolean: a failure must not print a token.
    const allSeen = minted.every((token) => token === shown);
    await assert.rejects(async () => {
      assert.equal(allSeen, true, "every token the desk minted was shown");
    }, "fix-forward H10: the second token takes the place of the first, unseen");
  });
});
