/**
 * Disputes in the store (RELE-30): the list with the runs J6 kept, and a person's decision on one,
 * which moves the repro and writes the decision in one transaction, and writes nothing when refused.
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DisputePageSchema, MAX_DISPUTES_PAGE } from "../../../src/desk/dispute-protocol.js";
import { decodeCursor } from "../../../src/desk/store/decision-ops.js";
import { REPRO_ID_PATTERN } from "../../../src/desk/store/dispute-ops.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { ALICE, disputeOn, GREEN, MOVED, PASSED, RUNS, sha } from "./dispute-fixtures.js";
import { Harness, seen } from "./helpers.js";

const PR_101 = "https://github.com/javiercervilla/relief/pull/101";

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

const page = (cursor?: string) => {
  const after = cursor === undefined ? undefined : (decodeCursor(cursor, REPRO_ID_PATTERN) ?? undefined);
  return DisputePageSchema.parse(store.disputes({ cursor: after }));
};
const raw = () => new DatabaseSync(h.path);
function row(sql: string, ...args: string[]): unknown {
  const db = raw();
  try {
    return db.prepare(sql).get(...args);
  } finally {
    db.close();
  }
}

describe("disputes: the list", () => {
  it("lists each disputed repro with its unit, submission, class, claim, runs and disputed_at", () => {
    const d = disputeOn(store, 1);
    const [dispute] = page().disputes;
    expect(dispute).toEqual({
      repro_id: d.repros[0],
      unit_id: "U-relief-0001",
      submission_id: d.submission,
      path: "tests/x0.adversarial.test.ts",
      test_id: "a > b",
      class: "regression",
      claim: "it breaks tests/x0.adversarial.test.ts",
      runs: RUNS,
      disputed_at: h.clock.now().toISOString(),
    });
  });

  it("oldest first; a dispute of a file before v8 has no runs", () => {
    const first = disputeOn(store, 1);
    h.clock.advance(5);
    disputeOn(store, 2);
    const db = raw();
    db.prepare("UPDATE repros SET runs = NULL WHERE id = ?").run(first.repros[0] ?? "");
    db.close();
    expect(page().disputes.map((d) => [d.unit_id, d.runs.length])).toEqual([
      ["U-relief-0001", 0],
      ["U-relief-0002", 6],
    ]);
  });

  it("pages 50 at a time, ties of a millisecond broken by id, and the last page has no cursor", () => {
    disputeOn(store, 1, "agent1", 10);
    disputeOn(store, 2, "agent2", 10);
    disputeOn(store, 3, "agent3", 10);
    disputeOn(store, 4, "agent4", 10);
    disputeOn(store, 5, "agent5", 10);
    disputeOn(store, 6, "agent6", 1);
    const one = page();
    expect(one.disputes).toHaveLength(MAX_DISPUTES_PAGE);
    expect(one.next_cursor).not.toBeNull();
    const two = page(one.next_cursor ?? "");
    expect(two.disputes).toHaveLength(1);
    expect(two.next_cursor).toBeNull();
    const ids = [...one.disputes, ...two.disputes].map((d) => d.repro_id);
    expect(new Set(ids).size).toBe(51);
    expect(ids.slice(0, 50)).toEqual([...ids.slice(0, 50)].sort());
  });

  it("a decided dispute leaves the list", () => {
    const d = disputeOn(store, 1);
    store.decideRepro(d.repros[0] ?? "", { kind: "dismiss", ...ALICE });
    expect(page().disputes).toEqual([]);
  });
});

describe("disputes: a person decides", () => {
  it("sustain: the repro is kept, joins the unit's ratchet, and the decision is written with it", () => {
    const d = disputeOn(store, 1);
    const repro = d.repros[0] ?? "";
    h.clock.advance(3);
    const result = store.decideRepro(repro, { kind: "sustain", ...ALICE, note: "the base was red for another reason" });
    expect(result).toMatchObject({ decided: true, status: "kept" });
    const [decision] = store.decisions({}).decisions;
    expect(decision).toMatchObject({
      kind: "sustain",
      unit_id: "U-relief-0001",
      repro_id: repro,
      by: "alice",
      sub: ALICE.sub,
      note: "the base was red for another reason",
      reason: null,
      approved_hash: null,
      at: h.clock.now().toISOString(),
    });
    expect("decided" in result && result.decision_id).toBe(decision?.id);
    expect(store.adversarialTarget(d.submission)?.kept.map((k) => k.id)).toEqual([repro]);
  });

  it("dismiss: the repro is dismissed, stays out of the ratchet, and the decision is written", () => {
    const d = disputeOn(store, 1);
    const repro = d.repros[0] ?? "";
    expect(store.decideRepro(repro, { kind: "dismiss", ...ALICE })).toMatchObject({ decided: true, status: "dismissed" });
    expect(row("SELECT status FROM repros WHERE id = ?", repro)).toEqual({ status: "dismissed" });
    expect(store.adversarialTarget(d.submission)?.kept).toEqual([]);
    expect(store.decisions({}).decisions.map((x) => [x.kind, x.repro_id, x.note])).toEqual([["dismiss", repro, null]]);
  });

  it("a decided dispute is 409 already_decided with its D-, and writes nothing", () => {
    const d = disputeOn(store, 1);
    const repro = d.repros[0] ?? "";
    const first = store.decideRepro(repro, { kind: "sustain", ...ALICE });
    const id = "decided" in first ? first.decision_id : "";
    for (const kind of ["sustain", "dismiss"] as const) {
      expect(store.decideRepro(repro, { kind, ...ALICE })).toEqual({ error: "already_decided", decision_id: id });
    }
    expect(store.decisions({}).decisions).toHaveLength(1);
    expect(row("SELECT status FROM repros WHERE id = ?", repro)).toEqual({ status: "kept" });
  });

  it("an unknown repro, or one J6 never disputed, is not_found and writes nothing", () => {
    const d = disputeOn(store, 1);
    expect(store.decideRepro(`R-${"0".repeat(32)}`, { kind: "sustain", ...ALICE })).toEqual({ error: "not_found" });
    for (const status of ["pending", "dropped", "kept"]) {
      const db = raw();
      db.prepare("UPDATE repros SET status = ? WHERE id = ?").run(status, d.repros[0] ?? "");
      db.close();
      expect(store.decideRepro(d.repros[0] ?? "", { kind: "dismiss", ...ALICE })).toEqual({ error: "not_found" });
    }
    expect(store.decisions({}).decisions).toEqual([]);
  });

  it("a body the decision record would refuse throws before anything is written", () => {
    const d = disputeOn(store, 1);
    const repro = d.repros[0] ?? "";
    expect(() => store.decideRepro(repro, { kind: "publish" as never, ...ALICE })).toThrow();
    expect(() => store.decideRepro(repro, { kind: "sustain", by: "not a handle", sub: ALICE.sub })).toThrow();
    expect(() => store.decideRepro("R-1", { kind: "sustain", ...ALICE })).toThrow();
    expect(store.decisions({}).decisions).toEqual([]);
    expect(row("SELECT status FROM repros WHERE id = ?", repro)).toEqual({ status: "disputed" });
  });

  it("the last open dispute decided restarts J6's clock; one still open leaves it", () => {
    const d = disputeOn(store, 1, "agent1", 2);
    const since = () => store.pendingAdversarial()[0]?.j6Since;
    const before = since();
    h.clock.advance(300);
    store.decideRepro(d.repros[0] ?? "", { kind: "dismiss", ...ALICE });
    expect(since()).toBe(before);
    h.clock.advance(1);
    store.decideRepro(d.repros[1] ?? "", { kind: "dismiss", ...ALICE });
    expect(since()).toBe(h.clock.now().getTime());
  });

  it("a dispute whose submission already ended (a new head, I8) is still decided: on record and in the ratchet", () => {
    const d = disputeOn(store, 1);
    store.recordAdversarial(d.submission, MOVED, [], seen(store, d.submission));
    expect(store.submission("agent1", d.submission)?.reason).toBe("lease_invalid");
    const ended = row("SELECT j6_since FROM submissions WHERE id = ?", d.submission);
    h.clock.advance(10);
    expect(page().disputes).toHaveLength(1);
    const result = store.decideRepro(d.repros[0] ?? "", { kind: "sustain", ...ALICE });
    expect(result).toMatchObject({ decided: true, status: "kept" });
    expect(store.submission("agent1", d.submission)?.verdict).toBe("REJECTED");
    expect(row("SELECT j6_since FROM submissions WHERE id = ?", d.submission)).toEqual(ended);
    const again = store.submit({ handle: "agent1", idempotencyKey: "i8-again", request: { lease_id: d.lease, pr_url: PR_101, head_sha: sha(2) } });
    if ("error" in again) throw new Error(again.error);
    store.recordJudgement(again.submission.id, PASSED);
    store.recordVerdict(again.submission.id, GREEN);
    expect(store.adversarialTarget(again.submission.id)?.kept.map((k) => k.id)).toEqual([d.repros[0]]);
  });
});

describe("a J6 judgement is written only on the reading it was computed from (verificador, round 1)", () => {
  const LOST: Judgement = {
    verdict: "FAULT",
    reason: "runner_lost",
    steps: [...(["J1", "J2", "J3", "J4", "J5"] as const).map((step) => ({ step, status: "pass" as const })), { step: "J6", status: "fail", detail: "late" }],
  };

  it("a reading taken before a person decided the last dispute writes nothing; a fresh one does", () => {
    const d = disputeOn(store, 1);
    const stale = seen(store, d.submission);
    h.clock.advance(200);
    store.decideRepro(d.repros[0] ?? "", { kind: "dismiss", ...ALICE });
    store.recordAdversarial(d.submission, LOST, [], stale);
    expect(store.submission("agent1", d.submission)?.verdict).toBeNull();
    store.recordAdversarial(d.submission, LOST, [], seen(store, d.submission));
    expect(store.submission("agent1", d.submission)?.verdict).toBe("FAULT");
  });

  it("the same repro statuses on another J6 clock than read writes nothing", () => {
    const d = disputeOn(store, 1);
    const fresh = seen(store, d.submission);
    store.recordAdversarial(d.submission, MOVED, [], { ...fresh, j6Since: fresh.j6Since - 1 });
    expect(store.submission("agent1", d.submission)?.verdict).toBeNull();
    store.recordAdversarial(d.submission, MOVED, [], fresh);
    expect(store.submission("agent1", d.submission)?.verdict).toBe("REJECTED");
  });

  it("the same J6 clock with a repro in another status than read writes nothing", () => {
    const d = disputeOn(store, 1, "agent1", 2);
    const stale = seen(store, d.submission);
    store.decideRepro(d.repros[0] ?? "", { kind: "sustain", ...ALICE });
    expect(seen(store, d.submission).j6Since).toBe(stale.j6Since);
    store.recordAdversarial(d.submission, MOVED, [], stale);
    expect(store.submission("agent1", d.submission)?.verdict).toBeNull();
  });
});

describe("a sustain binds the deliveries after it, never one already checked (RELE-30, A3)", () => {
  it("a delivery made before the sustain keeps its ratchet; one made after must carry the sustained repro", () => {
    const d = disputeOn(store, 1);
    store.recordAdversarial(d.submission, MOVED, [], seen(store, d.submission));
    const second = store.submit({ handle: "agent1", idempotencyKey: "a3-second", request: { lease_id: d.lease, pr_url: PR_101, head_sha: sha(2) } });
    if ("error" in second) throw new Error(second.error);
    store.recordJudgement(second.submission.id, PASSED);
    store.recordVerdict(second.submission.id, GREEN);
    const deliver = (id: string, n: number, kept: ReturnType<typeof store.adversarialTarget>) =>
      store.deliverRepros({
        adversary: "eve",
        delivery: { schema: "relevo.desk.repros/v1", submission_id: id, head_sha: sha(n), repro_commit: "e".repeat(40), repros: [] },
        blobs: {},
        kept: kept?.kept ?? [],
      });
    expect(deliver(second.submission.id, 2, store.adversarialTarget(second.submission.id))).toBe("recorded");
    store.decideRepro(d.repros[0] ?? "", { kind: "sustain", ...ALICE });
    expect(store.pendingAdversarial().find((p) => p.id === second.submission.id)?.kept).toEqual([]);
    const third = store.submit({ handle: "agent1", idempotencyKey: "a3-third", request: { lease_id: d.lease, pr_url: PR_101, head_sha: sha(3) } });
    if ("error" in third) throw new Error(third.error);
    store.recordJudgement(third.submission.id, PASSED);
    store.recordVerdict(third.submission.id, GREEN);
    const target = store.adversarialTarget(third.submission.id);
    expect(target?.kept.map((k) => k.id)).toEqual([d.repros[0]]);
    expect(deliver(third.submission.id, 3, null)).toEqual({ error: "ratchet_changed" });
    expect(deliver(third.submission.id, 3, target)).toBe("recorded");
    expect(store.pendingAdversarial().find((p) => p.id === third.submission.id)?.kept.map((k) => k.id)).toEqual([d.repros[0]]);
  });
});

describe("the inbox's disputes carry the claim", () => {
  it("as the adversary wrote it", () => {
    disputeOn(store, 1);
    expect(store.inbox().disputes.oldest.map((x) => x.claim)).toEqual(["it breaks tests/x0.adversarial.test.ts"]);
  });
});
