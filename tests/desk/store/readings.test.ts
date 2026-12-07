/**
 * What people read (RELE-39): the unit list (newest `state_since` first, 50 a page, a stable
 * `(state_since, id)` cursor), the inbox (four queues, their counts and the five that waited longest)
 * and a unit's submissions (newest first).
 */

import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { InboxSchema, UnitPageSchema, UnitSubmissionsSchema } from "../../../src/desk/readings.js";
import { decodeCursor } from "../../../src/desk/store/decision-ops.js";
import type { DeliverInput, Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { UNIT_ID_PATTERN } from "../../../src/desk/store/unit-list-ops.js";
import type { Unit } from "../../../src/desk/unit.js";
import { Harness, leaseId, next, seen, unitFixture } from "./helpers.js";

const PR = "https://github.com/javiercervilla/relief/pull/7";
const sha = (n: number): string => String(n).repeat(40).slice(0, 40);
const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const FIVE = [...EARLY, { step: "J4" as const, status: "pass" as const }, { step: "J5" as const, status: "pass" as const }];
const PASSED: Judgement = { verdict: null, reason: null, steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))] };
const GREEN: Judgement = { verdict: null, reason: null, steps: [...FIVE, { step: "J6", status: "pending" }] };
const DISPUTE: Judgement = { verdict: null, reason: null, steps: [...FIVE, { step: "J6", status: "pending", detail: "disputed" }] };
const REJECTED: Judgement = {
  verdict: "REJECTED",
  reason: "red_still_red",
  steps: [...EARLY, { step: "J4", status: "fail", detail: "x" }, { step: "J5", status: "skipped" }, { step: "J6", status: "skipped" }],
};

let h: Harness;
let store: SqliteDeskStore;
beforeEach(() => {
  h = new Harness();
  store = h.open();
});
afterEach(() => h.dispose());

/** Seeds units `from`..`to` in `state`, one minute apart; returns their ids, oldest first. */
function seed(from: number, to: number, state: Unit["state"] = "open", repo?: string): string[] {
  const ids: string[] = [];
  for (let n = from; n <= to; n++) {
    const unit = unitFixture(n);
    const proposed = state === "proposed" ? { approval: null } : {};
    store.seed({ ...unit, ...proposed, state, ...(repo === undefined ? {} : { repo }) });
    ids.push(unit.id);
    h.clock.advance(1);
  }
  return ids;
}

const page = (query: Parameters<SqliteDeskStore["units"]>[0] = {}) => UnitPageSchema.parse(store.units(query));

describe("units — the list", () => {
  it("lists a summary of each unit, newest state_since first", () => {
    seed(1, 3);
    const units = page().units;
    expect(units.map((u) => u.id)).toEqual(["U-relief-0003", "U-relief-0002", "U-relief-0001"]);
    expect(units[0]).toEqual({
      id: "U-relief-0003",
      summary: unitFixture(3).spec.summary,
      repo: "javiercervilla/relief",
      level: "solid",
      kind: "fix",
      state: "open",
      proposed_at: "2026-12-01T10:02:00.000Z",
      state_since: "2026-12-01T10:02:00.000Z",
    });
  });

  it("a unit that moves goes to the top", () => {
    seed(1, 3);
    leaseId(next(store, "alice"));
    expect(page().units.map((u) => u.id)[0]).toBe("U-relief-0001");
  });

  it("50 a page, and the cursor walks every unit once, ties of state_since broken by id", () => {
    seed(1, 60);
    // Twenty more in the same millisecond: only the id orders them.
    for (let n = 61; n <= 80; n++) store.seed(unitFixture(n));
    const first = page();
    expect(first.units).toHaveLength(50);
    expect(first.next_cursor).not.toBeNull();
    const cursor = decodeCursor(first.next_cursor ?? "", UNIT_ID_PATTERN);
    expect(cursor?.id).toBe(first.units.at(-1)?.id);
    const second = page({ cursor: cursor ?? undefined });
    expect(second.units).toHaveLength(30);
    expect(second.next_cursor).toBeNull();
    const all = [...first.units, ...second.units].map((u) => u.id);
    expect(new Set(all).size).toBe(80);
    expect(all.slice(0, 20)).toEqual([...all.slice(0, 20)].sort().reverse());
  });

  it("exactly 50 units make one page with no cursor", () => {
    seed(1, 50);
    expect(page()).toMatchObject({ next_cursor: null });
    expect(page().units).toHaveLength(50);
  });

  it("filters by state and by repo (case-insensitive), together", () => {
    seed(1, 2, "open");
    seed(3, 4, "needs_review");
    seed(5, 5, "needs_review", "someone/else");
    expect(page({ state: "needs_review" }).units.map((u) => u.id)).toEqual(["U-relief-0005", "U-relief-0004", "U-relief-0003"]);
    expect(page({ repo: "Someone/Else" }).units.map((u) => u.id)).toEqual(["U-relief-0005"]);
    expect(page({ state: "open", repo: "javiercervilla/relief" }).units.map((u) => u.id)).toEqual(["U-relief-0002", "U-relief-0001"]);
  });
});

