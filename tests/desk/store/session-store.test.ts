/** Person sessions in the store (RELE-38 round 1): dead rows do not pile up. */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SESSION_TTL_MS, SqliteSessionStore } from "../../../src/desk/store/session-store.js";
import { hashToken } from "../../../src/desk/store/token-store.js";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "desk-sessions-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("session rows", () => {
  it("opening a session deletes the expired and the revoked ones, and keeps the live ones", () => {
    const path = join(dir, "desk.db");
    let now = Date.parse("2026-12-05T10:00:00.000Z");
    const store = new SqliteSessionStore({ path, clock: () => new Date(now) });
    const expired = store.open("user_01A", "alice", null)?.token ?? "";
    now += 1_000;
    const revoked = store.open("user_01B", "bob", null)?.token ?? "";
    store.revoke(hashToken(revoked));
    now += SESSION_TTL_MS - 500;
    const live = store.open("user_01C", "carol", null)?.token ?? "";
    const raw = new DatabaseSync(path);
    const hashes = (raw.prepare("SELECT token_hash FROM sessions ORDER BY handle").all() as Array<{ token_hash: string }>).map((r) => r.token_hash);
    raw.close();
    expect(hashes).toEqual([hashToken(live)]);
    expect(store.find(expired)).toBeNull();
    expect(store.find(live)).toMatchObject({ handle: "carol" });
    store.close();
  });

  it("revokeHandle cuts the live sessions of a handle only, and counts them", () => {
    const at = Date.parse("2026-12-05T10:00:00.000Z");
    let now = at;
    const store = new SqliteSessionStore({ path: join(dir, "desk.db"), clock: () => new Date(now) });
    const live = store.open("user_01A", "alice", null)?.token ?? "";
    const bob = store.open("user_01B", "bob", null)?.token ?? "";
    // An expired row still in the file: opened 13 h earlier, after the live ones, so no open() deleted it.
    now = at - 13 * 60 * 60 * 1000;
    const old = store.open("user_01A", "alice", null)?.token ?? "";
    now = at;
    expect(store.revokeHandle("Alice")).toBe(1);
    expect(store.find(live)).toBeNull();
    expect(store.find(old)).toBeNull();
    expect(store.find(bob)).toMatchObject({ handle: "bob" });
    expect(store.revokeHandle("alice")).toBe(0);
    store.close();
  });
});
