/**
 * Adversarial pass on «Tokens» (RELE-85), in a real browser, on the built desk and web (see
 * `signin-desk.mjs`). The CHANGELOG promises a list of the desk's live tokens, any of which the person
 * revokes after confirming it; the heading says «Live tokens · N».
 *
 * H1 ENDURECIMIENTO (A2): the token is revoked from a second tab (or with `desk-token --revoke`) after the
 * screen loaded. Revoking its row says «The desk refused it (404 not_found)», and the row and the count
 * stay: the screen keeps a token the desk no longer has, and only a manual reload clears it.
 * H2 ENDURECIMIENTO (A3): the mint's answer is lost on the way back (a connection reset after the desk
 * minted). The desk holds one more live token, and the screen says «Live tokens · 0».
 *
 * Both: the screen patches its list from the answers it got and never reads it again. ENDURECIMIENTO,
 * not a blocker: the desk's guarantees hold (the revoked token is dead, the lost one was never shown to
 * anybody) and a reload tells the truth; what breaks is the count on screen. The correct behaviour sits
 * inside `assert.rejects`, so each test is green while the finding is open and turns red once it is
 * fixed (then drop the `rejects`).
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

test("H1 ENDURECIMIENTO (A2): a token revoked in another tab leaves its row, and its revoke says «refused»", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  try {
    await signInThroughTheWeb(page, desk.origin, "/tokens");
    assert.equal(await webWrite(page, "POST", "/desk/v1/tokens", { scope: "reader" }), 201);
    await page.reload();
    await page.getByRole("heading", { name: /Live tokens/ }).waitFor();
    const [token] = await deskTokens(page);
    // Control: the screen and the desk agree on one live token.
    assert.equal(await liveCount(page), 1);
    // The second tab: same person, same session, revokes it as the web does.
    const other = await context.newPage();
    await other.goto(`${desk.origin}/tokens`);
    assert.equal(await webWrite(other, "DELETE", `/desk/v1/tokens/${token.hash_prefix}`), 204);
    await other.close();
    assert.deepEqual(await deskTokens(page), [], "precondition: the desk has no live token");
    // Back on the first tab: revoke the row it still shows.
    await page.getByRole("button", { name: "Revoke" }).first().click();
    await page.getByRole("button", { name: "Revoke token" }).click();
    await page.waitForTimeout(1000);
    const seen = {
      refused: await page.getByText("The desk refused it", { exact: false }).count(),
      count: await liveCount(page),
    };
    await assert.rejects(async () => {
      assert.deepEqual(seen, { refused: 0, count: 0 }, "a token the desk no longer has leaves the list");
    }, "fix-forward H1: the list keeps a token revoked elsewhere and its revoke reads «The desk refused it (404)»");
  } finally {
    await context.close();
  }
});

test("H2 ENDURECIMIENTO (A3): a mint whose answer is lost leaves a live token the screen does not count", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  try {
    await signInThroughTheWeb(page, desk.origin, "/tokens");
    const before = (await deskTokens(page)).length;
    await page.getByRole("radio", { name: /reader/ }).check();
    let lost = false;
    await page.route("**/desk/v1/tokens", async (route) => {
      if (route.request().method() !== "POST" || lost) return route.fallback();
      lost = true;
      await route.fetch();
      await route.abort("connectionreset");
    });
    await page.getByRole("button", { name: "Mint token" }).click();
    await page.waitForTimeout(1000);
    // Control: the desk minted it.
    assert.equal((await deskTokens(page)).length, before + 1);
    const seen = await liveCount(page);
    await assert.rejects(async () => {
      assert.equal(seen, before + 1, "the screen counts every live token the desk holds");
    }, "fix-forward H2: after a lost mint answer the screen says «Live tokens» one short of the desk");
  } finally {
    await context.close();
  }
});
