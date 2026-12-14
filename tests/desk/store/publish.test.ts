import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { approvalHash } from "../../../src/desk/approval-hash.js";
import type { UnitDraft } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { UnitSchema, type Unit } from "../../../src/desk/unit.js";
import { Harness, leaseId, next, unitFixture, whyNone } from "./helpers.js";

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"] as const;

function draft(deps: string[] = []): UnitDraft {
  const unit: Record<string, unknown> = { ...unitFixture(1), deps };
  for (const key of OWNED_BY_STORE) delete unit[key];
  return unit as UnitDraft;
}

function propose(deps: string[] = []): Unit {
  const result = store.propose(draft(deps), 5);
  if ("error" in result) throw new Error(result.error);
  return result.unit;
}

/** Who publishes: a person of the desk's people list, with the hash they saw. */
const approval = (hash: string) => ({ by: "Maintainer", sub: "user_01A", approved_hash: hash });

/** Stands in for the merge step that does not exist yet (RELE-11+): flips a unit to merged. */
function markMerged(id: string): void {
  const db = new DatabaseSync(h.path);
  db.prepare("UPDATE units SET state = 'merged', body = json_set(body, '$.state', 'merged') WHERE id = ?").run(id);
  db.close();
}

describe("propose — the store's half of intake", () => {
  it("a new unit is proposed, unapproved, with no attempts and the level's credit", () => {
    const unit = propose();
    expect(unit).toMatchObject({ id: "U-relief-0001", state: "proposed", approval: null, failed_attempts: [] });
    expect(UnitSchema.parse(store.unit(unit.id))).toEqual(unit);
  });

  it("numbers continue after the highest id of the repo, seeded ones included", () => {
    store.seed(unitFixture(41));
    expect(propose().id).toBe("U-relief-0042");
  });

  it("refuses once the proposer holds maxPending proposed units of the repo, inside the transaction (I11)", () => {
    for (let i = 0; i < 2; i++) propose();
    const handle = draft().proposed_by.handle;
    expect(store.propose(draft(), 2)).toEqual({ error: "queue_full" });
    expect(store.pendingProposals("JavierCervilla/Relief", handle.toUpperCase())).toBe(2);
  });

  it("counts the queue per proposer: another proposer still proposes (I11, RELE-52)", () => {
    for (let i = 0; i < 2; i++) propose();
    const other = { ...draft(), proposed_by: { ...draft().proposed_by, handle: "Arch-Bot" } };
    const result = store.propose(other, 2);
    if ("error" in result) throw new Error(result.error);
    expect(store.pendingProposals("javiercervilla/relief", "arch-bot")).toBe(1);
    expect(store.propose(other, 1)).toEqual({ error: "queue_full" });
  });

  it("an invalid draft is refused with the path of the problem, nothing stored", () => {
    const bad = { ...draft(), allowed_paths: [] };
    expect(store.propose(bad, 5)).toEqual({ error: "invalid_unit", detail: "allowed_paths: too_small" });
    expect(store.pendingProposals("javiercervilla/relief", bad.proposed_by.handle)).toBe(0);
  });
});

describe("publish — I1/I2: only the current hash publishes", () => {
  it("with an old hash it does not publish and says so", () => {
    const unit = propose();
    const stale = approvalHash({ ...unit, spec: { ...unit.spec, summary: "What the human saw before." } });
    expect(store.publish(unit.id, approval(stale))).toEqual({ error: "hash_mismatch" });
    expect(store.unit(unit.id)).toMatchObject({ state: "proposed", approval: null });
    expect(whyNone(next(store, "alice"))).toBe("no_units");
  });

  it("with the current hash it publishes to open, and next offers it", () => {
    const unit = propose();
    expect(store.publish(unit.id, approval(approvalHash(unit)))).toEqual({ published: true, state: "open" });
    expect(UnitSchema.parse(store.unit(unit.id)).approval?.approved_hash).toBe(approvalHash(unit));
    expect(next(store, "alice").lease?.unit_id).toBe(unit.id);
  });

  it("refuses a unit not proposed and an unknown unit", () => {
    const unit = propose();
    store.publish(unit.id, approval(approvalHash(unit)));
    expect(store.publish(unit.id, approval(approvalHash(unit)))).toEqual({ error: "not_proposed" });
    expect(store.publish("U-relief-0999", approval(approvalHash(unit)))).toEqual({ error: "not_found" });
  });

  it("with unmerged deps it stays approved, offered to nobody, and opens once they merge", () => {
    const dep = propose();
    const unit = propose([dep.id]);
    expect(store.publish(unit.id, approval(approvalHash(unit)))).toEqual({ published: true, state: "approved" });
    expect(whyNone(next(store, "alice"))).toBe("no_units");
    markMerged(dep.id);
    expect(next(store, "alice").lease?.unit_id).toBe(unit.id);
    expect(store.unit(unit.id)?.state).toBe("leased");
  });

  it("next never hands out a proposed or an approved unit", () => {
    const blocker = propose();
    const waiting = propose([blocker.id]);
    store.publish(waiting.id, approval(approvalHash(waiting)));
    expect(["proposed", "approved"]).toEqual([blocker, waiting].map((u) => store.unit(u.id)?.state));
    for (const handle of ["alice", "bob"]) expect(whyNone(next(store, handle))).toBe("no_units");
  });

  it("after an I12 release the unit needs a new decision, with a new id", () => {
    const unit = propose();
    expect(store.publish(unit.id, approval(approvalHash(unit)))).toEqual({ published: true, state: "open" });
    const first = store.unit(unit.id)?.approval?.decision_ref;
    const lease = leaseId(next(store, "alice"));
    expect(store.release("alice", { lease_id: lease, reason: "test_wrong" })).toEqual({ released: true });
    expect(store.unit(unit.id)).toMatchObject({ state: "proposed", approval: null });
    expect(whyNone(next(store, "bob"))).toBe("no_units");
    expect(store.publish(unit.id, approval(approvalHash(unit)))).toEqual({ published: true, state: "open" });
    expect(store.unit(unit.id)?.approval?.decision_ref).not.toBe(first);
  });

  it("one hash cannot publish two proposals of the same commit (the id is in the hash)", () => {
    const first = propose();
    const second = propose();
    expect(approvalHash(second)).not.toBe(approvalHash(first));
    expect(store.publish(second.id, approval(approvalHash(first)))).toEqual({ error: "hash_mismatch" });
  });
});
