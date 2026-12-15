/** The desk's own decision record (RELE-17): append-only, written by publishing in its transaction. */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { approvalHash } from "../../../src/desk/approval-hash.js";
import { DecisionPageSchema } from "../../../src/desk/protocol.js";
import { decodeCursor, encodeCursor, insertDecision } from "../../../src/desk/store/decision-ops.js";
import type { DecisionPage, UnitDraft } from "../../../src/desk/store/desk-store.js";
import { openDeskDb } from "../../../src/desk/store/sqlite-schema.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { UnitSchema, type Unit } from "../../../src/desk/unit.js";
import { expectDecisionsAppendOnly, Harness, unitFixture } from "./helpers.js";

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"] as const;

function propose(): Unit {
  const unit: Record<string, unknown> = { ...unitFixture(1), deps: [] };
  for (const key of OWNED_BY_STORE) delete unit[key];
  const result = store.propose(unit as UnitDraft, 50);
  if ("error" in result) throw new Error(result.error);
  return result.unit;
}

const by = (unit: Unit, note?: string) => ({
  by: "Maintainer",
  sub: "user_01A",
  approved_hash: approvalHash(unit),
  ...(note === undefined ? {} : { note }),
});

function page(query: Parameters<SqliteDeskStore["decisions"]>[0] = {}): DecisionPage {
  const result = store.decisions(query);
  expect(DecisionPageSchema.safeParse(result).error?.issues ?? []).toEqual([]);
  return result;
}

