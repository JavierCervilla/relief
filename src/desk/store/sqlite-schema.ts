/**
 * Tables of the SQLite desk store. Times are epoch milliseconds (they are compared, never shown);
 * the store turns them into ISO strings on the way out.
 */

import { DatabaseSync } from "node:sqlite";

/** The columns of `tokens`: one text for a fresh file and for the version-13 rebuild. */
const TOKEN_COLUMNS = `
  hash TEXT PRIMARY KEY CHECK (length(hash) = 64),
  scope TEXT NOT NULL CHECK (
    scope IN ('agent', 'reader', 'human', 'adversary', 'proposer', 'maintainer', 'issuer')),
  handle TEXT CHECK (
    (scope IN ('agent', 'adversary', 'proposer', 'maintainer', 'issuer')) = (handle IS NOT NULL)),
  created_at INTEGER NOT NULL
`;

const DDL = `
CREATE TABLE IF NOT EXISTS units (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  repo TEXT NOT NULL,
  level TEXT NOT NULL,
  kind TEXT NOT NULL,
  state TEXT NOT NULL,
  body TEXT NOT NULL,
  proposed_at INTEGER NOT NULL,
  state_since INTEGER NOT NULL
) STRICT;
-- The unit list and the inbox (RELE-39) read units by state, longest or shortest waiting first.
CREATE INDEX IF NOT EXISTS units_by_state_since ON units(state, state_since, id);
CREATE TABLE IF NOT EXISTS leases (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES units(id),
  handle TEXT NOT NULL,
  idem_key TEXT NOT NULL,
  issued_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  max_until INTEGER NOT NULL,
  credit_weight INTEGER NOT NULL,
  model TEXT NOT NULL,
  harness TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('live', 'expired', 'released', 'withdrawn')),
  end_reason TEXT,
  ended_at INTEGER
) STRICT;
-- I3 again, in the schema: whatever the code does, a unit cannot hold two live leases.
CREATE UNIQUE INDEX IF NOT EXISTS leases_one_live_per_unit ON leases(unit_id) WHERE status = 'live';
CREATE INDEX IF NOT EXISTS leases_by_handle ON leases(handle, status);
-- Every lapse of a lease, kept for good: a revive keeps the work, it does not erase the lapse.
CREATE TABLE IF NOT EXISTS lapses (
  lease_id TEXT NOT NULL REFERENCES leases(id),
  unit_id TEXT NOT NULL,
  handle TEXT NOT NULL,
  at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS lapses_by_handle ON lapses(handle, at);
-- I14: lapses in a row since the last release or the last cooldown, and that cooldown's end.
CREATE TABLE IF NOT EXISTS handles (
  handle TEXT PRIMARY KEY,
  streak INTEGER NOT NULL,
  cooldown_until INTEGER
) STRICT;
-- I1/I2: every external ledger decision that published a unit, up to version 5. Since version 6
-- (RELE-17) a publish is a row of decisions and nothing writes here; the table stays for the
-- publications a version-5 file already holds.
CREATE TABLE IF NOT EXISTS publications (
  decision_ref TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES units(id),
  approved_hash TEXT NOT NULL,
  at INTEGER NOT NULL
) STRICT;
-- Bearer tokens of the HTTP API (RELE-9). Only the sha256 of a token is kept, never the token. An
-- agent, adversary (RELE-13) or proposer (RELE-52) token carries its handle, lower case: the API
-- takes the caller's identity from here, never from a request body.
CREATE TABLE IF NOT EXISTS tokens (${TOKEN_COLUMNS}) STRICT;
-- The person who minted a maintainer token (RELE-51): its decisions answer to that person's sub.
-- Revoking the token removes its row. An issuer token (RELE-51) names its person here too.
CREATE TABLE IF NOT EXISTS token_people (
  hash TEXT PRIMARY KEY REFERENCES tokens(hash) ON DELETE CASCADE,
  sub TEXT NOT NULL
) STRICT;
-- A token an issuer issued (RELE-51): when it stops working, and the issuer's hash, whose
-- revocation removes it. A token without a row here never expires.
CREATE TABLE IF NOT EXISTS token_expiry (
  hash TEXT PRIMARY KEY REFERENCES tokens(hash) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL,
  issued_by TEXT NOT NULL CHECK (length(issued_by) = 64)
) STRICT;
CREATE INDEX IF NOT EXISTS token_expiry_by_issuer ON token_expiry(issued_by);
-- Submissions (RELE-11): one row per POST /submit that got past the caps, bound to the lease it
-- names and to the handle that sent it. A submission on someone else's lease is kept too (the judge
-- says lease_invalid), so its caps count against its sender only: 3 per (lease, handle), one per
-- head_sha. judged is 1 once J1-J3 are recorded; bound is 1 once J1 passed (settled in the
-- transaction that records it), and only bound rows tie a pull request to a lease. steps is the
-- JSON of the response's steps. judged_at (RELE-12) is when J1-J3 were recorded: the judge's
-- deadline for J4-J5 counts from it. j6_since (RELE-13) is when J4-J5 were recorded green: the
-- adversarial pass's deadlines count from it.
CREATE TABLE IF NOT EXISTS submissions (
  id TEXT PRIMARY KEY,
  lease_id TEXT NOT NULL,
  handle TEXT NOT NULL,
  idem_key TEXT NOT NULL,
  pr_url TEXT NOT NULL,
  head_sha TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  judged INTEGER NOT NULL DEFAULT 0 CHECK (judged IN (0, 1)),
  judged_at INTEGER,
  j6_since INTEGER,
  bound INTEGER NOT NULL DEFAULT 0 CHECK (bound IN (0, 1)),
  verdict TEXT CHECK (verdict IN ('ACCEPTED', 'REJECTED', 'FAULT')),
  reason TEXT,
  steps TEXT NOT NULL,
  UNIQUE (handle, idem_key),
  UNIQUE (lease_id, handle, head_sha)
) STRICT;
CREATE INDEX IF NOT EXISTS submissions_by_pr ON submissions(lower(pr_url));
-- J6 (RELE-13): the adversarial pass's delivery, one per submission (the first valid one wins), and
-- its repros. A repro is pending until J6 reads its re-execution: dropped (it does not reproduce),
-- kept (it broke the head: the unit's ratchet, re-run on every later submission), disputed (a person
-- decides) or dismissed (a person took it out). blob_id is the repro's file in its repro_commit: a
-- ratchet repro must come back with the same content. Kept apart from the unit's acceptance, which
-- the approval hashes: a repro only adds a test, it must not send the unit back to a person (I2).
-- runs (RELE-30, version 8) is the JSON of the runs J6 read for a disputed repro, for the person who
-- decides it: 6 records of result, duration and a failure excerpt of at most 1 KiB; null otherwise.
-- ratchet (RELE-30, version 8) is the JSON list of the kept repro ids the delivery was checked
-- against: J6 judges the delivery against that ratchet, not one a later decision grew. Null on a
-- delivery older than version 8, which is judged against the unit's ratchet as it is.
CREATE TABLE IF NOT EXISTS repro_deliveries (
  submission_id TEXT PRIMARY KEY REFERENCES submissions(id),
  adversary TEXT NOT NULL,
  repro_commit TEXT,
  delivered_at INTEGER NOT NULL,
  ratchet TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS repros (
  id TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES units(id),
  submission_id TEXT NOT NULL REFERENCES submissions(id),
  path TEXT NOT NULL,
  test_id TEXT NOT NULL,
  class TEXT NOT NULL,
  claim TEXT NOT NULL,
  blob_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'dropped', 'kept', 'disputed', 'dismissed')),
  decided_at INTEGER,
  runs TEXT,
  UNIQUE (submission_id, path)
) STRICT;
CREATE INDEX IF NOT EXISTS repros_by_unit ON repros(unit_id, status);
-- Person sessions (RELE-38): one row per POST /desk/v1/session. Only the sha256 of the cookie is
-- kept, never the cookie. handle is the one the operator's people list gave sub at login; revoked_at
-- is set by DELETE /desk/v1/session, and a row past expires_at no longer authenticates.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY CHECK (length(token_hash) = 64),
  sub TEXT NOT NULL,
  handle TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  revoked_at INTEGER
) STRICT;
-- The operator's revocations (desk-token --revoke-sessions, RELE-38): the last time each handle's
-- sessions were cut. No access token issued before it opens a session. Never deleted by the login's
-- cleanup of dead sessions: it is what outlives them.
CREATE TABLE IF NOT EXISTS session_revocations (
  handle TEXT PRIMARY KEY,
  revoked_at INTEGER NOT NULL
) STRICT;
-- The desk's decision record (RELE-17): one row per decision a person made, written once. by is the
-- person's handle (lower case) and sub their id at the issuer; note is their free text; reason a
-- closed code of the kinds that have one; repro_id is set only on a dispute's decision. A decision is
-- history, not state: the three triggers refuse every SQL statement that would change or remove a
-- row, whatever the code does. UPDATE (an upsert's DO UPDATE too) and DELETE have their own; an
-- INSERT whose id already exists is refused before its conflict clause runs, because REPLACE deletes
-- the old row without firing delete triggers unless recursive_triggers is on, a per-connection
-- pragma. WITHOUT ROWID leaves id the only key, so no INSERT can name an existing row by rowid. What
-- they cannot stop is a change to the schema itself (DROP TRIGGER, DROP TABLE) or to the file.
CREATE TABLE IF NOT EXISTS decisions (
  id TEXT PRIMARY KEY CHECK (length(id) = 34 AND id GLOB 'D-*' AND substr(id, 3) NOT GLOB '*[^0-9a-f]*'),
  kind TEXT NOT NULL CHECK (kind IN ('publish', 'reject', 'withdraw', 'sustain', 'dismiss')),
  unit_id TEXT NOT NULL REFERENCES units(id),
  repro_id TEXT REFERENCES repros(id),
  "by" TEXT NOT NULL,
  sub TEXT NOT NULL,
  note TEXT,
  reason TEXT,
  approved_hash TEXT,
  at INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS decisions_by_at ON decisions(at, id);
CREATE INDEX IF NOT EXISTS decisions_by_unit ON decisions(unit_id, at, id);
CREATE INDEX IF NOT EXISTS decisions_by_repro ON decisions(repro_id, at, id) WHERE repro_id IS NOT NULL;
CREATE TRIGGER IF NOT EXISTS decisions_no_update BEFORE UPDATE ON decisions
BEGIN SELECT RAISE(ABORT, 'decisions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS decisions_no_delete BEFORE DELETE ON decisions
BEGIN SELECT RAISE(ABORT, 'decisions are append-only'); END;
CREATE TRIGGER IF NOT EXISTS decisions_no_replace BEFORE INSERT ON decisions
WHEN EXISTS (SELECT 1 FROM decisions WHERE id = NEW.id)
BEGIN SELECT RAISE(ABORT, 'decisions are append-only'); END;
-- The desk's merges (RELE-63): with auto_merge on, the transaction that records ACCEPTED queues the
-- submission here (outcome NULL), and the judge's pass settles it once with what the forge did: merged
-- (merge_sha is the merge commit), head_moved, not_mergeable, wrong_base or forbidden, with the unit's kind and the
-- sha256 of the auto_merge policy it was tried under (RELE-73). A merge that failed leaves
-- the submission ACCEPTED and its pull request for a person.
CREATE TABLE IF NOT EXISTS merges (
  submission_id TEXT PRIMARY KEY REFERENCES submissions(id),
  queued_at INTEGER NOT NULL,
  outcome TEXT CHECK (outcome IN ('merged', 'head_moved', 'not_mergeable', 'wrong_base', 'forbidden')),
  merge_sha TEXT CHECK (merge_sha IS NULL OR length(merge_sha) = 40),
  settled_at INTEGER,
  kind TEXT CHECK (kind IS NULL OR kind IN ('fix', 'feature')),
  policy_sha TEXT CHECK (policy_sha IS NULL OR length(policy_sha) = 64),
  CHECK ((outcome IS NULL) = (settled_at IS NULL)),
  CHECK ((outcome IS 'merged') = (merge_sha IS NOT NULL))
) STRICT;
-- The reports the finished jobs of the judge left (RELE-53), for a desk that restarts. Never the only copy of anything.
CREATE TABLE IF NOT EXISTS judge_runs (
  key TEXT PRIMARY KEY CHECK (length(key) = 64),
  report TEXT NOT NULL,
  kept_at INTEGER NOT NULL
) STRICT;
-- Feature requests (RELE-71): what an agent asked the desk for. handle and scope are the token's,
-- lower case; title, problem and tried are the agent's text, stored as it came and never read. A
-- person marks a request accepted or dismissed with a reason; marking again overwrites the mark, and
-- nothing takes it back to open (the CHECKs tie the state to the mark).
CREATE TABLE IF NOT EXISTS feature_requests (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  handle TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('agent', 'adversary', 'proposer')),
  title TEXT NOT NULL,
  problem TEXT NOT NULL,
  tried TEXT,
  unit_id TEXT REFERENCES units(id),
  created_at INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open', 'accepted', 'dismissed')),
  decided_by TEXT,
  decided_at INTEGER,
  reason TEXT,
  CHECK ((state = 'open') = (decided_by IS NULL)),
  CHECK ((decided_by IS NULL) = (decided_at IS NULL) AND (decided_by IS NULL) = (reason IS NULL))
) STRICT;
CREATE INDEX IF NOT EXISTS feature_requests_by_handle ON feature_requests(handle, state);
-- What keeps a unit from a handle for 60 min: a lapse, a release with out_of_time or other, or a
-- lease ended by its third REJECTED (live or not, so any status). A view holds no data: it is dropped
-- and created on every open.
DROP VIEW IF EXISTS unit_cooldowns;
CREATE VIEW unit_cooldowns AS
  SELECT handle, unit_id, at FROM lapses
  UNION ALL
  SELECT handle, unit_id, ended_at AS at FROM leases
  WHERE end_reason IN ('out_of_time', 'other', 'rejected');
`;

