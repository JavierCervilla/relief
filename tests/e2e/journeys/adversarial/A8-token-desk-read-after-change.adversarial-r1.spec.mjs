/**
 * qa-adversario, RELE-87 round 1. «Tokens» on the built desk and web (`signin-desk.mjs`). The
 * promise: creating or revoking a token always reads the list again, so the screen ends as the desk
 * has it, and a new token stays on screen until the person says they saved it.
 *
 * G1 (A2, gate): revoking an issuer also ends every token it issued. Only a read after the change
 * can tell the screen, with no other read on its way. It is red before RELE-87.
 *
 * H5 (A8, hardening): the session ends between a mint's answer and the read that follows it. That
 * read's 401 leaves for the sign-in page and takes the new token, shown once, off the screen.
 *
 * H6 (A5, hardening): the read after a change spends the same request budget (30, then one a
 * second). With one request left, the desk revokes the token and refuses the read: the person sees
 * «Too many requests» over a revoke that worked.
 *
 * H5 and H6 are left as expected failures (`assert.rejects(..., "fix-forward: ...")`).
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

/** Each scene signs in on its own page, at «Tokens». */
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

async function mintThroughApi(page, body) {
  return page.evaluate(async (wanted) => {
    const headers = { "X-Relevo-Intent": "1", "Content-Type": "application/json" };
    const init = { method: "POST", headers, body: JSON.stringify(wanted) };
    return (await fetch("/desk/v1/tokens", init)).json();
  }, body);
}

async function deskPrefixes(page) {
  return page.evaluate(async () => {
    const { tokens } = await (await fetch("/desk/v1/tokens")).json();
    return tokens.map((t) => t.hash_prefix);
  });
}

/**
 * Spends the session's budget, as a long clean-up does, down to nothing: the read that goes through
 * right after a refusal took the only request there was. A second later one more has come back.
 */
async function spendBudget(page) {
  await page.evaluate(async () => {
    const read = async () => (await fetch("/desk/v1/tokens")).status;
    while ((await read()) !== 429);
    while ((await read()) === 429) await new Promise((done) => setTimeout(done, 50));
  });
}

const rowOf = (page, prefix) => page.locator(".tokens__table tbody tr", { hasText: prefix });
const shownPrefixes = (page) => page.locator(".tokens__table tbody td:first-child").allTextContents();
const isRead = (r) => r.request().method() === "GET" && r.url().endsWith("/desk/v1/tokens");
const isRevoke = (r) => r.request().method() === "DELETE";

async function reloadList(page) {
  await page.reload();
  await page.locator(".tokens__table").waitFor();
}

test("G1 (A2, gate): revoking an issuer also takes the tokens it issued off the screen", async () => {
  await onTokens(async (page) => {
    const other = await mintThroughApi(page, { scope: "reader" });
    const issuer = await mintThroughApi(page, { scope: "issuer", handle: "ada-issuer" });
    const issued = await fetch(`${desk.origin}/desk/v1/tokens/issue`, {
      method: "POST",
      headers: { Authorization: `Bearer ${issuer.token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ scope: "agent", name: "worker" }),
    });
    assert.equal(issued.status, 201);
    await reloadList(page);
    assert.equal((await shownPrefixes(page)).length, 3);
    await rowOf(page, issuer.listing.hash_prefix).getByRole("button", { name: "Revoke" }).click();
    await page.getByRole("button", { name: "Revoke token" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await page.waitForTimeout(500);
    assert.deepEqual(await deskPrefixes(page), [other.listing.hash_prefix]);
    assert.deepEqual(await shownPrefixes(page), [other.listing.hash_prefix]);
  });
});

test("H5 (A8, hardening): the session ends right after a mint, and the new token leaves the screen", async () => {
  await onTokens(async (page, context) => {
    let minted = 0;
    await page.route("**/desk/v1/tokens", async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      const answer = await route.fetch();
      minted = answer.status();
      await context.clearCookies();
      return route.fulfill({ response: answer });
    });
    await page.getByRole("radio", { name: /reader/ }).check();
    await page.getByRole("button", { name: "Mint token" }).click();
    await page.waitForTimeout(1500);
    assert.equal(minted, 201);
    const kept = await page.getByRole("button", { name: "I've saved it" }).count();
    await assert.rejects(async () => {
      assert.equal(kept, 1, "the new token stays until the person says they saved it");
    }, "fix-forward: the read after a mint can end the session over a token nobody has saved");
  });
});

test("H6 (A5, hardening): a revoke that worked says «Too many requests» for its own read", async () => {
  await onTokens(async (page) => {
    const { listing } = await mintThroughApi(page, { scope: "reader" });
    await reloadList(page);
    await rowOf(page, listing.hash_prefix).getByRole("button", { name: "Revoke" }).click();
    await spendBudget(page);
    await page.waitForTimeout(1200);
    const answers = { revoke: 0, read: 0 };
    page.on("response", (r) => {
      if (isRevoke(r)) answers.revoke = r.status();
      if (isRead(r)) answers.read = r.status();
    });
    await page.getByRole("button", { name: "Revoke token" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await page.waitForTimeout(500);
    // Control: the desk revoked it, refused only the read, and the row is gone.
    assert.deepEqual(answers, { revoke: 204, read: 429 });
    assert.equal(await rowOf(page, listing.hash_prefix).count(), 0);
    const alerts = await page.getByRole("alert").allTextContents();
    await assert.rejects(async () => {
      assert.deepEqual(alerts, [], "no error over a revoke that worked");
    }, "fix-forward: the read after a change shows its own 429 over a change that worked");
  });
});
