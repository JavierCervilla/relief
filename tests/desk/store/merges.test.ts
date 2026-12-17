/**
 * The desk's merges in the store (RELE-63): with `auto_merge` on, recording ACCEPTED queues the
 * submission's merge in the same transaction, and only ACCEPTED does. The judge's pass reads the
 * queue and settles each merge once with what the forge did; a merge that failed leaves the
 * submission ACCEPTED, and nothing writes over a settled merge.
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, seen, unitFixture } from "./helpers.js";

const PR = "https://github.com/javiercervilla/relief/pull/7";
const COMMIT = "d".repeat(40);
const BLOB = "f".repeat(40);
const MERGED = "a".repeat(40);
const REPRO = "tests/desk/lease.adversarial.test.ts";
const sha = (n: number): string => String(n).repeat(40).slice(0, 40);

const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const FIVE = (["J1", "J2", "J3", "J4", "J5"] as const).map((step) => ({ step, status: "pass" as const }));
const LATER = (["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }));
const PASSED: Judgement = { verdict: null, reason: null, steps: [...EARLY, ...LATER] };
const GREEN: Judgement = { verdict: null, reason: null, steps: [...FIVE, { step: "J6", status: "pending" }] };
const ACCEPTED: Judgement = { verdict: "ACCEPTED", reason: null, steps: [...FIVE, { step: "J6", status: "pass" }] };
const BREAK: Judgement = {
  verdict: "REJECTED",
  reason: "adversarial_break",
  steps: [...FIVE, { step: "J6", status: "fail", detail: "adversarial break" }],
};

let h: Harness;
let store: SqliteDeskStore;
let lease = "";
beforeEach(() => {
  h = new Harness();
  store = h.open();
  store.seed(unitFixture(1));
  lease = leaseId(next(store, "alice"));
});
afterEach(() => h.dispose());

/** A submission of head `n` with J1-J5 passed and one repro delivered: J6 can decide it. */
function delivered(n: number): string {
  const result = store.submit({ handle: "alice", idempotencyKey: `merge-${n}`, request: { lease_id: lease, pr_url: PR, head_sha: sha(n) } });
  if ("error" in result) throw new Error(result.error);
  const id = result.submission.id;
  store.recordJudgement(id, PASSED);
  store.recordVerdict(id, GREEN);
  const repros = [{ path: REPRO, test_id: "a > b", class: "regression" as const, claim: "it breaks" }];
  const delivery = { schema: "relevo.desk.repros/v1" as const, submission_id: id, head_sha: sha(n), repro_commit: COMMIT, repros };
  expect(store.deliverRepros({ adversary: "eve", delivery, blobs: { [REPRO]: BLOB }, kept: [] })).toBe("recorded");
  return id;
}

const repro = (id: string): string => store.pendingAdversarial().find((p) => p.id === id)?.delivery?.repros[0]?.id ?? "";

function mergeRow(id: string): Record<string, unknown> | undefined {
  const raw = new DatabaseSync(h.path, { readOnly: true });
  try {
    return raw.prepare("SELECT outcome, merge_sha, settled_at IS NOT NULL AS settled FROM merges WHERE submission_id = ?").get(id) as
      | Record<string, unknown>
      | undefined;
  } finally {
    raw.close();
  }
}

describe("queueing a merge", () => {
  it("ACCEPTED with queueMerge queues the submission's pull request at the judged head", () => {
    const id = delivered(1);
    store.recordAdversarial(id, ACCEPTED, [{ id: repro(id), status: "dropped" }], seen(store, id), true);
    // The unit's base travels with the merge: the forge merges only when it is on the default branch.
    expect(store.pendingMerges()).toEqual([{ id, prUrl: PR, headSha: sha(1), baseSha: unitFixture(1).base_sha }]);
    expect(mergeRow(id)).toEqual({ outcome: null, merge_sha: null, settled: 0 });
  });

  it("without queueMerge (auto_merge off) nothing is queued", () => {
    const id = delivered(1);
    store.recordAdversarial(id, ACCEPTED, [{ id: repro(id), status: "dropped" }], seen(store, id));
    expect(store.submission("alice", id)?.verdict).toBe("ACCEPTED");
    expect(store.pendingMerges()).toEqual([]);
    expect(mergeRow(id)).toBeUndefined();
  });

  it("a REJECTED is never queued, queueMerge or not", () => {
    const id = delivered(1);
    store.recordAdversarial(id, BREAK, [{ id: repro(id), status: "kept" }], seen(store, id), true);
    expect(store.submission("alice", id)?.verdict).toBe("REJECTED");
    expect(mergeRow(id)).toBeUndefined();
    expect(store.pendingMerges()).toEqual([]);
  });

  it("an ACCEPTED the store does not write (the pass read a stale state) queues nothing", () => {
    const id = delivered(1);
    const stale = { ...seen(store, id), j6Since: 1 };
    store.recordAdversarial(id, ACCEPTED, [], stale, true);
    expect(store.submission("alice", id)?.verdict).toBeNull();
    expect(store.pendingMerges()).toEqual([]);
  });
});

describe("settling a merge", () => {
  function queued(): string {
    const id = delivered(1);
    store.recordAdversarial(id, ACCEPTED, [{ id: repro(id), status: "dropped" }], seen(store, id), true);
    return id;
  }

  it("merged keeps the merge commit and leaves the queue", () => {
    const id = queued();
    store.recordMerge(id, { merged: true, sha: MERGED });
    expect(store.pendingMerges()).toEqual([]);
    expect(mergeRow(id)).toEqual({ outcome: "merged", merge_sha: MERGED, settled: 1 });
  });

  it.each(["head_moved", "not_mergeable", "wrong_base", "forbidden"] as const)("%s leaves the submission ACCEPTED and the queue", (reason) => {
    const id = queued();
    store.recordMerge(id, { merged: false, reason });
    expect(store.pendingMerges()).toEqual([]);
    expect(mergeRow(id)).toEqual({ outcome: reason, merge_sha: null, settled: 1 });
    expect(store.submission("alice", id)?.verdict).toBe("ACCEPTED");
  });

  it("a settled merge is written once: a second outcome changes nothing", () => {
    const id = queued();
    store.recordMerge(id, { merged: false, reason: "head_moved" });
    store.recordMerge(id, { merged: true, sha: MERGED });
    expect(mergeRow(id)).toEqual({ outcome: "head_moved", merge_sha: null, settled: 1 });
  });

  it("an outcome for a submission that was never queued writes nothing", () => {
    const id = delivered(1);
    store.recordMerge(id, { merged: true, sha: MERGED });
    expect(mergeRow(id)).toBeUndefined();
  });

  it("a merge commit that is not a commit id, or a reason outside the list, throws and writes nothing", () => {
    const id = queued();
    expect(() => store.recordMerge(id, { merged: true, sha: "main" })).toThrow();
    expect(() => store.recordMerge(id, { merged: false, reason: "later" } as never)).toThrow();
    expect(mergeRow(id)).toEqual({ outcome: null, merge_sha: null, settled: 0 });
  });
});
