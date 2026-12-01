/**
 * Tables of the SQLite desk store. Times are epoch milliseconds (they are compared, never shown);
 * the store turns them into ISO strings on the way out.
 */

import { DatabaseSync } from "node:sqlite";

const DDL = `
CREATE TABLE IF NOT EXISTS units (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  repo TEXT NOT NULL,
  level TEXT NOT NULL,
  kind TEXT NOT NULL,
  state TEXT NOT NULL,
  body TEXT NOT NULL
) STRICT;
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
-- I1/I2: every ledger decision that published a unit. One decision publishes once: an approval
-- that already served (say, before an I12 release sent the unit back) never publishes again.
CREATE TABLE IF NOT EXISTS publications (
  decision_ref TEXT PRIMARY KEY,
  unit_id TEXT NOT NULL REFERENCES units(id),
  approved_hash TEXT NOT NULL,
  at INTEGER NOT NULL
) STRICT;
-- Bearer tokens of the HTTP API (RELE-9). Only the sha256 of a token is kept, never the token. An
-- agent token carries its handle, lower case: the API takes the agent's identity from here, never
-- from a request body.
CREATE TABLE IF NOT EXISTS tokens (
  hash TEXT PRIMARY KEY CHECK (length(hash) = 64),
  scope TEXT NOT NULL CHECK (scope IN ('agent', 'reader', 'human')),
  handle TEXT CHECK ((scope = 'agent') = (handle IS NOT NULL)),
  created_at INTEGER NOT NULL
) STRICT;
-- What keeps a unit from a handle for 60 min: a lapse, or a release with out_of_time or other.
CREATE VIEW IF NOT EXISTS unit_cooldowns AS
  SELECT handle, unit_id, at FROM lapses
  UNION ALL
  SELECT handle, unit_id, ended_at AS at FROM leases
  WHERE status = 'released' AND end_reason IN ('out_of_time', 'other');
`;

/** Opens (and creates) the store file in WAL mode, so readers never block the one writer. */
export function openDeskDb(path: string, busyTimeoutMs: number): DatabaseSync {
  if (!Number.isInteger(busyTimeoutMs) || busyTimeoutMs < 0) throw new RangeError("busyTimeoutMs");
  const db = new DatabaseSync(path, { timeout: busyTimeoutMs });
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  db.exec(DDL);
  return db;
}
