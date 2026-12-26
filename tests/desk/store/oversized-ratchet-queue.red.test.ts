/**
 * Red test of a Relevo desk unit, from the follow-up of RELE-13: the adversary's queue carries at
 * most MAX_KEPT_REPROS ratchet repros per submission. One unit with more makes the whole answer
 * break its own schema, so the route answers 500 and no submission gets its adversarial pass.
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AdversarialPendingSchema, MAX_KEPT_REPROS } from "../../../src/desk/protocol.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, unitFixture } from "./helpers.js";

const passed = (...steps: ReadonlyArray<"J1" | "J2" | "J3" | "J4" | "J5">) => steps.map((step) => ({ step, status: "pass" as const }));
const pending = (...steps: ReadonlyArray<"J4" | "J5" | "J6">) => steps.map((step) => ({ step, status: "pending" as const }));
const EARLY: Judgement = { verdict: null, reason: null, steps: [...passed("J1", "J2", "J3"), ...pending("J4", "J5", "J6")] };
const GREEN: Judgement = { verdict: null, reason: null, steps: [...passed("J1", "J2", "J3", "J4", "J5"), ...pending("J6")] };

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

/** `handle` leases unit `n`, submits it, and the submission waits for J6. Returns its id. */
function waitingForJ6(n: number, handle: string): string {
  store.seed(unitFixture(n));
  const pr_url = `https://github.com/javiercervilla/relief/pull/${String(n)}`;
  const request = { lease_id: leaseId(next(store, handle)), pr_url, head_sha: String(n).repeat(40) };
  const sent = store.submit({ handle, idempotencyKey: `submit-${String(n)}`, request });
  if ("error" in sent) throw new Error(sent.error);
  store.recordJudgement(sent.submission.id, EARLY);
  store.recordVerdict(sent.submission.id, GREEN);
  return sent.submission.id;
}

/** `count` more repros in the ratchet of the submission's unit, numbered from `from`. */
function keep(submission: string, unit: string, from: number, count: number): void {
  const db = new DatabaseSync(h.path);
  const insert = db.prepare(
    `INSERT INTO repros (id, unit_id, submission_id, path, test_id, class, claim, blob_id, status)
     VALUES (?, ?, ?, ?, 'a > b', 'regression', 'it breaks', ?, 'kept')`,
  );
  for (let i = from; i < from + count; i += 1) {
    insert.run(`R-${String(i).padStart(32, "0")}`, unit, submission, `tests/desk/kept-${String(i)}.test.ts`, "f".repeat(40));
  }
  db.close();
}

/** The units in the queue, and whether the answer fits the schema the route sends it with. */
function queue(): { units: string[]; valid: boolean } {
  const answer = store.adversarialPending("eve");
  return { units: answer.pending.map((p) => p.unit_id), valid: AdversarialPendingSchema.safeParse(answer).success };
}

describe("the adversary's queue and a ratchet over its limit", () => {
  it("leaves out only the submission whose ratchet does not fit", () => {
    const big = waitingForJ6(1, "alice");
    waitingForJ6(2, "bob");
    keep(big, "U-relief-0001", 0, MAX_KEPT_REPROS);
    const full = queue();
    keep(big, "U-relief-0001", MAX_KEPT_REPROS, 1);
    expect({ full, over: queue() }).toEqual({
      full: { units: ["U-relief-0001", "U-relief-0002"], valid: true },
      over: { units: ["U-relief-0002"], valid: true },
    });
  });
});