function raw<T>(fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(h.path);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

describe("publishing writes its decision", () => {
  it("one publish decision, and the unit's approval points at it with the publisher's handle", () => {
    const unit = propose();
    expect(store.publish(unit.id, by(unit, "Looks right."))).toEqual({ published: true, state: "open" });
    const { decisions, next_cursor } = page();
    expect(next_cursor).toBeNull();
    expect(decisions).toEqual([
      {
        schema: "relevo.desk.decision/v1",
        id: expect.stringMatching(/^D-[0-9a-f]{32}$/),
        kind: "publish",
        unit_id: unit.id,
        repro_id: null,
        by: "maintainer",
        sub: "user_01A",
        note: "Looks right.",
        reason: null,
        approved_hash: approvalHash(unit),
        at: "2026-12-01T10:00:00.000Z",
      },
    ]);
    expect(UnitSchema.parse(store.unit(unit.id)).approval).toEqual({
      decision_ref: decisions[0]?.id,
      approved_by: "maintainer",
      approved_at: "2026-12-01T10:00:00.000Z",
      approved_hash: approvalHash(unit),
    });
  });

  it("without a note the decision's note is null", () => {
    const unit = propose();
    store.publish(unit.id, by(unit));
    expect(page().decisions[0]?.note).toBeNull();
  });

  it("every decision gets its own random id", () => {
    const ids = new Set<string>();
    for (let i = 0; i < 5; i++) {
      const unit = propose();
      store.publish(unit.id, by(unit));
      ids.add(store.unit(unit.id)?.approval?.decision_ref ?? "");
    }
    expect(ids.size).toBe(5);
  });

  it("a refused publish writes no decision: hash_mismatch, not_proposed, not_found", () => {
    const unit = propose();
    const stale = approvalHash({ ...unit, spec: { ...unit.spec, summary: "What the human saw before." } });
    expect(store.publish(unit.id, { ...by(unit), approved_hash: stale })).toEqual({ error: "hash_mismatch" });
    expect(store.publish("U-relief-0999", by(unit))).toEqual({ error: "not_found" });
    expect(page().decisions).toEqual([]);
    store.publish(unit.id, by(unit));
    expect(store.publish(unit.id, by(unit))).toEqual({ error: "not_proposed" });
    expect(page().decisions).toHaveLength(1);
  });

  it("a publisher the contract cannot carry throws and writes nothing", () => {
    const unit = propose();
    expect(() => store.publish(unit.id, { ...by(unit), by: "not a handle" })).toThrow();
    expect(() => store.publish(unit.id, { ...by(unit), sub: "" })).toThrow();
    expect(() => store.publish(unit.id, { ...by(unit), note: "x".repeat(2049) })).toThrow();
    expect(page().decisions).toEqual([]);
    expect(store.unit(unit.id)?.state).toBe("proposed");
  });

  it("the decision and the approval are one transaction: a failure after the decision leaves neither", () => {
    const unit = propose();
    raw((db) =>
      db.exec(`CREATE TRIGGER units_refuse BEFORE UPDATE ON units WHEN NEW.state = 'approved'
        BEGIN SELECT RAISE(ABORT, 'refused by the test'); END`),
    );
    expect(() => store.publish(unit.id, by(unit))).toThrow(/refused by the test/);
    expect(page().decisions).toEqual([]);
    expect(store.unit(unit.id)).toMatchObject({ state: "proposed", approval: null });
  });
});

describe("the decisions table is append-only", () => {
  it("the schema refuses UPDATE, DELETE, REPLACE, INSERT OR REPLACE and an upsert of a decision", () => {
    const unit = propose();
    store.publish(unit.id, by(unit));
    expectDecisionsAppendOnly(h.path);
    expect(page().decisions).toEqual([expect.objectContaining({ note: null, kind: "publish", by: "maintainer" })]);
  });

  it("a new decision still goes in after the refusals", () => {
    const first = propose();
    store.publish(first.id, by(first));
    expectDecisionsAppendOnly(h.path);
    const second = propose();
    expect(store.publish(second.id, by(second))).toEqual({ published: true, state: "open" });
    expect(page().decisions).toHaveLength(2);
  });

  it("the schema refuses a kind outside the contract and an id of another shape", () => {
    const unit = propose();
    const insert = "INSERT INTO decisions (id, kind, unit_id, \"by\", sub, at) VALUES (?, ?, ?, 'a', 's', 0)";
    raw((db) => {
      expect(() => db.prepare(insert).run(`D-${"0".repeat(32)}`, "merge", unit.id)).toThrow(/CHECK/);
      expect(() => db.prepare(insert).run(`D-${"0".repeat(31)}`, "publish", unit.id)).toThrow(/CHECK/);
      expect(() => db.prepare(insert).run(`D-${"A".repeat(32)}`, "publish", unit.id)).toThrow(/CHECK/);
    });
  });
});

describe("reading the decisions", () => {
  /** n published units, one minute apart: decision i at 10:0i. */
  function publishMany(n: number, minutes = 1): Unit[] {
    const units: Unit[] = [];
    for (let i = 0; i < n; i++) {
      const unit = propose();
      store.publish(unit.id, by(unit));
      units.push(unit);
      h.clock.advance(minutes);
    }
    return units;
  }

  it("newest first", () => {
    const units = publishMany(3);
    expect(page().decisions.map((d) => d.unit_id)).toEqual(units.map((u) => u.id).reverse());
  });

  // Publishing 120 units takes under 0.8 s alone and passed the 5 s default in a loaded mutation
  // shard (RELE-61). The case is about the cursor, not about speed.
  it("50 a page, and the cursor walks every decision once, also across ties of `at`", () => {
    publishMany(120, 0);
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 4; i++) {
      const result = page(cursor === null ? {} : { cursor: decodeCursor(cursor) ?? undefined });
      expect(result.decisions.length).toBe([50, 50, 20, 0][i] ?? -1);
      seen.push(...result.decisions.map((d) => d.id));
      cursor = result.next_cursor;
      if (cursor === null) break;
    }
    expect(cursor).toBeNull();
    expect(new Set(seen).size).toBe(120);
    expect(seen).toEqual([...seen].sort().reverse());
  }, 30_000);

  it("exactly 50 decisions: one page, no cursor", () => {
    publishMany(50);
    expect(page()).toMatchObject({ next_cursor: null });
    expect(page().decisions).toHaveLength(50);
  });

  it("a cursor taken before new decisions keeps its place: the new ones are not on the next page", () => {
    const units = publishMany(51);
    const first = page();
    publishMany(2);
    const second = page({ cursor: decodeCursor(first.next_cursor ?? "") ?? undefined });
    expect(second).toEqual({ decisions: [expect.objectContaining({ unit_id: units[0]?.id })], next_cursor: null });
  });

  it("filters by unit and by kind", () => {
    const units = publishMany(3);
    expect(page({ unit: units[1]?.id }).decisions.map((d) => d.unit_id)).toEqual([units[1]?.id]);
    expect(page({ kind: "publish" }).decisions).toHaveLength(3);
    expect(page({ kind: "reject" }).decisions).toEqual([]);
    expect(page({ unit: "U-relief-0999" }).decisions).toEqual([]);
  });

  it("an empty desk has no decisions", () => {
    expect(page()).toEqual({ decisions: [], next_cursor: null });
  });

  it("a cursor that is not one the desk gave is refused", () => {
    publishMany(1);
    const good = page().decisions[0];
    const encode = (text: string) => Buffer.from(text).toString("base64url");
    for (const bad of ["", "not-base64!", encode("1.D-x"), encode(`x.${good?.id ?? ""}`), `${encode("1.")}x`]) {
      expect({ bad, cursor: decodeCursor(bad) }).toEqual({ bad, cursor: null });
    }
  });

  it("one cursor has one spelling: base64url with other padding bits is refused", () => {
    const id = `D-${"a".repeat(32)}`;
    // 37 bytes: the last character carries 2 bits and 4 the decoder ignores.
    const canonical = encodeCursor({ at: 12, id });
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const other = canonical.slice(0, -1) + alphabet[alphabet.indexOf(canonical.at(-1) ?? "") + 1];
    expect(Buffer.from(other, "base64url")).toEqual(Buffer.from(canonical, "base64url"));
    expect(decodeCursor(canonical)).toEqual({ at: 12, id });
    expect(decodeCursor(other)).toBeNull();
  });
});

describe("insertDecision on its own", () => {
  // The triggers refuse a reused id whatever the statement; this checks the code does not lean on them:
  // on a table without them, its INSERT still fails on the key instead of replacing the row.
  it("never replaces a stored decision, even on a table without the triggers", () => {
    const db = openDeskDb(":memory:", 0, 0);
    try {
      db.exec("DROP TRIGGER decisions_no_replace; PRAGMA foreign_keys = OFF");
      const decision = {
        id: `D-${"a".repeat(32)}`,
        kind: "publish" as const,
        unit_id: "U-relief-0001",
        repro_id: null,
        by: "maintainer",
        sub: "user_01A",
        note: null,
        reason: null,
        approved_hash: null,
        at: 1,
      };
      insertDecision(db, decision);
      expect(() => insertDecision(db, { ...decision, by: "mallory", note: "rewritten" })).toThrow(/UNIQUE/);
      expect(db.prepare('SELECT "by", note FROM decisions').all()).toEqual([{ by: "maintainer", note: null }]);
    } finally {
      db.close();
    }
  });
});
