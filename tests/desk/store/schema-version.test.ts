/** The store file's schema version (RELE-9, verificador): an older or newer file is refused. */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { DESK_SCHEMA_VERSION, SET_SCHEMA_VERSION } from "../../../src/desk/store/sqlite-schema.js";
import { SqliteTokenStore } from "../../../src/desk/store/token-store.js";
import { unitFixture } from "./helpers.js";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "desk-schema-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const open = (path: string) => new SqliteDeskStore({ path, clock: () => new Date() });
const versionOf = (path: string) => {
  const raw = new DatabaseSync(path);
  const { user_version } = raw.prepare("PRAGMA user_version").get() as { user_version: number };
  raw.close();
  return user_version;
};

describe("store schema version", () => {
  it("a new file gets the current version, and opens again", () => {
    const path = join(dir, "desk.db");
    open(path).close();
    expect(versionOf(path)).toBe(DESK_SCHEMA_VERSION);
    open(path).close();
    new SqliteTokenStore({ path, clock: () => new Date() }).close();
  });

  it("a store written before versions existed is refused, not half-used", () => {
    const path = join(dir, "old.db");
    const raw = new DatabaseSync(path);
    raw.exec(`CREATE TABLE units (seq INTEGER PRIMARY KEY, id TEXT, repo TEXT, level TEXT, kind TEXT, state TEXT, body TEXT);
      CREATE TABLE leases (id TEXT PRIMARY KEY, unit_id TEXT, handle TEXT, idem_key TEXT, issued_at INTEGER,
        expires_at INTEGER, max_until INTEGER, credit_weight INTEGER, status TEXT, end_reason TEXT, ended_at INTEGER);`);
    raw.close();
    expect(() => open(path)).toThrow(/older than schema version 1/);
    expect(versionOf(path)).toBe(0);
  });

  it("a version-1 file (before submissions) is brought up to the current version, with its data", () => {
    const path = join(dir, "v1.db");
    // A version-1 store WITH data: version 2 only added `submissions` and its index.
    const before = open(path);
    before.seed(unitFixture(1));
    const lease = before.next({ handle: "alice", idempotencyKey: "v1-key-1", request: {}, agent: { model: "m", harness: "h" } });
    before.close();
    const raw = new DatabaseSync(path);
    raw.exec("DROP INDEX submissions_by_pr; DROP TABLE submissions; PRAGMA user_version = 1");
    raw.close();
    const store = open(path);
    expect(store.unit("U-relief-0001")?.state).toBe("leased");
    expect(store.status("alice").leases.map((l) => l.id)).toEqual([lease.lease?.id]);
    const request = { lease_id: lease.lease?.id ?? "", pr_url: "https://github.com/a/b/pull/1", head_sha: "1".repeat(40) };
    expect("error" in store.submit({ handle: "alice", idempotencyKey: "v1-submit-1", request })).toBe(false);
    store.close();
    expect(versionOf(path)).toBe(DESK_SCHEMA_VERSION);
    const check = new DatabaseSync(path);
    expect(check.prepare("SELECT COUNT(*) AS n FROM submissions").get()).toEqual({ n: 1 });
    check.close();
  });

  it("a version-2 file (before judged_at) is brought up to the current version, with its data", () => {
    const path = join(dir, "v2.db");
    const at = new Date("2026-12-01T10:00:00.000Z");
    const before = new SqliteDeskStore({ path, clock: () => at });
    before.seed(unitFixture(1));
    const lease = before.next({ handle: "alice", idempotencyKey: "v2-key-1", request: {}, agent: { model: "m", harness: "h" } });
    const request = { lease_id: lease.lease?.id ?? "", pr_url: "https://github.com/a/b/pull/1", head_sha: "1".repeat(40) };
    const sent = before.submit({ handle: "alice", idempotencyKey: "v2-submit-1", request });
    if ("error" in sent) throw new Error(sent.error);
    const steps = (["J1", "J2", "J3", "J4", "J5", "J6"] as const).map((step) => ({ step, status: step < "J4" ? ("pass" as const) : ("pending" as const) }));
    before.recordJudgement(sent.submission.id, { verdict: null, reason: null, steps });
    before.close();
    // Version 2 had no judged_at, and its view did not count a lease ended by `rejected`.
    const raw = new DatabaseSync(path);
    raw.exec(`ALTER TABLE submissions DROP COLUMN judged_at; DROP VIEW unit_cooldowns;
      CREATE VIEW unit_cooldowns AS SELECT handle, unit_id, at FROM lapses UNION ALL
      SELECT handle, unit_id, ended_at AS at FROM leases WHERE status = 'released' AND end_reason IN ('out_of_time', 'other');
      PRAGMA user_version = 2`);
    raw.close();
    const store = new SqliteDeskStore({ path, clock: () => at });
    expect(store.pendingVerdicts()).toEqual([expect.objectContaining({ id: sent.submission.id, judgedAt: at.getTime() })]);
    expect(store.unit("U-relief-0001")?.state).toBe("submitted");
    store.close();
    expect(versionOf(path)).toBe(DESK_SCHEMA_VERSION);
    const check = new DatabaseSync(path);
    const view = check.prepare("SELECT sql FROM sqlite_master WHERE name = 'unit_cooldowns'").get() as { sql: string };
    check.close();
    expect(view.sql).toContain("'rejected'");
  });

  it("a store from a newer desk is refused", () => {
    const path = join(dir, "new.db");
    open(path).close();
    const raw = new DatabaseSync(path);
    raw.exec(`PRAGMA user_version = ${DESK_SCHEMA_VERSION + 1}`);
    raw.close();
    expect(() => open(path)).toThrow(/newer than this desk/);
  });
});

describe("the schema version statement", () => {
  it("is a literal that sets exactly DESK_SCHEMA_VERSION", () => {
    expect(SET_SCHEMA_VERSION).toBe(`PRAGMA user_version = ${DESK_SCHEMA_VERSION}`);
  });
});
