/**
 * qa-adversario, RELE-87 round 1. «Tokens» on the built desk and web (`signin-desk.mjs`). The
 * promise: creating or revoking a token always reads the list again, so the screen ends as the desk
 * has it, and a new token stays on screen until the person says they saved it.
 *
 * G1 (A2, gate): revoking an issuer also ends every token it issued. Only a read after the change
 * can tell the screen, with no other read on its way. It is red before RELE-87.
 *
 * H5 (A8, gate since RELE-90): the session ends between a mint's answer and the read that follows
 * it. The new token, shown once, stays until the person says they saved it; then the page leaves.
 *
 * H6 (A5, gate since RELE-90): the read after a change spends the same request budget (30, then one a
 * second). With one request left, the desk revokes the token and refuses the read: the page waits and
 * reads again instead of saying «Too many requests» over a revoke that worked.
 *
 * H7 (RELE-90): a revoke answered 404 reads the list once, not twice.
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
const shownPrefixes = (page) => page.locator(".tokens__table tbody td:nth-child(3)").allTextContents();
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

/** Mints a reader's token from the form; the session ends when `ends` says so, around its answer. */
async function mintAsSessionEnds(page, context, ends) {
  await page.route("**/desk/v1/tokens", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const answer = await route.fetch();
    assert.equal(answer.status(), 201);
    await context.clearCookies();
    await ends();
    return route.fulfill({ response: answer });
  });
  await page.getByRole("radio", { name: /reader/ }).check();
  await page.getByRole("button", { name: "Mint token" }).click();
}

const inboxRefused = (page) =>
  page.waitForResponse((r) => r.url().includes("/desk/v1/inbox") && r.status() === 401);

/** The shell's own read of the desk, which it also makes when the tab comes back. */
const pollNow = (page) =>
  page.evaluate(() => void globalThis.document.dispatchEvent(new Event("visibilitychange")));

/** The new token is there until the person says so, and only then does the page leave. */
async function keepsUntilSaved(page) {
  const saved = page.getByRole("button", { name: "I've saved it" });
  await page.waitForTimeout(1000);
  assert.equal(await saved.count(), 1, "the new token stays until the person says they saved it");
  assert.equal(new URL(page.url()).pathname, "/tokens");
  await saved.click();
  await page.waitForURL((url) => url.pathname !== "/tokens");
}

test("H5 (A8, gate): the session ends right after a mint, and the new token stays", async () => {
  await onTokens(async (page, context) => {
    await mintAsSessionEnds(page, context, async () => {});
    await page.getByRole("alert").filter({ hasText: "Your session ended." }).waitFor();
    await keepsUntilSaved(page);
  });
});

test("H5 (A8, gate): the shell's own 401 does not take the new token either", async () => {
  await onTokens(async (page, context) => {
    await mintAsSessionEnds(page, context, async () => {
      const refused = inboxRefused(page);
      await pollNow(page);
      await refused;
      await page.waitForTimeout(200);
    });
    await keepsUntilSaved(page);
  });
});

test("H5 (A8, gate): leaving the section with the session ended goes to the sign-in", async () => {
  await onTokens(async (page, context) => {
    await mintAsSessionEnds(page, context, async () => {});
    await page.getByRole("alert").filter({ hasText: "Your session ended." }).waitFor();
    await page.getByRole("link", { name: /Ledger/ }).click();
    await page.waitForURL((url) => url.searchParams.has("expired"));
  });
});

test("H5 (A8, gate): signing out by hand with the session ended does not say it expired", async () => {
  await onTokens(async (page, context) => {
    await mintAsSessionEnds(page, context, async () => {});
    await page.getByRole("alert").filter({ hasText: "Your session ended." }).waitFor();
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.waitForURL((url) => url.pathname !== "/tokens");
    await page.waitForTimeout(500);
    assert.equal(new URL(page.url()).searchParams.has("expired"), false);
  });
});

test("H5 (A8, gate): signed in again in another tab, saving the token clears «Your session ended.»", async () => {
  await onTokens(async (page, context) => {
    await mintAsSessionEnds(page, context, async () => {});
    const ended = page.getByRole("alert").filter({ hasText: "Your session ended." });
    await ended.waitFor();
    const other = await context.newPage();
    await signInThroughTheWeb(other, desk.origin, "/inbox");
    await page.getByRole("button", { name: "I've saved it" }).click();
    await ended.waitFor({ state: "detached" });
    await page.waitForTimeout(500);
    assert.equal(new URL(page.url()).pathname, "/tokens");
  });
});

test("H5 (A8, gate): without a new token on screen, a 401 still leaves at once", async () => {
  await onTokens(async (page, context) => {
    await context.clearCookies();
    await pollNow(page);
    await page.waitForURL((url) => url.pathname !== "/tokens");
  });
});

test("H7 (gate): a revoke answered 404 reads the list once", async () => {
  await onTokens(async (page) => {
    const { listing } = await mintThroughApi(page, { scope: "reader" });
    await reloadList(page);
    await rowOf(page, listing.hash_prefix).getByRole("button", { name: "Revoke" }).click();
    const gone = await page.evaluate(async (prefix) => {
      const init = { method: "DELETE", headers: { "X-Relevo-Intent": "1" } };
      return (await fetch(`/desk/v1/tokens/${prefix}`, init)).status;
    }, listing.hash_prefix);
    assert.equal(gone, 204);
    const seen = { revoke: 0, reads: 0 };
    page.on("request", (r) => {
      if (r.method() === "GET" && r.url().endsWith("/desk/v1/tokens")) seen.reads += 1;
    });
    page.on("response", (r) => {
      if (isRevoke(r)) seen.revoke = r.status();
    });
    await page.getByRole("button", { name: "Revoke token" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await page.waitForTimeout(500);
    assert.deepEqual(seen, { revoke: 404, reads: 1 });
    assert.equal(await rowOf(page, listing.hash_prefix).count(), 0);
  });
});

test("H6 (A5, gate): a revoke that worked waits out the 429 of its own read", async () => {
  await onTokens(async (page) => {
    const { listing } = await mintThroughApi(page, { scope: "reader" });
    await reloadList(page);
    await rowOf(page, listing.hash_prefix).getByRole("button", { name: "Revoke" }).click();
    await spendBudget(page);
    await page.waitForTimeout(1200);
    const answers = { revoke: 0, reads: [] };
    page.on("response", (r) => {
      if (isRevoke(r)) answers.revoke = r.status();
      if (isRead(r)) answers.reads.push(r.status());
    });
    await page.getByRole("button", { name: "Revoke token" }).click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await page.waitForTimeout(500);
    // Control: the desk revoked it, refused only the read, and the row is gone.
    assert.deepEqual(answers, { revoke: 204, reads: [429] });
    assert.equal(await rowOf(page, listing.hash_prefix).count(), 0);
    assert.deepEqual(await page.getByRole("alert").allTextContents(), []);
    await page.waitForResponse((r) => isRead(r) && r.status() === 200);
    assert.deepEqual(await page.getByRole("alert").allTextContents(), []);
    assert.equal(await rowOf(page, listing.hash_prefix).count(), 0);
  });
});
