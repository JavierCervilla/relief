/**
 * qa-adversario, RELE-86 round 2. «Tokens» on the built desk and web (`signin-desk.mjs`). The
 * promise (CHANGELOG RELE-86 R2): only the latest read of the list lands; a create or revoke made
 * while an older read is on its way discards that read and asks again, so an old list never undoes
 * what the person just did. In RELE-86 the list's `patch` read again only when a read was still
 * pending, and otherwise applied the change to the list it held.
 *
 * H3 (A1, concurrency): a read that is the latest, and so lands, can be newer than the mint it
 * races. The mint is on its way (the desk minted, its answer is slow); the person revokes another
 * token and the desk refuses with a 500, so the screen re-reads the list; that read already holds
 * the new token and lands first, with no read pending. Then the mint's answer arrives and `patch`
 * appends the token again: «Live tokens» counts it twice while the desk holds it once.
 *
 * H4 (A3, partial read): the person mints before the first read of the list has landed. `patch`
 * starts from an empty list and discards the first read; if the read it asks for instead fails,
 * the screen counts only the new token while the desk holds every older one.
 *
 * RELE-87 fixed both: a patch always reads again, lists a minted token once, and leaves a list not
 * read yet unread, with the refusal and its «Retry» on screen. These tests now guard it (ratchet).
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

async function deskTokens(page) {
  return page.evaluate(async () => (await (await fetch("/desk/v1/tokens")).json()).tokens);
}

async function mintThroughApi(page) {
  return page.evaluate(async () => {
    const headers = { "X-Relevo-Intent": "1", "Content-Type": "application/json" };
    const body = JSON.stringify({ scope: "reader" });
    return (await fetch("/desk/v1/tokens", { method: "POST", headers, body })).status;
  });
}

async function liveCount(page) {
  const text = await page.getByRole("heading", { name: /Live tokens/ }).textContent();
  return Number(/(\d+)\s*$/.exec(text ?? "")?.[1]);
}

function gate() {
  let open;
  const shut = new Promise((resolve) => (open = resolve));
  return { open: () => open(), shut };
}

/** The desk mints at once; its answer waits for `release`. */
async function holdMintAnswer(page) {
  const release = gate();
  const minted = gate();
  await page.route("**/desk/v1/tokens", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const answer = await route.fetch();
    minted.open();
    await release.shut;
    return route.fulfill({ response: answer });
  });
  return { release: release.open, minted: minted.shut };
}

/** Every revoke is refused with a 500, without reaching the desk. */
async function refuseRevokes(page) {
  await page.route("**/desk/v1/tokens/*", (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    const body = JSON.stringify({ error: { code: "internal", message: "boom" } });
    return route.fulfill({ status: 500, contentType: "application/json", body });
  });
}

test("H3 (A1, fixed in RELE-87): a read newer than a slow mint lands, and the mint is listed once", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  try {
    await signInThroughTheWeb(page, desk.origin, "/tokens");
    assert.equal(await mintThroughApi(page), 201);
    await page.reload();
    await page.getByRole("heading", { name: /Live tokens/ }).waitFor();
    await page.getByRole("radio", { name: /reader/ }).check();
    const mint = await holdMintAnswer(page);
    await refuseRevokes(page);
    await page.getByRole("button", { name: "Mint token" }).click();
    await mint.minted;
    // The person revokes a token while the mint's answer is on its way; the desk refuses it.
    const reread = page.waitForResponse((r) => r.request().method() === "GET"
      && r.url().endsWith("/desk/v1/tokens"));
    await page.getByRole("button", { name: "Revoke" }).first().click();
    await page.getByRole("button", { name: "Revoke token" }).click();
    await reread;
    await page.waitForTimeout(500);
    mint.release();
    await page.getByRole("button", { name: "I've saved it" }).waitFor();
    await page.waitForTimeout(500);
    const live = await deskTokens(page);
    const seen = await liveCount(page);
    assert.equal(seen, live.length, "the screen counts each live token once");
  } finally {
    await context.close();
  }
});

test("H4 (A3, fixed in RELE-87): a mint before the first read, then a failed re-read, counts none", async () => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  try {
    await signInThroughTheWeb(page, desk.origin, "/tokens");
    await mintThroughApi(page);
    await mintThroughApi(page);
    const first = gate();
    let reads = 0;
    await page.route("**/desk/v1/tokens", async (route) => {
      if (route.request().method() !== "GET") return route.fallback();
      reads += 1;
      if (reads === 1) {
        const answer = await route.fetch();
        await first.shut;
        return route.fulfill({ response: answer });
      }
      const body = JSON.stringify({ error: { code: "internal", message: "boom" } });
      return route.fulfill({ status: 500, contentType: "application/json", body });
    });
    await page.reload();
    await page.getByRole("radio", { name: /reader/ }).check();
    await page.getByRole("button", { name: "Mint token" }).click();
    await page.getByRole("button", { name: "I've saved it" }).waitFor();
    await page.waitForTimeout(500);
    first.open();
    await page.waitForTimeout(500);
    await page.unroute("**/desk/v1/tokens");
    const live = await deskTokens(page);
    // Control: the desk holds the two seeded tokens and the new one (plus the sign-in's own, if any).
    assert.ok(live.length >= 3);
    const heading = page.getByRole("heading", { name: /Live tokens/ });
    assert.equal(await heading.count(), 0, "a list never read is not counted as the desk's");
    // The refusal offers «Retry», and it brings every token.
    await page.getByRole("button", { name: "Retry" }).click();
    await heading.waitFor();
    assert.equal(await liveCount(page), live.length);
  } finally {
    await context.close();
  }
});
