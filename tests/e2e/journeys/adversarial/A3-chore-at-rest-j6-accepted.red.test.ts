/**
 * Red test of a Relevo desk unit. It was an open `it.fails` finding in `tests/e2e/journeys/adversarial/A3-chore-lane-at-rest.adversarial-r2.test.ts`,
 * taken out of main so the desk could take it as a unit; it passes the day the fix lands, and then
 * stays as a gate.
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { accepted } from "../../../../src/desk/judge/judge.js";
import { REPRO_DELIVERY_SCHEMA } from "../../../../src/desk/protocol.js";
import { readingOf, type Judgement } from "../../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../../src/desk/store/sqlite-store.js";
import { choreOf } from "../../../desk/chore-fixtures.js";
import { Harness, leaseId, next, unitFixture } from "../../../desk/store/helpers.js";

type Name = "J1" | "J2" | "J3" | "J4" | "J5" | "J6";
type Status = "pass" | "pending" | "not_applicable" | "skipped";
const step = (name: Name, status: Status) => ({ step: name, status });
const EARLY = [step("J1", "pass"), step("J2", "pass"), step("J3", "pass")];
const CHORE_JUDGING: Judgement = {
  verdict: null,
  reason: null,
  steps: [...EARLY, step("J4", "not_applicable"), step("J5", "pending"), step("J6", "not_applicable")],
};
const CHORE_GREEN = [...EARLY, step("J4", "not_applicable"), step("J5", "pass"), step("J6", "not_applicable")];
const PR = "https://github.com/javiercervilla/relief/pull/7";
const HEAD = "1".repeat(40);

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

function submitted(handle: string, key: string): string {
  const lease = leaseId(next(store, handle));
  const result = store.submit({ handle, idempotencyKey: key, request: { lease_id: lease, pr_url: PR, head_sha: HEAD } });
  if ("error" in result) throw new Error(result.error);
  return result.submission.id;
}

/**
 * A chore whose green J5 with no verdict is already in the store file: a row the write rule never
 * saw (written by a desk before RELE-84, or by hand). The store is not migrated for it.
 */
function choreAtRestInJ6(): string {
  store.seed(choreOf(unitFixture(1)));
  const id = submitted("alice", "chore-at-rest");
  store.recordJudgement(id, CHORE_JUDGING);
  const raw = new DatabaseSync(h.path);
  try {
    const now = h.clock.now().getTime();
    raw.prepare("UPDATE submissions SET steps = ?, j6_since = ? WHERE id = ?").run(JSON.stringify(CHORE_GREEN), now, id);
  } finally {
    raw.close();
  }
  return id;
}

describe("A3: a chore already waiting for J6 in the store file (rows at rest)", () => {

  it("hardening: J6's ACCEPTED on a chore at rest keeps the chore lane (J4 and J6 not_applicable)", () => {
    const id = choreAtRestInJ6();
    const delivery = { schema: REPRO_DELIVERY_SCHEMA as typeof REPRO_DELIVERY_SCHEMA, submission_id: id, head_sha: HEAD, repro_commit: null, repros: [] };
    expect(store.deliverRepros({ adversary: "bob", delivery, blobs: {} })).toBe("recorded");
    const waiting = store.pendingAdversarial().find((p) => p.id === id);
    if (waiting === undefined) throw new Error("the chore is not in the J6 queue");
    // What adversarialStep records on a delivery with no repro_commit: J1-J6 all pass.
    const j6 = accepted([...EARLY, step("J4", "pass"), step("J5", "pass"), step("J6", "pass")]);
    try {
      store.recordAdversarial(id, j6, [], readingOf(waiting), true);
    } catch {
      // Refusing the write keeps the promise too.
    }
    const stored = store.submission("alice", id);
    // A chore's ACCEPTED claiming its red test (J4) and the adversary (J6) ran, with an `unreviewed`
    // that leaves out what a person must still read, and a merge queued without that person.
    expect(stored?.steps.find((s) => s.step === "J4")?.status).not.toBe("pass");
    expect(store.pendingMerges().map((m) => m.id)).not.toContain(id);
  });
});