/**
 * The shape of the tables above, kept in `PRAGMA user_version`. Version 1 is RELE-9's (leases carry
 * the agent's model and harness, tokens exist); version 2 adds `submissions` (RELE-11), and nothing
 * else, so a version-1 file is brought up to 2 by the `CREATE ... IF NOT EXISTS` above. Version 3
 * (RELE-12) adds `submissions.judged_at` (`V2_TO_V3`: a judged row of a version-2 file counts its
 * deadline from its submission) and `rejected` in `unit_cooldowns`. Version 4 (RELE-13) adds
 * `submissions.j6_since`, `repro_deliveries`, `repros` and the `adversary` token scope (`V3_TO_V4`:
 * SQLite cannot alter a CHECK, so `tokens` is rebuilt with its rows). Version 5 (RELE-38) adds
 * `sessions` and `session_revocations`, and nothing else, so a version-4 file is brought up to 5 by
 * their `CREATE`. Version 6 (RELE-17) adds `decisions` and its triggers, and nothing else, so a
 * version-5 file is brought up to 6 the same way. Version 7 (RELE-39) adds `units.proposed_at` and
 * `units.state_since` (`addUnitTimes`: the units already there get the upgrade's instant in both)
 * and their index. Version 8 (RELE-30) adds `repros.runs` and `repro_deliveries.ratchet` (`addV8Columns`:
 * the rows already there keep none) and `decisions_by_repro`. Version 9
 * (RELE-52) adds the `proposer` token scope (`REBUILD_TOKENS`, as in version 4). Version 10 (RELE-63)
 * adds `merges`, and nothing else, so a version-9 file is brought up to 10 by its `CREATE`. Version 11
 * (RELE-71) adds `feature_requests` and its index, and nothing else, so a version-10 file is brought up
 * to 11 the same way. Version 12 (RELE-51) adds the `maintainer` token scope
 * (`REBUILD_TOKENS`, as in version 4) and `token_people`, which a file older than 12 has no row for.
 * Version 13 (RELE-51) adds the `issuer` token scope (`REBUILD_TOKENS`, keeping `token_people`'s rows
 * in a version-12 file) and `token_expiry`, which a file older than 13 has no row for. Version 14 (RELE-73)
 * adds `merges.kind` and `merges.policy_sha` (`addMergeTrace`: the merges already there keep no trace). Version 15
 * (RELE-53) adds `judge_runs`, and nothing else, so a version-14 file is brought up to 15 by its `CREATE`. A file written before versions existed has the old leases table, which `CREATE TABLE IF NOT EXISTS` would
 * leave as it is and every `next` would then fail; nothing older is deployed, so such a file is
 * refused instead of migrated.
 */
