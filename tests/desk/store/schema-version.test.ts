/** The store file's schema version (RELE-9, verificador): an older or newer file is refused. */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { UnitDraft } from "../../../src/desk/store/desk-store.js";
import { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { DESK_SCHEMA_VERSION, SET_SCHEMA_VERSION } from "../../../src/desk/store/sqlite-schema.js";
import { SqliteSessionStore } from "../../../src/desk/store/session-store.js";
import { SqliteTokenStore } from "../../../src/desk/store/token-store.js";
import { disputeOn } from "./dispute-fixtures.js";
import { expectDecisionsAppendOnly, unitFixture } from "./helpers.js";

let dir = "";
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "desk-schema-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const open = (path: string) => new SqliteDeskStore({ path, clock: () => new Date() });
/** What version 4 (RELE-13) added on top of version 3, removed from a file to make it older. */
const V4_ONLY = "DROP TABLE repros; DROP TABLE repro_deliveries; ALTER TABLE submissions DROP COLUMN j6_since;";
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
    // Version 2 had no judged_at, and its view did not count a lease ended by `rejected`. Nor had it
    // what version 4 added (RELE-13).
    const raw = new DatabaseSync(path);
    raw.exec(`${V4_ONLY} ALTER TABLE submissions DROP COLUMN judged_at; DROP VIEW unit_cooldowns;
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

  it("a version-3 file (before J6) is brought up to version 4: tokens still authenticate, J6's clock starts at the upgrade", () => {
    const path = join(dir, "v3.db");
    const at = new Date("2026-12-01T10:00:00.000Z");
    const before = new SqliteDeskStore({ path, clock: () => at });
    before.seed(unitFixture(1));
    const lease = before.next({ handle: "alice", idempotencyKey: "v3-key-1", request: {}, agent: { model: "m", harness: "h" } });
    const request = { lease_id: lease.lease?.id ?? "", pr_url: "https://github.com/a/b/pull/1", head_sha: "1".repeat(40) };
    const sent = before.submit({ handle: "alice", idempotencyKey: "v3-submit-1", request });
    if ("error" in sent) throw new Error(sent.error);
    const steps = (["J1", "J2", "J3", "J4", "J5", "J6"] as const).map((step) => ({ step, status: step < "J6" ? ("pass" as const) : ("pending" as const) }));
    before.recordJudgement(sent.submission.id, { verdict: null, reason: null, steps: steps.map((s) => (s.step < "J4" ? s : { ...s, status: "pending" as const })) });
    before.recordVerdict(sent.submission.id, { verdict: null, reason: null, steps });
    before.close();
    const tokens = new SqliteTokenStore({ path, clock: () => at });
    const agent = tokens.mint("agent", "alice");
    const reader = tokens.mint("reader");
    tokens.close();
    // Version 3: no J6 tables or column, and tokens with the three-scope CHECK.
    const raw = new DatabaseSync(path);
    raw.exec(`${V4_ONLY}
      CREATE TABLE tokens_v3 (hash TEXT PRIMARY KEY CHECK (length(hash) = 64),
        scope TEXT NOT NULL CHECK (scope IN ('agent', 'reader', 'human')),
        handle TEXT CHECK ((scope = 'agent') = (handle IS NOT NULL)), created_at INTEGER NOT NULL) STRICT;
      INSERT INTO tokens_v3 SELECT * FROM tokens; DROP TABLE tokens; ALTER TABLE tokens_v3 RENAME TO tokens;
      PRAGMA user_version = 3`);
    raw.close();
    const upgradedAt = new Date("2026-12-01T12:00:00.000Z");
    const store = new SqliteDeskStore({ path, clock: () => upgradedAt });
    expect(store.pendingAdversarial()).toEqual([expect.objectContaining({ id: sent.submission.id, j6Since: upgradedAt.getTime(), delivery: null })]);
    store.close();
    expect(versionOf(path)).toBe(DESK_SCHEMA_VERSION);
    const after = new SqliteTokenStore({ path, clock: () => upgradedAt });
    expect(after.authenticate(agent)).toEqual({ scope: "agent", handle: "alice" });
    expect(after.authenticate(reader)).toEqual({ scope: "reader", handle: null });
    expect(after.authenticate(after.mint("adversary", "eve"))).toEqual({ scope: "adversary", handle: "eve" });
    after.close();
  });

  it("an upgrade leaves j6_since empty on a submission that does not wait for J6", () => {
    const path = join(dir, "v3b.db");
    const before = open(path);
    before.seed(unitFixture(1));
    const lease = before.next({ handle: "alice", idempotencyKey: "v3b-key-1", request: {}, agent: { model: "m", harness: "h" } });
    const request = { lease_id: lease.lease?.id ?? "", pr_url: "https://github.com/a/b/pull/1", head_sha: "1".repeat(40) };
    const sent = before.submit({ handle: "alice", idempotencyKey: "v3b-submit-1", request });
    if ("error" in sent) throw new Error(sent.error);
    const steps = (["J1", "J2", "J3", "J4", "J5", "J6"] as const).map((step) => ({ step, status: step < "J4" ? ("pass" as const) : ("pending" as const) }));
    before.recordJudgement(sent.submission.id, { verdict: null, reason: null, steps });
    before.close();
    const raw = new DatabaseSync(path);
    raw.exec(`${V4_ONLY} PRAGMA user_version = 3`);
    raw.close();
    open(path).close();
    const check = new DatabaseSync(path);
    expect(check.prepare("SELECT j6_since FROM submissions").get()).toEqual({ j6_since: null });
    check.close();
  });

  it("a version-4 file (before sessions) is brought up to version 5: its data stays, sessions open", () => {
    const path = join(dir, "v4.db");
    const at = new Date("2026-12-05T10:00:00.000Z");
    const before = open(path);
    before.seed(unitFixture(1));
    before.close();
    const tokens = new SqliteTokenStore({ path, clock: () => at });
    const agent = tokens.mint("agent", "alice");
    tokens.close();
    const raw = new DatabaseSync(path);
    raw.exec("DROP TABLE sessions; DROP TABLE session_revocations; PRAGMA user_version = 4");
    raw.close();
    const sessions = new SqliteSessionStore({ path, clock: () => at });
    expect(versionOf(path)).toBe(DESK_SCHEMA_VERSION);
    const token = sessions.open("user_01A", "alice", null)?.token ?? "";
    expect(sessions.find(token)).toMatchObject({ handle: "alice" });
    sessions.revokeHandle("alice");
    expect(sessions.open("user_01A", "alice", null)).toBeNull();
    sessions.close();
    const after = new SqliteTokenStore({ path, clock: () => at });
    expect(after.authenticate(agent)).toEqual({ scope: "agent", handle: "alice" });
    after.close();
    const store = open(path);
    expect(store.unit("U-relief-0001")?.id).toBe("U-relief-0001");
    store.close();
  });

  it("a version-5 file (before decisions) is brought up to version 6: its approvals keep their old refs, publishing writes decisions", () => {
    const path = join(dir, "v5.db");
    const at = new Date("2026-12-06T10:00:00.000Z");
    const before = new SqliteDeskStore({ path, clock: () => at });
    const seeded = before.seed(unitFixture(1));
    before.close();
    const raw = new DatabaseSync(path);
    // Dropping the table drops its triggers too: what version 6 added, gone.
    raw.exec("DROP TABLE decisions; PRAGMA user_version = 5");
    raw.close();
    const store = new SqliteDeskStore({ path, clock: () => at });
    expect(versionOf(path)).toBe(DESK_SCHEMA_VERSION);
    expect(store.unit(seeded.id)?.approval).toEqual(seeded.approval);
    expect(store.decisions({})).toEqual({ decisions: [], next_cursor: null });
    const draft: Record<string, unknown> = { ...unitFixture(2), deps: [] };
    for (const key of ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"]) delete draft[key];
    const proposed = store.propose(draft as UnitDraft, 5);
    if ("error" in proposed) throw new Error(proposed.error);
    const published = store.publish(proposed.unit.id, { by: "maintainer", sub: "user_01A", approved_hash: proposed.approvedHash });
    expect(published).toEqual({ published: true, state: "open" });
    expect(store.decisions({}).decisions.map((d) => d.unit_id)).toEqual([proposed.unit.id]);
    store.close();
    expectDecisionsAppendOnly(path);
  });

  it("a new file has the unit times as NOT NULL columns with no default, and their index", () => {
    const path = join(dir, "v7.db");
    open(path).close();
    const raw = new DatabaseSync(path);
    const columns = raw.prepare("SELECT name, \"notnull\" AS nn, dflt_value AS d FROM pragma_table_info('units')").all();
    const index = raw.prepare("SELECT 1 AS x FROM sqlite_master WHERE name = 'units_by_state_since'").get();
    raw.close();
    expect(columns).toEqual(expect.arrayContaining([{ name: "proposed_at", nn: 1, d: null }, { name: "state_since", nn: 1, d: null }]));
    expect(index).toEqual({ x: 1 });
  });

  it("a version-6 file (before the unit times) is brought up to version 7: its units get the upgrade's instant in both", () => {
    const path = join(dir, "v6.db");
    const before = new SqliteDeskStore({ path, clock: () => new Date("2026-12-01T10:00:00.000Z") });
    before.seed(unitFixture(1));
    before.seed(unitFixture(2));
    before.close();
    const raw = new DatabaseSync(path);
    raw.exec(`DROP INDEX units_by_state_since; ALTER TABLE units DROP COLUMN proposed_at;
      ALTER TABLE units DROP COLUMN state_since; PRAGMA user_version = 6`);
    raw.close();
    const upgradedAt = new Date("2026-12-06T12:00:00.000Z");
    const store = new SqliteDeskStore({ path, clock: () => upgradedAt });
    expect(versionOf(path)).toBe(DESK_SCHEMA_VERSION);
    const at = upgradedAt.toISOString();
    expect(store.units({}).units.map((u) => [u.id, u.proposed_at, u.state_since])).toEqual([
      ["U-relief-0002", at, at],
      ["U-relief-0001", at, at],
    ]);
    const later = new Date("2026-12-06T12:05:00.000Z");
    store.close();
    const moved = new SqliteDeskStore({ path, clock: () => later });
    expect(moved.withdraw("U-relief-0001")).toBe(true);
    expect(moved.units({ state: "withdrawn" }).units[0]).toMatchObject({ proposed_at: at, state_since: later.toISOString() });
    moved.close();
    const check = new DatabaseSync(path);
    expect(check.prepare("SELECT 1 AS x FROM sqlite_master WHERE name = 'units_by_state_since'").get()).toEqual({ x: 1 });
    check.close();
  });

  it("a version-7 file (before the runs of a dispute) is brought up to version 8: its disputes have no runs and can be decided", () => {
    const path = join(dir, "v7r.db");
    const clock = () => new Date("2026-12-01T10:00:00.000Z");
    const before = new SqliteDeskStore({ path, clock });
    const d = disputeOn(before, 1);
    before.close();
    const raw = new DatabaseSync(path);
    raw.exec(`DROP INDEX decisions_by_repro; ALTER TABLE repros DROP COLUMN runs;
      ALTER TABLE repro_deliveries DROP COLUMN ratchet; PRAGMA user_version = 7`);
    raw.close();
    const store = new SqliteDeskStore({ path, clock });
    expect(versionOf(path)).toBe(DESK_SCHEMA_VERSION);
    expect(store.disputes({}).disputes.map((x) => [x.repro_id, x.runs])).toEqual([[d.repros[0], []]]);
    expect(store.decideRepro(d.repros[0] ?? "", { kind: "sustain", by: "alice", sub: "user_01PERSON" })).toMatchObject({ decided: true });
    // Its delivery recorded no ratchet: J6 reads the unit's ratchet as it is, the sustained repro too.
    expect(store.pendingAdversarial()[0]?.kept.map((k) => k.id)).toEqual([d.repros[0]]);
    store.close();
    const check = new DatabaseSync(path);
    expect(check.prepare("SELECT 1 AS x FROM sqlite_master WHERE name = 'decisions_by_repro'").get()).toEqual({ x: 1 });
    check.close();
    expectDecisionsAppendOnly(path);
  });

  it("a version-8 file (before the proposer scope) is brought up to version 9: its tokens stay, proposers mint", () => {
    const path = join(dir, "v8.db");
    const at = new Date("2026-12-14T10:00:00.000Z");
    const tokens = new SqliteTokenStore({ path, clock: () => at });
    const agent = tokens.mint("agent", "alice");
    const adversary = tokens.mint("adversary", "eve");
    tokens.close();
    // Version 8: tokens with the four-scope CHECK.
    const raw = new DatabaseSync(path);
    raw.exec(`CREATE TABLE tokens_v8 (hash TEXT PRIMARY KEY CHECK (length(hash) = 64),
        scope TEXT NOT NULL CHECK (scope IN ('agent', 'reader', 'human', 'adversary')),
        handle TEXT CHECK ((scope IN ('agent', 'adversary')) = (handle IS NOT NULL)),
        created_at INTEGER NOT NULL) STRICT;
      INSERT INTO tokens_v8 SELECT * FROM tokens; DROP TABLE tokens; ALTER TABLE tokens_v8 RENAME TO tokens;
      PRAGMA user_version = 8`);
    raw.close();
    const after = new SqliteTokenStore({ path, clock: () => at });
    expect(versionOf(path)).toBe(DESK_SCHEMA_VERSION);
    expect(after.authenticate(agent)).toEqual({ scope: "agent", handle: "alice" });
    expect(after.authenticate(adversary)).toEqual({ scope: "adversary", handle: "eve" });
    expect(after.authenticate(after.mint("proposer", "arch-bot"))).toEqual({ scope: "proposer", handle: "arch-bot" });
    after.close();
  });

  it("a version-9 file (before the desk's merges) is brought up to version 10: its data stays, merges are recorded", () => {
    const path = join(dir, "v9.db");
    const before = open(path);
    before.seed(unitFixture(1));
    before.close();
    const raw = new DatabaseSync(path);
    raw.exec("DROP TABLE merges; PRAGMA user_version = 9");
    raw.close();
    const after = open(path);
    expect(versionOf(path)).toBe(DESK_SCHEMA_VERSION);
    expect(after.unit("U-relief-0001")?.id).toBe("U-relief-0001");
    expect(after.pendingMerges()).toEqual([]);
    after.close();
  });

  it("a version-10 file (before feature requests) is brought up to version 11: its data stays, requests are taken", () => {
    const path = join(dir, "v10.db");
    const before = open(path);
    before.seed(unitFixture(1));
    const tokens = new SqliteTokenStore({ path, clock: () => new Date() });
    const agent = tokens.mint("agent", "alice");
    tokens.close();
    before.close();
    const raw = new DatabaseSync(path);
    raw.exec("DROP TABLE feature_requests; PRAGMA user_version = 10");
    const tablesBefore = raw.prepare("SELECT name, sql FROM sqlite_master WHERE tbl_name NOT IN ('tokens', 'token_people') ORDER BY name").all();
    raw.close();
    const after = open(path);
    expect(versionOf(path)).toBe(DESK_SCHEMA_VERSION);
    expect(after.unit("U-relief-0001")?.id).toBe("U-relief-0001");
    const body = { title: "t", problem: "p", unit_id: "U-relief-0001" };
    const asked = after.requestFeature({ repo: "javiercervilla/relief", handle: "alice", scope: "agent", body }, 5);
    expect(asked).toMatchObject({ request: { id: "FR-relief-0001", unit_id: "U-relief-0001" } });
    after.close();
    const check = new DatabaseSync(path);
    // Version 12 rebuilds `tokens` and adds `token_people` (RELE-51): the next test checks those.
    const later = "('feature_requests', 'tokens', 'token_people')";
    const tablesAfter = check.prepare(`SELECT name, sql FROM sqlite_master WHERE tbl_name NOT IN ${later} ORDER BY name`).all();
    check.close();
    // Everything that was there is as it was: the upgrade only adds.
    expect(tablesAfter).toEqual(tablesBefore);
    const tokensAfter = new SqliteTokenStore({ path, clock: () => new Date() });
    expect(tokensAfter.authenticate(agent)).toEqual({ scope: "agent", handle: "alice" });
    tokensAfter.close();
  });

  it("a version-11 file (before maintainers) is brought up to version 12: its tokens stay, maintainers mint", () => {
    const path = join(dir, "v11.db");
    const tokens = new SqliteTokenStore({ path, clock: () => new Date() });
    const agent = tokens.mint("agent", "alice");
    tokens.close();
    const raw = new DatabaseSync(path);
    raw.exec(`DROP TABLE token_people;
      CREATE TABLE tokens_v11 (hash TEXT PRIMARY KEY CHECK (length(hash) = 64),
        scope TEXT NOT NULL CHECK (scope IN ('agent', 'reader', 'human', 'adversary', 'proposer')),
        handle TEXT CHECK ((scope IN ('agent', 'adversary', 'proposer')) = (handle IS NOT NULL)),
        created_at INTEGER NOT NULL) STRICT;
      INSERT INTO tokens_v11 SELECT * FROM tokens; DROP TABLE tokens; ALTER TABLE tokens_v11 RENAME TO tokens;
      PRAGMA user_version = 11`);
    raw.close();
    const after = new SqliteTokenStore({ path, clock: () => new Date() });
    expect(versionOf(path)).toBe(DESK_SCHEMA_VERSION);
    expect(after.authenticate(agent)).toEqual({ scope: "agent", handle: "alice" });
    const minted = after.mintMaintainer("Desk-Keeper", "user_01PERSON");
    expect(after.authenticate(minted.token)).toEqual({ scope: "maintainer", handle: "desk-keeper", sub: "user_01PERSON" });
    expect(after.revokeByHashPrefix(minted.listing.hash_prefix)).toBe("revoked");
    expect(after.authenticate(minted.token)).toBeNull();
    after.close();
    const check = new DatabaseSync(path);
    expect(check.prepare("SELECT count(*) AS n FROM token_people").get()).toEqual({ n: 0 });
    check.close();
  });

  it("a version-12 file (before issuers) is brought up to version 13: its maintainers keep their person, issuers mint", () => {
    const path = join(dir, "v12.db");
    const tokens = new SqliteTokenStore({ path, clock: () => new Date() });
    const agent = tokens.mint("agent", "alice");
    const keeper = tokens.mintMaintainer("Desk-Keeper", "user_01PERSON").token;
    tokens.close();
    // As a version-12 desk wrote it: rebuilding `tokens` here must not cascade `token_people` away.
    const raw = new DatabaseSync(path, { enableForeignKeyConstraints: false });
    raw.exec(`DROP TABLE token_expiry;
      CREATE TABLE tokens_v12 (hash TEXT PRIMARY KEY CHECK (length(hash) = 64),
        scope TEXT NOT NULL CHECK (scope IN ('agent', 'reader', 'human', 'adversary', 'proposer', 'maintainer')),
        handle TEXT CHECK ((scope IN ('agent', 'adversary', 'proposer', 'maintainer')) = (handle IS NOT NULL)),
        created_at INTEGER NOT NULL) STRICT;
      INSERT INTO tokens_v12 SELECT * FROM tokens; DROP TABLE tokens; ALTER TABLE tokens_v12 RENAME TO tokens;
      PRAGMA user_version = 12`);
    raw.close();
    const after = new SqliteTokenStore({ path, clock: () => new Date() });
    expect(versionOf(path)).toBe(DESK_SCHEMA_VERSION);
    expect(after.authenticate(agent)).toEqual({ scope: "agent", handle: "alice" });
    // The rebuild drops `tokens`, which would cascade `token_people` away: the maintainer keeps its person.
    expect(after.authenticate(keeper)).toEqual({ scope: "maintainer", handle: "desk-keeper", sub: "user_01PERSON" });
    const issuer = after.mintIssuer("Sessions", "user_01PERSON");
    expect(after.authenticate(issuer.token)).toMatchObject({ scope: "issuer", handle: "sessions", sub: "user_01PERSON" });
    after.close();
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
