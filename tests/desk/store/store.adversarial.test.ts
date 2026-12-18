/**
 * Adversarial pass on the desk store (RELE-6). Each `it.fails` is a reproduced break kept as a
 * ratchet: it asserts the promised behaviour and goes green the day the store keeps the promise.
 * The plain `it` cases are probes that held; they stay as regression gates on the edges.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { BeatResponseSchema, NextResponseSchema, StatusResponseSchema } from "../../../src/desk/protocol.js";
import type { NextResponse } from "../../../src/desk/store/desk-store.js";
import { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { UnitSchema } from "../../../src/desk/unit.js";
import { AGENT, unitFixture } from "./helpers.js";

const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const MIN = 60_000;

/** A millisecond clock that can also go backwards. */
let ms = T0;
const clock = (): Date => new Date(ms);

let dir: string;
let a: SqliteDeskStore;
let b: SqliteDeskStore;
let keyN = 0;

beforeEach(() => {
  ms = T0;
  dir = mkdtempSync(join(tmpdir(), "desk-adv-"));
  const path = join(dir, "desk.db");
  a = new SqliteDeskStore({ path, clock });
  b = new SqliteDeskStore({ path, clock });
});
afterEach(() => {
  a.close();
  b.close();
  rmSync(dir, { recursive: true, force: true });
});

function seed(...ns: number[]): void {
  for (const n of ns) a.seed(unitFixture(n));
}

function nx(store: SqliteDeskStore, handle: string, request: Record<string, unknown> = {}): NextResponse {
  keyN += 1;
  const r = store.next({ handle, idempotencyKey: `adv-${keyN}`, request, agent: AGENT });
  expect(NextResponseSchema.safeParse(r).error?.issues ?? []).toEqual([]);
  return r;
}

function lid(r: NextResponse): string {
  if (r.lease === null) throw new Error(`expected a lease, got ${r.why}`);
  return r.lease.id;
}

function why(r: NextResponse): string {
  return r.lease === null ? r.why : `leased ${r.lease.unit_id}`;
}

describe("A4 time edges — exactly at the boundary", () => {
  it("1 ms before expires_at a beat extends; at expires_at it is a lapse (revived)", () => {
    seed(1);
    const id = lid(nx(a, "alice"));
    ms = T0 + 15 * MIN - 1;
    // RELE-66: 3 h (solid) minus 15 min plus 1 ms, in whole seconds.
    const extended = { expires_at: new Date(ms + 15 * MIN).toISOString(), state: "leased", now: new Date(ms).toISOString(), remaining_s: 9_900 };
    expect(a.beat("alice", id)).toEqual(extended);
    ms += 15 * MIN;
    expect(a.beat("alice", id)).toMatchObject({ revived: true });
  });

  it("at max_until exactly the lease is lost, 1 ms before it revives", () => {
    a.seed(unitFixture(1, "warmup"));
    const id = lid(nx(a, "alice"));
    for (let t = 5; t < 60; t += 5) {
      ms = T0 + t * MIN;
      a.beat("alice", id);
    }
    ms = T0 + 60 * MIN - 1;
    expect(BeatResponseSchema.parse(a.beat("alice", id)).expires_at).toBe("2026-12-01T11:00:00.000Z");
    ms = T0 + 60 * MIN;
    expect(a.beat("alice", id)).toEqual({ withdrawn: true, reason: "lease_lost" });
  });

  it("the per-unit cooldown of a lapse ends exactly at lapse + 60 min, for status and next alike", () => {
    seed(1);
    nx(a, "alice");
    ms = T0 + 15 * MIN + 60 * MIN - 1;
    expect(a.status("alice").cooldowns).toEqual([
      { scope: "unit", unit_id: "U-relief-0001", until: "2026-12-01T11:15:00.000Z" },
    ]);
    expect(why(nx(a, "alice"))).toBe("no_units");
    ms += 1;
    expect(a.status("alice").cooldowns).toEqual([]);
    expect(why(nx(a, "alice"))).toBe("leased U-relief-0001");
  });

  it("same-millisecond leases of two handles lapse together and both units reopen", () => {
    seed(1, 2);
    nx(a, "alice");
    nx(b, "bob");
    ms += 15 * MIN;
    expect(why(nx(a, "carol"))).toBe("leased U-relief-0001");
    expect(why(nx(b, "dave"))).toBe("leased U-relief-0002");
  });

  it("a clock that goes backwards does not break I3 nor revive a lease someone else holds", () => {
    seed(1);
    const id = lid(nx(a, "alice"));
    ms += 16 * MIN;
    expect(why(nx(b, "bob"))).toBe("leased U-relief-0001");
    ms -= 30 * MIN;
    expect(a.beat("alice", id)).toEqual({ withdrawn: true, reason: "lease_lost" });
    expect(why(nx(a, "carol"))).toBe("no_units");
  });
});

