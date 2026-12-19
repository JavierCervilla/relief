import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { expect } from "vitest";

import {
  BeatResponseSchema,
  GoneResponseSchema,
  NextResponseSchema,
  StatusResponseSchema,
} from "../../../src/desk/protocol.js";
import { readingOf, type AdversarialReading, type DeskStore, type NextResponse } from "../../../src/desk/store/desk-store.js";
import { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { CREDIT_WEIGHT, type Level, type RedTest, type Unit } from "../../../src/desk/unit.js";

const EXAMPLE = JSON.parse(readFileSync("docs/contracts/examples/Unit.approved.json", "utf8")) as Unit;

/** An approved, open unit: the contract's example with its own id and level. */
export function unitFixture(n: number, level: Level = "solid"): Unit {
  const id = `U-relief-${String(n).padStart(4, "0")}`;
  return { ...structuredClone(EXAMPLE), id, unit_branch: `relevo/units/${id}`, level, credit_weight: CREDIT_WEIGHT[level] };
}

/** The unit's red test; a chore has none (RELE-82), and asking for one is a test bug. */
export function redOf(unit: Pick<Unit, "red_test">): RedTest {
  if (unit.red_test === null) throw new Error("a chore has no red test");
  return unit.red_test;
}

/** A clock the test moves by hand. Starts after the example unit's approval. */
export class Clock {
  #ms = Date.parse("2026-12-01T10:00:00.000Z");
  now = (): Date => new Date(this.#ms);
  advance(minutes: number): void {
    this.#ms += minutes * 60_000;
  }
}

/** A temp directory with a store file, and as many connections to it as a test asks for. */
export class Harness {
  readonly clock = new Clock();
  readonly dir = mkdtempSync(join(tmpdir(), "desk-store-"));
  readonly path = join(this.dir, "desk.db");
  readonly #stores: SqliteDeskStore[] = [];

  open(busyTimeoutMs?: number): SqliteDeskStore {
    const options = { path: this.path, clock: this.clock.now };
    const store = new SqliteDeskStore(busyTimeoutMs === undefined ? options : { ...options, busyTimeoutMs });
    this.#stores.push(store);
    return store;
  }

  dispose(): void {
    for (const store of this.#stores) store.close();
    rmSync(this.dir, { recursive: true, force: true });
  }
}

/** What a test agent declares about itself (headers, in the HTTP API). */
export const AGENT = { model: "test-model", harness: "vitest" };

let keys = 0;
/** `next` with a fresh Idempotency-Key, checked against the wire schema. */
export function next(store: SqliteDeskStore, handle: string, request: Record<string, unknown> = {}): NextResponse {
  keys += 1;
  return checkedNext(store.next({ handle, idempotencyKey: `k-${keys}`, request, agent: AGENT }));
}

export function checkedNext(response: NextResponse): NextResponse {
  expect(NextResponseSchema.safeParse(response).error?.issues ?? []).toEqual([]);
  return response;
}

/** The lease id of a response that must carry one. */
export function leaseId(response: NextResponse): string {
  if (response.lease === null) throw new Error(`expected a lease, got why=${response.why}`);
  return response.lease.id;
}

export function whyNone(response: NextResponse): string {
  return response.lease === null ? response.why : `leased ${response.lease.unit_id}`;
}

export function expectBeat(result: unknown): void {
  expect(BeatResponseSchema.safeParse(result).success).toBe(true);
}

export function expectGone(result: unknown, reason: string): void {
  expect(GoneResponseSchema.parse(result).reason).toBe(reason);
}

export function checkedStatus(store: SqliteDeskStore, handle: string) {
  const status = store.status(handle);
  expect(StatusResponseSchema.safeParse(status).error?.issues ?? []).toEqual([]);
  return status;
}

/**
 * Every SQL statement that could change or remove a stored decision, tried on the store file with a
 * plain connection (recursive_triggers off, as any other connection may have it): each must be
 * refused and every row must stay as it was (RELE-17). The table must hold at least one decision.
 */
export function expectDecisionsAppendOnly(path: string): void {
  const db = new DatabaseSync(path);
  try {
    const before = db.prepare("SELECT * FROM decisions ORDER BY id").all();
    const first = before[0] as { id: string; unit_id: string } | undefined;
    if (first === undefined) throw new Error("expectDecisionsAppendOnly needs a stored decision");
    const columns = '(id, kind, unit_id, "by", sub, note, at) VALUES (?, \'publish\', ?, \'mallory\', \'s\', \'rewritten\', 0)';
    const statements = [
      "UPDATE decisions SET note = 'rewritten'",
      "DELETE FROM decisions",
      `INSERT OR REPLACE INTO decisions ${columns}`,
      `REPLACE INTO decisions ${columns}`,
      `INSERT INTO decisions ${columns} ON CONFLICT(id) DO UPDATE SET note = excluded.note, "by" = excluded."by"`,
      `INSERT OR IGNORE INTO decisions ${columns}`,
    ];
    for (const sql of statements) {
      const params = sql.includes("?") ? [first.id, first.unit_id] : [];
      let refused = "";
      try {
        db.prepare(sql).run(...params);
      } catch (error) {
        refused = String(error);
      }
      expect({ sql, refused: /append-only/.test(refused) }).toEqual({ sql, refused: true });
    }
    // No rowid to name a row by: an INSERT OR REPLACE cannot reach an existing row through it.
    expect(() =>
      db.prepare(`INSERT OR REPLACE INTO decisions (rowid, id, kind, unit_id, "by", sub, at) VALUES (1, ?, 'publish', ?, 'm', 's', 0)`)
        .run(`D-${"f".repeat(32)}`, first.unit_id),
    ).toThrow(/rowid/);
    expect(db.prepare("SELECT * FROM decisions ORDER BY id").all()).toEqual(before);
  } finally {
    db.close();
  }
}

/**
 * What a J6 pass would read of submission `id` right now (RELE-30): a test that records a judgement
 * outside a race records it on a fresh reading. A submission that does not wait for J6 has none.
 */
export function seen(store: Pick<DeskStore, "pendingAdversarial">, id: string): AdversarialReading {
  const p = store.pendingAdversarial().find((x) => x.id === id);
  return p === undefined ? { j6Since: -1, repros: [] } : readingOf(p);
}