export const DESK_SCHEMA_VERSION = 15;
/** A literal on purpose: no SQL is built from a template. A test ties it to the constant above. */
export const SET_SCHEMA_VERSION = "PRAGMA user_version = 15";

const V2_TO_V3 = `ALTER TABLE submissions ADD COLUMN judged_at INTEGER;
UPDATE submissions SET judged_at = created_at WHERE judged = 1;`;

/**
 * Every version before 13 has `tokens` with an older CHECK (versions 1-3: no
 * `adversary`; 4-8: no `proposer`; 9-11: no `maintainer`; 12: no `issuer`): rebuilt
 * with its rows, which keep authenticating.
 */
const REBUILD_TOKENS = `CREATE TABLE tokens_new (${TOKEN_COLUMNS}) STRICT;
INSERT INTO tokens_new (hash, scope, handle, created_at)
  SELECT hash, scope, handle, created_at FROM tokens;
DROP TABLE tokens;
ALTER TABLE tokens_new RENAME TO tokens;`;

/**
 * Version 12 has `token_people`, whose rows `DROP TABLE tokens` would cascade away (foreign keys are
 * on): they are kept aside and put back, so a maintainer token keeps its person.
 */
const REBUILD_TOKENS_KEEPING_PEOPLE = `CREATE TEMP TABLE token_people_kept AS SELECT hash, sub FROM token_people;
${REBUILD_TOKENS}
INSERT INTO token_people (hash, sub) SELECT hash, sub FROM temp.token_people_kept;
DROP TABLE temp.token_people_kept;`;

