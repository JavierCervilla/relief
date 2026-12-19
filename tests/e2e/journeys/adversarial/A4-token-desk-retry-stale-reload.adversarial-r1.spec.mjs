/**
 * qa-adversario, RELE-86 round 1. «Tokens» on the built desk and web (`signin-desk.mjs`). The
 * promise (CHANGELOG RELE-86): the list follows the desk; after a failed revoke or mint the screen
 * reads the list again, so a token minted whose answer was lost shows up and can be revoked.
 *
 * H1 ENDURECIMIENTO (A4, retry): the mint's answer is lost, the screen re-reads the list, and the
 * person presses «Retry» on the mint's band while that read is still on its way. The retry's token
 * is added to the list, then the older read lands and replaces the whole list: the token the person
 * has just been shown, and kept, is missing from «Live tokens» while the desk holds it. Whichever
 * answer lands last wins, not whichever request was sent last.
 *
 * H2 ENDURECIMIENTO (A1, concurrency): same race on the revoke side. While the re-read after a lost
 * mint is on its way, the person revokes another token; the older read lands and the revoked row
 * comes back as live.
 *
 * Both need the re-read to be slower than a person's next click (a slow or loaded desk), so the
 * entry is made on purpose: a reload of the page tells the truth. The correct behaviour sits inside
 * `assert.rejects`: each test is green while the finding is open and turns red once it is fixed
 * (then drop the `rejects`).
 */

import assert from "node:assert/strict";
import { after, before, test } from "node:test";

import { chromium, signInThroughTheWeb, startSigninDesk } from "./signin-desk.mjs";

let desk;
let browser;
before(async () => {
  desk = await startSigninDesk();
  browser = await (await chromium()).launch();
});
after(async () => {
  await browser?.close();
  await desk?.close();
});

/** What the desk lists, read with the page's own session (a GET needs no intent). */
async function deskTokens(page) {
  return page.evaluate(async () => (await (await fetch("/desk/v1/tokens")).json()).tokens);
}

/** A write as the web sends it: the page's Origin, its session cookie and `X-Relevo-Intent`. */
async function webWrite(page, method, path, body) {
  return page.evaluate(
    async ([m, p, b]) => {
      const headers = { "X-Relevo-Intent": "1" };
      if (b !== undefined) headers["Content-Type"] = "application/json";
      const init = { method: m, headers, ...(b === undefined ? {} : { body: JSON.stringify(b) }) };
      return (await fetch(p, init)).status;
    },
    [method, path, body],
  );
}

async function liveCount(page) {
  const text = await page.getByRole("heading", { name: /Live tokens/ }).textContent();
  return Number(/(\d+)\s*$/.exec(text ?? "")?.[1]);
}

/**
 * The first mint's answer is lost after the desk minted, and the screen's next list read is held
 * (the desk already answered it) until `release()` is called.
 */
async function loseMintAndHoldReread(page) {
  let lost = false;
  let held = false;
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  let readHeld;
  const heldSeen = new Promise((resolve) => (readHeld = resolve));
  await page.route("**/desk/v1/tokens", async (route) => {
    const method = route.request().method();
    if (method === "POST" && !lost) {
      lost = true;
      await route.fetch();
      return route.abort("connectionreset");
    }
    if (method === "GET" && lost && !held) {
      held = true;
      const answer = await route.fetch();
      readHeld();
      await gate;
      return route.fulfill({ response: answer });
    }
    return route.fallback();
  });
  return { release: () => release(), heldSeen };
}

test("H1 ENDURECIMIENTO (A4): «Retry» after a lost mint, then the older re-read drops the retried token", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  try {
    await signInThroughTheWeb(page, desk.origin, "/tokens");
    await page.getByRole("heading", { name: /Live tokens/ }).waitFor();
    const before = (await deskTokens(page)).length;
    await page.getByRole("radio", { name: /reader/ }).check();
    const reread = await loseMintAndHoldReread(page);
    await page.getByRole("button", { name: "Mint token" }).click();
    await reread.heldSeen;
    // The person retries from the mint's band; the desk mints and the screen shows the token once.
    await page.getByRole("button", { name: "Retry" }).click();
    await page.getByRole("button", { name: "I've saved it" }).waitFor();
    await page.getByRole("button", { name: "I've saved it" }).click();
    reread.release();
    await page.waitForTimeout(1000);
    // Control: the desk holds the lost token and the retried one.
    assert.equal((await deskTokens(page)).length, before + 2);
    const seen = await liveCount(page);
    await assert.rejects(async () => {
      assert.equal(seen, before + 2, "the screen counts every live token the desk holds");
    }, "fix-forward H1: an older list read lands after the retried mint and drops its row");
  } finally {
    await context.close();
  }
});

test("H2 ENDURECIMIENTO (A1): a token revoked while the re-read is on its way comes back as live", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  try {
    await signInThroughTheWeb(page, desk.origin, "/tokens");
    assert.equal(await webWrite(page, "POST", "/desk/v1/tokens", { scope: "reader" }), 201);
    await page.reload();
    await page.getByRole("heading", { name: /Live tokens/ }).waitFor();
    const shown = await liveCount(page);
    await page.getByRole("radio", { name: /reader/ }).check();
    const reread = await loseMintAndHoldReread(page);
    await page.getByRole("button", { name: "Mint token" }).click();
    await reread.heldSeen;
    // The person revokes a token on the list while the re-read is still on its way.
    await page.getByRole("button", { name: "Revoke" }).first().click();
    await page.getByRole("button", { name: "Revoke token" }).click();
    await page.getByRole("status").filter({ hasText: /revoked/i }).waitFor();
    reread.release();
    await page.waitForTimeout(1000);
    // Control: the desk lost one token (revoked) and gained one (the lost mint).
    const live = await deskTokens(page);
    assert.equal(live.length, shown);
    const seen = await liveCount(page);
    await assert.rejects(async () => {
      assert.equal(seen, live.length, "a revoked token does not come back on the list");
    }, "fix-forward H2: an older list read lands after a revoke and shows the revoked token again");
  } finally {
    await context.close();
  }
});
