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
  status TEXT NOT NULL CHECK (status IN ('live', 'expired', 'released', 'withdrawn')),
  end_reason TEXT,
  ended_at INTEGER
) STRICT;
-- I3 again, in the schema: whatever the code does, a unit cannot hold two live leases.
CREATE UNIQUE INDEX IF NOT EXISTS leases_one_live_per_unit ON leases(unit_id) WHERE status = 'live';
CREATE INDEX IF NOT EXISTS leases_by_handle ON leases(handle, status);
`;

/** Opens (and creates) the store file in WAL mode, so readers never block the one writer. */
export function openDeskDb(path: string, busyTimeoutMs: number): DatabaseSync {
  if (!Number.isInteger(busyTimeoutMs) || busyTimeoutMs < 0) throw new RangeError("busyTimeoutMs");
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout = ${busyTimeoutMs}; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;`);
  db.exec(DDL);
  return db;
}