/**
 * Versions 2 and 3 have `submissions` without `j6_since`. A submission already waiting for J6 (J5
 * passed, no verdict) counts its deadlines from the upgrade, so it does not lapse at once.
 */
function v3ToV4Submissions(db: DatabaseSync, now: number): void {
  db.exec("ALTER TABLE submissions ADD COLUMN j6_since INTEGER");
  db.prepare(
    `UPDATE submissions SET j6_since = ? WHERE judged = 1 AND verdict IS NULL AND EXISTS (
       SELECT 1 FROM json_each(submissions.steps)
       WHERE json_extract(value, '$.step') = 'J5' AND json_extract(value, '$.status') = 'pass')`,
  ).run(now);
}

/**
 * Versions 1 to 6 have `units` without its times. SQLite adds a NOT NULL column only with a default:
 * 0, which no insert relies on (`insertUnit` writes both), and every unit already there gets `now`,
 * the upgrade's instant. A column already present is left as it is.
 */
function addUnitTimes(db: DatabaseSync, now: number): void {
  const columns = db.prepare("SELECT name FROM pragma_table_info('units')").all() as Array<{ name: string }>;
  const present = new Set(columns.map((c) => c.name));
  if (!present.has("proposed_at")) db.exec("ALTER TABLE units ADD COLUMN proposed_at INTEGER NOT NULL DEFAULT 0");
  if (!present.has("state_since")) db.exec("ALTER TABLE units ADD COLUMN state_since INTEGER NOT NULL DEFAULT 0");
  db.prepare("UPDATE units SET proposed_at = ?, state_since = ?").run(now, now);
}

