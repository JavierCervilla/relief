import { spawn } from "node:child_process";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AGENT, checkedNext, Harness, leaseId, next, unitFixture, whyNone } from "./helpers.js";

const HOLD_LOCK = `
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.argv[1]);
db.exec("BEGIN IMMEDIATE");
process.stdout.write("locked\\n");
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
db.exec("COMMIT");
db.close();
`;

let h: Harness;
beforeEach(() => {
  h = new Harness();
});
afterEach(() => h.dispose());

describe("I3 — one unit, one live lease, across connections", () => {
  it("two connections to the same file asking for the only open unit: one lease, the other no_units", () => {
    const a = h.open();
    const b = h.open();
    a.seed(unitFixture(1));
    const first = next(a, "alice");
    const second = next(b, "bob");
    expect(first.lease?.unit_id).toBe("U-relief-0001");
    expect(whyNone(second)).toBe("no_units");
    expect(b.unit("U-relief-0001")?.state).toBe("leased");
    expect(b.status("alice").leases.map((l) => l.id)).toEqual([leaseId(first)]);
  });

  it("an operation takes the write lock up front: a writer on another connection makes it wait, then fail clean", () => {
    const a = h.open(50);
    a.seed(unitFixture(1));
    const other = new DatabaseSync(h.path);
    other.exec("BEGIN IMMEDIATE");
    expect(() => next(a, "alice")).toThrow(/locked|busy/i);
    other.exec("COMMIT");
    other.close();
    expect(next(a, "alice").lease?.unit_id).toBe("U-relief-0001");
  });

  it("a writer on another process makes an operation WAIT for the lock, not fail at once", async () => {
    const a = h.open();
    a.seed(unitFixture(1));
    // A separate process holds the write lock for 300 ms: a blocked DatabaseSync in this thread
    // could not let go of it.
    const holder = spawn(process.execPath, ["--no-warnings", "-e", HOLD_LOCK, h.path], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    const exited = new Promise((resolve) => holder.once("exit", resolve));
    await new Promise((resolve) => holder.stdout.once("data", resolve));
    const started = Date.now();
    expect(next(a, "alice").lease?.unit_id).toBe("U-relief-0001");
    expect(Date.now() - started).toBeGreaterThanOrEqual(100);
    expect(await exited).toBe(0);
  });

  it("the same Idempotency-Key returns the same lease and issues no other", () => {
    const a = h.open();
    const b = h.open();
    a.seed(unitFixture(1));
    a.seed(unitFixture(2));
    const request = { handle: "alice", idempotencyKey: "same-key", request: { another: true }, agent: AGENT };
    const first = checkedNext(a.next(request));
    const replay = checkedNext(b.next(request));
    expect(replay.lease).toEqual(first.lease);
    expect(b.status("alice").leases).toHaveLength(1);
    expect(b.unit("U-relief-0002")?.state).toBe("open");
  });

  it("a key replays only a live lease: once released, the same key gets a fresh lease", () => {
    const a = h.open();
    a.seed(unitFixture(1));
    const request = { handle: "alice", idempotencyKey: "same-key", request: {}, agent: AGENT };
    const first = leaseId(checkedNext(a.next(request)));
    a.release("alice", { lease_id: first, reason: "too_big" });
    const again = leaseId(checkedNext(a.next(request)));
    expect(again).not.toBe(first);
    expect(a.status("alice").leases.map((l) => l.id)).toEqual([again]);
  });

  it("the schema itself refuses a second live lease on a unit", () => {
    const a = h.open();
    a.seed(unitFixture(1));
    const first = next(a, "alice").lease;
    const raw = new DatabaseSync(h.path);
    const insert = raw.prepare(
      `INSERT INTO leases (id, unit_id, handle, idem_key, issued_at, expires_at, max_until, credit_weight,
         model, harness, status)
       VALUES ('L-raw0000001', ?, 'bob', 'k', 0, 1, 2, 3, 'm', 'h', 'live')`,
    );
    try {
      expect(() => insert.run(first?.unit_id ?? "")).toThrow(/UNIQUE/);
    } finally {
      raw.close();
    }
  });

  it("another key of the same handle does not issue a second lease on the same unit", () => {
    const a = h.open();
    a.seed(unitFixture(1));
    next(a, "alice");
    expect(whyNone(next(a, "alice"))).toBe("concurrency_cap");
    expect(whyNone(next(a, "alice", { another: true }))).toBe("no_units");
    expect(a.status("alice").leases).toHaveLength(1);
  });

  it("the store keeps the unit JSON as validated, and refuses a unit the contract refuses", () => {
    const a = h.open();
    expect(a.seed(unitFixture(1))).toEqual(unitFixture(1));
    expect(a.unit("U-relief-0001")).toEqual(unitFixture(1));
    expect(() => a.seed({ ...unitFixture(2), approval: null })).toThrow();
    expect(() => a.seed(unitFixture(1))).toThrow(/UNIQUE/);
  });
});

describe("I4 — at most two live leases per handle", () => {
  it("the second lease only with another, never a third", () => {
    const a = h.open();
    for (const n of [1, 2, 3]) a.seed(unitFixture(n));
    expect(next(a, "alice").lease?.unit_id).toBe("U-relief-0001");
    expect(whyNone(next(a, "alice"))).toBe("concurrency_cap");
    expect(next(a, "alice", { another: true }).lease?.unit_id).toBe("U-relief-0002");
    expect(whyNone(next(a, "alice", { another: true }))).toBe("concurrency_cap");
    expect(next(a, "bob").lease?.unit_id).toBe("U-relief-0003");
  });

  it("a release frees the slot: the cap counts live leases, not volume", () => {
    const a = h.open();
    for (const n of [1, 2, 3]) a.seed(unitFixture(n));
    const first = leaseId(next(a, "alice"));
    next(a, "alice", { another: true });
    expect(a.release("alice", { lease_id: first, reason: "too_big" })).toEqual({ released: true });
    expect(next(a, "alice", { another: true }).lease?.unit_id).toBe("U-relief-0001");
  });

  it("filters pick among open units, and the lease carries the credit and ceiling of the level", () => {
    const a = h.open();
    a.seed(unitFixture(1, "solid"));
    a.seed(unitFixture(2, "warmup"));
    const r = next(a, "alice", { level: "warmup" });
    expect(r.lease).toMatchObject({
      unit_id: "U-relief-0002",
      credit_weight: 1,
      issued_at: "2026-12-01T10:00:00.000Z",
      expires_at: "2026-12-01T10:15:00.000Z",
      max_until: "2026-12-01T11:00:00.000Z",
    });
    expect(whyNone(next(a, "bob", { repo: "someone/else" }))).toBe("no_units");
  });
});