describe("A5 bulk lapses — several lapses seen in one sweep", () => {
  it("two lapses in one sweep are counted in time order: the cooldown is dated at the later one", () => {
    seed(1, 2, 3, 4);
    // Lapse 1 at 10:15.
    nx(a, "alice");
    ms = T0 + 15 * MIN;
    // Two leases at 10:15; the first one (rowid order) is beaten so it lapses last.
    const first = lid(nx(a, "alice"));
    nx(a, "alice", { another: true });
    ms = T0 + 20 * MIN;
    a.beat("alice", first);
    // Second lease lapses at 10:30, the first at 10:35; nobody sweeps until 10:40.
    ms = T0 + 40 * MIN;
    const s = b.status("alice");
    expect(s.cooldowns[0]).toEqual({ scope: "handle", until: "2026-12-01T11:35:00.000Z" });
  });

  it("the cooldown fires once inside a sweep and the next lapse of that sweep starts a new streak", () => {
    seed(1, 2, 3, 4, 5, 6);
    nx(a, "alice");
    ms = T0 + 15 * MIN;
    nx(a, "alice");
    ms = T0 + 30 * MIN;
    // streak 2; two leases now lapse together at 10:45: the first fires, the second is streak 1.
    nx(a, "alice");
    nx(a, "alice", { another: true });
    // Nobody sweeps until 12:00: lapse 3 fires (until 11:45, already over), lapse 4 is streak 1.
    ms = T0 + 120 * MIN;
    expect(why(nx(a, "alice"))).toMatch(/^leased/);
    // One more lapse is streak 2: no cooldown yet.
    ms = T0 + 135 * MIN;
    expect(why(nx(a, "alice"))).toMatch(/^leased/);
    // And the third after the fire does trigger it.
    ms = T0 + 150 * MIN;
    expect(why(nx(a, "alice"))).toBe("cooldown");
  });
});

describe("A2/A9 interleaving — two connections, revive racing a re-lease", () => {
  it("B's next sweeps A's lapse and takes the unit; A's beat afterwards is lease_lost, not a revive", () => {
    seed(1);
    const id = lid(nx(a, "alice"));
    ms += 15 * MIN;
    expect(why(nx(b, "bob"))).toBe("leased U-relief-0001");
    expect(a.beat("alice", id)).toEqual({ withdrawn: true, reason: "lease_lost" });
    expect(b.status("bob").leases).toHaveLength(1);
  });

  it("A revives first; B's next in the same millisecond gets no_units", () => {
    seed(1);
    const id = lid(nx(a, "alice"));
    ms += 15 * MIN;
    expect(a.beat("alice", id)).toMatchObject({ revived: true });
    expect(why(nx(b, "bob"))).toBe("no_units");
  });

  it("withdraw mid-lease: beat and release are unit_withdrawn, the release writes nothing (streak kept)", () => {
    seed(1, 2, 3, 4);
    nx(a, "alice");
    ms += 15 * MIN;
    nx(a, "alice");
    ms += 15 * MIN;
    const id = lid(nx(a, "alice"));
    expect(b.withdraw("U-relief-0003")).toBe(true);
    expect(a.beat("alice", id)).toEqual({ withdrawn: true, reason: "unit_withdrawn" });
    expect(a.release("alice", { lease_id: id, reason: "too_big" })).toEqual({
      withdrawn: true,
      reason: "unit_withdrawn",
    });
    expect(b.unit("U-relief-0003")?.state).toBe("withdrawn");
    // A third lapse would fire I14 if the withdrawn release did not reset the streak.
    nx(a, "alice");
    ms += 15 * MIN;
    expect(why(nx(a, "alice"))).toBe("cooldown");
  });
});