const hasColumn = (db: DatabaseSync, table: "repros" | "repro_deliveries" | "merges", name: string): boolean =>
  (db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as Array<{ name: string }>).some((c) => c.name === name);

/**
 * Versions 4 to 7 have `repros` without `runs` and `repro_deliveries` without `ratchet`: their
 * disputes keep no runs, and their deliveries are judged against the unit's ratchet as it is.
 */
function addV8Columns(db: DatabaseSync): void {
  if (!hasColumn(db, "repros", "runs")) db.exec("ALTER TABLE repros ADD COLUMN runs TEXT");
  if (!hasColumn(db, "repro_deliveries", "ratchet")) db.exec("ALTER TABLE repro_deliveries ADD COLUMN ratchet TEXT");
}

/** Versions 10 to 13 have `merges` without the trace of the policy it merged under; a newer one is left as it is. */
function addMergeTrace(db: DatabaseSync): void {
  if (!hasColumn(db, "merges", "kind")) db.exec("ALTER TABLE merges ADD COLUMN kind TEXT CHECK (kind IS NULL OR kind IN ('fix', 'feature'))");
  if (!hasColumn(db, "merges", "policy_sha")) db.exec("ALTER TABLE merges ADD COLUMN policy_sha TEXT CHECK (policy_sha IS NULL OR length(policy_sha) = 64)");
}

