/**
 * Red test of a Relevo desk unit, from the adversarial round 5 on RELE-38 (A9): a second
 * `desk-token --revoke-sessions` dated earlier than the first (the host's clock stepped back) moves
 * the bar back, and an access token the first one refused opens a session again.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SqliteSessionStore } from "../../../src/desk/store/session-store.js";

const ALICE = "user_01ALICE";
const NOW = Date.UTC(2026, 0, 1);

let dir = "";
let now = NOW;
let store: SqliteSessionStore;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "relevo-revocation-"));
  now = NOW;
  store = new SqliteSessionStore({ path: join(dir, "desk.db"), clock: () => new Date(now) });
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Whether an access token issued at `issuedAt` opens a session. */
const opens = (issuedAt: number): boolean => store.open(ALICE, "alice", issuedAt) !== null;

describe("A9 · a second revocation of the same handle", () => {
  it("dated earlier than the first, never lifts what the first one barred", () => {
    const held = now - 10_000;
    store.revokeHandle("alice");
    const afterFirst = opens(held);
    now -= 2 * 60_000;
    store.revokeHandle("alice");
    expect({ afterFirst, afterSecond: opens(held) }).toEqual({ afterFirst: false, afterSecond: false });
  });

  it("dated later, bars the tokens issued between the two", () => {
    store.revokeHandle("alice");
    now += 10 * 60_000;
    const between = now - 60_000;
    const afterFirst = opens(between);
    store.revokeHandle("alice");
    expect({ afterFirst, afterSecond: opens(between) }).toEqual({ afterFirst: true, afterSecond: false });
  });
});