describe("A3 I12 and idempotency", () => {
  it("I12 release on the second of two live leases unpublishes only that unit", () => {
    seed(1, 2);
    nx(a, "alice");
    const second = lid(nx(a, "alice", { another: true }));
    expect(a.release("alice", { lease_id: second, reason: "env_broken" })).toEqual({ released: true });
    expect(a.unit("U-relief-0002")).toMatchObject({ state: "proposed", approval: null });
    expect(UnitSchema.safeParse(a.unit("U-relief-0002")).success).toBe(true);
    expect(a.unit("U-relief-0001")?.state).toBe("leased");
    expect(why(nx(b, "bob"))).toBe("no_units");
  });

  it("the same key from Alice and alice replays one lease; from bob it is a different lease", () => {
    seed(1, 2);
    const r1 = a.next({ handle: "Alice", idempotencyKey: "same", request: {}, agent: AGENT });
    const r2 = b.next({ handle: "alice", idempotencyKey: "same", request: { another: true }, agent: AGENT });
    expect(r2).toEqual(r1);
    const r3 = b.next({ handle: "bob", idempotencyKey: "same", request: {}, agent: AGENT });
    expect(r3.lease?.unit_id).toBe("U-relief-0002");
  });

  it("a seed of an id already present throws and leaves the first unit and the store usable", () => {
    seed(1);
    const other = { ...unitFixture(1), repo: unitFixture(1).repo, level: "hard", credit_weight: 8 };
    expect(() => a.seed(other)).toThrow(/UNIQUE/);
    expect(a.unit("U-relief-0001")).toEqual(unitFixture(1));
    expect(why(nx(a, "alice"))).toBe("leased U-relief-0001");
  });
});

describe("A1 handles — case and Unicode", () => {
  it("non-ASCII look-alikes (Kelvin sign, dotted I) are refused, not folded into an ASCII handle", () => {
    seed(1);
    expect(() => a.status("Kelvin")).toThrow();
    expect(() => a.status("İvan")).toThrow();
    expect(() => a.next({ handle: "alice\u0000", idempotencyKey: "k", request: {}, agent: AGENT })).toThrow();
  });
});

describe("A6 I4 — the second live lease only with another: true", () => {
  it("a revive does not give a second live lease to a handle that never asked for another", () => {
    seed(1, 2);
    const old = lid(nx(a, "alice"));
    ms += 16 * MIN;
    // The lapsed lease's unit is in cooldown for alice, so this one is another unit, no `another` needed.
    expect(why(nx(a, "alice"))).toBe("leased U-relief-0002");
    // A late beat of the old lease (e.g. the agent's heartbeat loop) revives it.
    a.beat("alice", old);
    // Promise (plan, I4): the 2nd live lease only with `another: true`.
    expect(a.status("alice").leases).toHaveLength(1);
  });
});

describe("A6 I14 — a handle in cooldown receives no lease for 60 min", () => {
  it("a revive during the I14 cooldown does not hand the handle a live lease", () => {
    seed(1, 2, 3);
    nx(a, "alice");
    ms += 15 * MIN;
    nx(a, "alice");
    ms += 15 * MIN;
    const third = lid(nx(a, "alice"));
    ms += 15 * MIN;
    expect(why(nx(a, "alice"))).toBe("cooldown");
    a.beat("alice", third);
    // Promise (design I14): «ese handle no recibe leases durante 60 min».
    expect(a.status("alice").leases).toEqual([]);
  });
});

describe("A10 status() consistency with next()", () => {
  it("status lists every unit next() withholds from the handle (more than 99 unit cooldowns)", () => {
    const N = 120;
    for (let n = 1; n <= N; n += 1) a.seed(unitFixture(n));
    for (let n = 1; n <= N; n += 1) {
      const id = lid(nx(a, "alice"));
      a.release("alice", { lease_id: id, reason: "other" });
    }
    expect(why(nx(a, "alice"))).toBe("no_units");
    const s = a.status("alice");
    expect(StatusResponseSchema.safeParse(s).success).toBe(true);
    expect(s.cooldowns.filter((c) => c.scope === "unit")).toHaveLength(N);
    // 240 store transactions: about a second alone, past vitest's 5 s default on a loaded runner.
    // The bound here is a hang guard, not what the test checks.
  }, 30_000);
});