function hasTables(db: DatabaseSync): boolean {
  return db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'units'").get() !== undefined;
}

/** Creates the tables in a fresh file, or checks an existing one is this version. One writer at a time. */
function ensureSchema(db: DatabaseSync, path: string, now: number): void {
  db.exec("BEGIN IMMEDIATE");
  try {
    const { user_version: version } = db.prepare("PRAGMA user_version").get() as { user_version: number };
    if (version === 0 && hasTables(db)) throw new Error(`${path}: a desk store older than schema version 1; start a new file`);
    if (version > DESK_SCHEMA_VERSION) throw new Error(`${path}: schema version ${version} is newer than this desk`);
    if (version === 2) db.exec(V2_TO_V3);
    if (version >= 2 && version < 4) v3ToV4Submissions(db, now);
    if (version >= 1 && version < 12) db.exec(REBUILD_TOKENS);
    if (version === 12) db.exec(REBUILD_TOKENS_KEEPING_PEOPLE);
    if (version >= 1 && version < 7) addUnitTimes(db, now);
    if (version >= 4 && version < 8) addV8Columns(db);
    db.exec(DDL);
    addMergeTrace(db);
    db.exec(SET_SCHEMA_VERSION);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/**
 * Per connection, never in the file: the instant of the transaction in flight, and the trigger that
 * writes it to `units.state_since` whenever a statement changes a unit's `state` (RELE-39). Every
 * state change of the store is an UPDATE of `units`, so this one place dates them all, in the same
 * statement and so the same transaction; an UPDATE that leaves the state as it was (a beat, a second
 * withdraw) keeps the time it had. `#tx` sets the clock before anything else runs; were it unset, the
 * trigger would write NULL and the NOT NULL column would refuse the change.
 */
const CONNECTION_DDL = `
CREATE TEMP TABLE IF NOT EXISTS tx_clock (now INTEGER NOT NULL) STRICT;
CREATE TEMP TRIGGER IF NOT EXISTS units_state_since AFTER UPDATE OF state ON main.units
WHEN NEW.state IS NOT OLD.state
BEGIN UPDATE units SET state_since = (SELECT now FROM tx_clock) WHERE seq = NEW.seq; END;
`;

/** The instant `CONNECTION_DDL`'s trigger writes, for the transaction about to run. */
export function setTxClock(db: DatabaseSync, now: number): void {
  db.exec("DELETE FROM temp.tx_clock");
  db.prepare("INSERT INTO temp.tx_clock (now) VALUES (?)").run(now);
}

/**
 * Opens (and creates) the store file in WAL mode, so readers never block the one writer. `now` is
 * the store's clock, for an upgrade that dates rows.
 */
export function openDeskDb(path: string, busyTimeoutMs: number, now: number): DatabaseSync {
  if (!Number.isInteger(busyTimeoutMs) || busyTimeoutMs < 0) throw new RangeError("busyTimeoutMs");
  const db = new DatabaseSync(path, { timeout: busyTimeoutMs });
  try {
    db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    ensureSchema(db, path, now);
    db.exec(CONNECTION_DDL);
  } catch (error) {
    db.close();
    throw error;
  }
  return db;
}
