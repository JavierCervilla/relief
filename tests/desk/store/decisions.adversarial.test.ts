/**
 * Adversarial pass on the desk's decision record (RELE-17): it attacks the promise, not the diff.
 * The table only takes new rows, publishing writes its decision and the approval together, and the
 * record reads newest first with a stable cursor. `it.fails` is an open hardening (its body asserts
 * the promise, so it turns red when fixed); `it` is a probe the store held.
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { approvalHash } from "../../../src/desk/approval-hash.js";
import { insertDecision } from "../../../src/desk/store/decision-ops.js";
import type { DecisionKind, DecisionQuery, UnitDraft } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import type { Unit } from "../../../src/desk/unit.js";
import { Harness, unitFixture } from "./helpers.js";

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"] as const;

function propose(): Unit {
  const draft: Record<string, unknown> = { ...unitFixture(1), deps: [] };
  for (const key of OWNED_BY_STORE) delete draft[key];
  const result = store.propose(draft as UnitDraft, 500);
  if ("error" in result) throw new Error(result.error);
  return result.unit;
}

function raw<T>(fn: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(h.path);
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

describe("append-only: the conflict clauses and connection settings the shared check does not try", () => {
  it("every other way to rewrite or remove a row is refused, and the row stays as written", () => {
    const unit = propose();
    store.publish(unit.id, { by: "maintainer", sub: "user_01A", approved_hash: approvalHash(unit), note: "Original." });
    raw((db) => {
      const before = db.prepare("SELECT * FROM decisions").all();
      const { id, unit_id } = before[0] as { id: string; unit_id: string };
      const row = `(id, kind, unit_id, "by", sub, note, at) VALUES ('${id}', 'publish', '${unit_id}', 'mallory', 's', 'forged', 0)`;
      const statements = [
        "UPDATE OR REPLACE decisions SET note = 'forged'",
        "UPDATE OR IGNORE decisions SET note = 'forged'",
        `INSERT OR FAIL INTO decisions ${row}`,
        `INSERT OR ROLLBACK INTO decisions ${row}`,
        `INSERT OR ABORT INTO decisions ${row}`,
        `INSERT INTO decisions ${row} ON CONFLICT DO NOTHING`,
        "INSERT OR REPLACE INTO decisions SELECT * FROM decisions",
        // A connection that turns recursive triggers on, then replaces.
        "PRAGMA recursive_triggers = ON",
        `INSERT OR REPLACE INTO decisions ${row}`,
        // A temp table that shadows the name on this connection, then the real one by schema name.
        "CREATE TEMP TABLE decisions (id TEXT)",
        "DELETE FROM main.decisions",
        "UPDATE main.decisions SET note = 'forged'",
      ];
      const refused = statements.map((sql) => {
        try {
          db.exec(sql);
          return { sql, refused: false };
        } catch (error) {
          return { sql, refused: /append-only/.test(String(error)) };
        }
      });
      const allowed = new Set(["PRAGMA recursive_triggers = ON", "CREATE TEMP TABLE decisions (id TEXT)"]);
      expect(refused).toEqual(statements.map((sql) => ({ sql, refused: !allowed.has(sql) })));
      expect(db.prepare("SELECT * FROM main.decisions").all()).toEqual(before);
    });
  });

  it("a throw after the decision is written (an approval the unit contract refuses) leaves neither", () => {
    const unit = propose();
    // A valid GitHub login the approval's credential check refuses: the decision row went in first.
    expect(() => store.publish(unit.id, { by: "glpat-dev", sub: "user_01A", approved_hash: approvalHash(unit) })).toThrow();
    expect(store.decisions({}).decisions).toEqual([]);
    expect(store.unit(unit.id)).toMatchObject({ state: "proposed", approval: null });
  });
});

describe("the record's order and cursor under ties, filters and every kind", () => {
  it("paging any filter visits each matching decision once, newest first by (at, id)", () => {
    const units = [propose(), propose(), propose()];
    const kinds: DecisionKind[] = ["publish", "reject", "withdraw", "sustain", "dismiss"];
    const written: Array<{ id: string; kind: DecisionKind; unit_id: string; at: number }> = [];
    raw((db) => {
      db.exec("BEGIN");
      // 260 decisions on only four distinct times: most of them tie on `at`.
      for (let i = 0; i < 260; i++) {
        const d = {
          id: `D-${((i * 2_654_435_761) % 2 ** 32).toString(16).padStart(32, "0")}`,
          kind: kinds[i % 5] ?? "publish",
          unit_id: units[i % 3]?.id ?? "",
          at: Date.parse("2026-12-01T10:00:00.000Z") + (i % 4),
        };
        insertDecision(db, { ...d, repro_id: null, by: "maintainer", sub: "s", note: null, reason: null, approved_hash: null });
        written.push(d);
      }
      db.exec("COMMIT");
    });
    const queries: DecisionQuery[] = [{}, { kind: "reject" }, { unit: units[1]?.id }, { kind: "dismiss", unit: units[2]?.id }];
    for (const query of queries) {
      const expected = written
        .filter((d) => (query.kind ?? d.kind) === d.kind && (query.unit ?? d.unit_id) === d.unit_id)
        .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : -1))
        .map((d) => d.id);
      const seen: string[] = [];
      let page = store.decisions(query);
      for (;;) {
        seen.push(...page.decisions.map((d) => d.id));
        if (page.next_cursor === null) break;
        const at = Date.parse(page.decisions.at(-1)?.at ?? "");
        page = store.decisions({ ...query, cursor: { at, id: page.decisions.at(-1)?.id ?? "" } });
      }
      expect({ query, seen }).toEqual({ query, seen: expected });
    }
  });
});

describe("hardening (fix-forward)", () => {
  // The README promises «su nota (2 KiB como mucho)»; the limit counts UTF-16 units, not bytes.
  it.fails("a note of more than 2 KiB is refused, whatever its alphabet", () => {
    const unit = propose();
    const note = "€".repeat(2048);
    expect(Buffer.byteLength(note)).toBe(6 * 1024);
    expect(() => store.publish(unit.id, { by: "maintainer", sub: "user_01A", approved_hash: approvalHash(unit), note })).toThrow();
  });

  // The decision takes any GitHub login as `by`; the unit's approval refuses a login shaped like a
  // credential, so that person can never publish and the store throws instead of answering.
  it.fails("a publisher the decision contract accepts can publish", () => {
    const unit = propose();
    expect(store.publish(unit.id, { by: "glpat-dev", sub: "user_01A", approved_hash: approvalHash(unit) })).toEqual({
      published: true,
      state: "open",
    });
  });
});