let keys = 0;
function submitted(lease: string, n: number, handle = "alice", pr = PR): string {
  keys += 1;
  const result = store.submit({ handle, idempotencyKey: `rd-${keys}`, request: { lease_id: lease, pr_url: pr, head_sha: sha(n) } });
  if ("error" in result) throw new Error(result.error);
  return result.submission.id;
}

/** A submission on unit `n` that waits for a person: one disputed repro. */
function disputed(n: number): void {
  store.seed(unitFixture(n));
  const lease = leaseId(next(store, `agent${n}`));
  const id = submitted(lease, 1, `agent${n}`, `https://github.com/javiercervilla/relief/pull/${100 + n}`);
  store.recordJudgement(id, PASSED);
  store.recordVerdict(id, GREEN);
  const delivery: DeliverInput = {
    adversary: "eve",
    delivery: {
      schema: "relevo.desk.repros/v1",
      submission_id: id,
      head_sha: sha(1),
      repro_commit: "d".repeat(40),
      repros: [{ path: "tests/x.adversarial.test.ts", test_id: "a > b", class: "regression", claim: "breaks" }],
    },
    blobs: { "tests/x.adversarial.test.ts": "f".repeat(40) },
    kept: [],
  };
  expect(store.deliverRepros(delivery)).toBe("recorded");
  const repro = store.pendingAdversarial().find((p) => p.id === id)?.delivery?.repros[0];
  store.recordAdversarial(id, DISPUTE, [{ id: repro?.id ?? "", status: "disputed" }], seen(store, id));
  h.clock.advance(1);
}

describe("inbox — the four queues", () => {
  it("counts each queue and lists its five oldest, longest waiting first", () => {
    seed(1, 7, "proposed");
    seed(11, 12, "needs_review");
    seed(21, 21, "accepted");
    const inbox = InboxSchema.parse(store.inbox());
    expect(inbox.proposed.count).toBe(7);
    expect(inbox.proposed.oldest.map((u) => u.id)).toEqual(["U-relief-0001", "U-relief-0002", "U-relief-0003", "U-relief-0004", "U-relief-0005"]);
    expect(inbox.needs_review).toMatchObject({ count: 2 });
    expect(inbox.needs_review.oldest.map((u) => u.id)).toEqual(["U-relief-0011", "U-relief-0012"]);
    expect(inbox.in_progress).toEqual({ count: 0, oldest: [] });
    expect(inbox.disputes).toEqual({ count: 0, oldest: [] });
  });

  it("in progress holds leased and submitted units", () => {
    seed(1, 3);
    const first = leaseId(next(store, "alice"));
    h.clock.advance(1);
    leaseId(next(store, "bob"));
    h.clock.advance(1);
    submitted(first, 1);
    const inbox = InboxSchema.parse(store.inbox());
    expect(inbox.in_progress.count).toBe(2);
    expect(inbox.in_progress.oldest.map((u) => [u.id, u.state])).toEqual([
      ["U-relief-0002", "leased"],
      ["U-relief-0001", "submitted"],
    ]);
  });

  it("disputes are the disputed repros, oldest first; a decided one is not counted", () => {
    disputed(1);
    disputed(2);
    disputed(3);
    // RELE-30 decides disputes; until then a decided one is set by hand.
    const raw = new DatabaseSync(h.path);
    raw.prepare("UPDATE repros SET status = 'dismissed' WHERE unit_id = ?").run("U-relief-0003");
    raw.close();
    const inbox = InboxSchema.parse(store.inbox());
    expect(inbox.disputes.count).toBe(2);
    expect(inbox.disputes.oldest.map((d) => [d.unit_id, d.class, d.test_id])).toEqual([
      ["U-relief-0001", "regression", "a > b"],
      ["U-relief-0002", "regression", "a > b"],
    ]);
    expect(inbox.disputes.oldest[0]?.disputed_at).toBe("2026-12-01T10:00:00.000Z");
  });
});

describe("unitSubmissions — a unit's submissions", () => {
  it("lists them newest first, with their verdicts; null for an unknown unit", () => {
    store.seed(unitFixture(1));
    const lease = leaseId(next(store, "alice"));
    const first = submitted(lease, 1);
    store.recordJudgement(first, REJECTED);
    h.clock.advance(1);
    const second = submitted(lease, 2);
    const list = UnitSubmissionsSchema.parse(store.unitSubmissions("U-relief-0001"));
    expect(list.unit_id).toBe("U-relief-0001");
    expect(list.more).toBe(false);
    expect(list.submissions.map((s) => [s.id, s.verdict, s.reason])).toEqual([
      [second, null, null],
      [first, "REJECTED", "red_still_red"],
    ]);
    expect(list.submissions[1]).toMatchObject({ handle: "alice", pr_url: PR, head_sha: sha(1), submitted_at: "2026-12-01T10:00:00.000Z" });
    expect(store.unitSubmissions("U-relief-0099")).toBeNull();
  });

  it("a unit with no submission lists none", () => {
    store.seed(unitFixture(1));
    expect(store.unitSubmissions("U-relief-0001")).toEqual({ unit_id: "U-relief-0001", submissions: [], more: false });
  });
});