describe("Round 2 (RELE-24) — mayRevive and the uncapped status", () => {
  it("a release and a revive in the same millisecond: the slot is free, the lapsed lease revives", () => {
    seed(1, 2);
    const old = lid(nx(a, "alice"));
    ms += 16 * MIN;
    const other = lid(nx(a, "alice"));
    expect(a.beat("alice", old)).toEqual({ withdrawn: true, reason: "lease_lost" });
    expect(a.release("alice", { lease_id: other, reason: "too_big" })).toEqual({ released: true });
    expect(a.beat("alice", old)).toMatchObject({ revived: true });
    expect(a.status("alice").leases.map((l) => l.id)).toEqual([old]);
  });

  it("two lapsed leases beaten in the same millisecond: only the first revives", () => {
    seed(1, 2);
    const first = lid(nx(a, "alice"));
    const second = lid(nx(a, "alice", { another: true }));
    ms += 16 * MIN;
    expect(a.beat("alice", first)).toMatchObject({ revived: true });
    expect(b.beat("alice", second)).toEqual({ withdrawn: true, reason: "lease_lost" });
    expect(a.status("alice").leases).toHaveLength(1);
  });

  it("the I14 cooldown blocks a revive until 1 ms before cooldown_until and allows it exactly then", () => {
    seed(1, 2, 3);
    nx(a, "alice");
    ms += 15 * MIN;
    nx(a, "alice");
    ms += 15 * MIN;
    const third = lid(nx(a, "alice"));
    // Third lapse at 10:45, cooldown until 11:45.
    ms = T0 + 105 * MIN - 1;
    expect(a.beat("alice", third)).toEqual({ withdrawn: true, reason: "lease_lost" });
    ms += 1;
    expect(a.beat("alice", third)).toMatchObject({ revived: true });
    expect(a.status("alice").cooldowns.filter((c) => c.scope === "handle")).toEqual([]);
  });

  it("the beat that sweeps its own third lapse is blocked by the cooldown it just fired", () => {
    seed(1, 2, 3);
    nx(a, "alice");
    ms += 15 * MIN;
    nx(a, "alice");
    ms += 15 * MIN;
    const third = lid(nx(a, "alice"));
    ms += 15 * MIN;
    expect(a.beat("alice", third)).toEqual({ withdrawn: true, reason: "lease_lost" });
    expect(why(nx(a, "alice"))).toBe("cooldown");
  });

  it("holding one lease and reviving is refused, but next with another still gives the 2nd", () => {
    seed(1, 2, 3);
    const old = lid(nx(a, "alice"));
    ms += 16 * MIN;
    nx(a, "alice");
    expect(a.beat("alice", old)).toEqual({ withdrawn: true, reason: "lease_lost" });
    expect(why(nx(a, "alice", { another: true }))).toBe("leased U-relief-0003");
    expect(a.status("alice").leases).toHaveLength(2);
  });

  // The 1001 units and releases are written straight into SQLite in one transaction: through the store it took
  // ~4 s, and the mutation battery runs the whole suite once per mutant, which blew the CI job's limit.
  // The rows are exactly the ones `seed` and `release(other)` write; what is under test is what `status` reads.
  it.fails("status still parses against StatusResponseSchema with more than 1000 unit cooldowns", () => {
    const N = 1001;
    const raw = new DatabaseSync(join(dir, "desk.db"));
    const unit = raw.prepare("INSERT INTO units (id, repo, level, kind, state, body) VALUES (?, ?, ?, ?, 'open', ?)");
    const insert = raw.prepare(
      `INSERT INTO leases (id, unit_id, handle, idem_key, issued_at, expires_at, max_until, credit_weight,
         model, harness, status, end_reason, ended_at)
       VALUES (?, ?, 'alice', ?, ?, ?, ?, 1, 'm', 'h', 'released', 'other', ?)`,
    );
    raw.exec("BEGIN IMMEDIATE");
    for (let n = 1; n <= N; n += 1) {
      const fixture = unitFixture(n);
      const unitId = String(fixture.id);
      unit.run(unitId, String(fixture.repo), String(fixture.level), String(fixture.kind), JSON.stringify(fixture));
      insert.run(`L-raw${String(n).padStart(8, "0")}`, unitId, `k${n}`, ms, ms + 15 * MIN, ms + 60 * MIN, ms);
    }
    raw.exec("COMMIT");
    raw.close();
    const s = a.status("alice");
    expect(s.cooldowns.filter((c) => c.scope === "unit")).toHaveLength(N);
    expect(StatusResponseSchema.safeParse(s).error?.issues ?? []).toEqual([]);
  });
});
