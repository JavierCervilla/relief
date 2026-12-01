import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect } from "vitest";

import {
  BeatResponseSchema,
  GoneResponseSchema,
  NextResponseSchema,
  StatusResponseSchema,
} from "../../../src/desk/protocol.js";
import type { NextResponse } from "../../../src/desk/store/desk-store.js";
import { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { CREDIT_WEIGHT, type Level, type Unit } from "../../../src/desk/unit.js";

const EXAMPLE = JSON.parse(readFileSync("docs/contracts/examples/Unit.approved.json", "utf8")) as Unit;

/** An approved, open unit: the contract's example with its own id and level. */
export function unitFixture(n: number, level: Level = "solid"): Unit {
  const id = `U-relief-${String(n).padStart(4, "0")}`;
  return { ...structuredClone(EXAMPLE), id, unit_branch: `relevo/units/${id}`, level, credit_weight: CREDIT_WEIGHT[level] };
}

/** A clock the test moves by hand. Starts after the example unit's approval. */
export class Clock {
  #ms = Date.parse("2026-12-01T10:00:00.000Z");
  now = (): Date => new Date(this.#ms);
  advance(minutes: number): void {
    this.#ms += minutes * 60_000;
  }
}

/** A temp directory with a store file, and as many connections to it as a test asks for. */
export class Harness {
  readonly clock = new Clock();
  readonly dir = mkdtempSync(join(tmpdir(), "desk-store-"));
  readonly path = join(this.dir, "desk.db");
  readonly #stores: SqliteDeskStore[] = [];

  open(busyTimeoutMs?: number): SqliteDeskStore {
    const options = { path: this.path, clock: this.clock.now };
    const store = new SqliteDeskStore(busyTimeoutMs === undefined ? options : { ...options, busyTimeoutMs });
    this.#stores.push(store);
    return store;
  }

  dispose(): void {
    for (const store of this.#stores) store.close();
    rmSync(this.dir, { recursive: true, force: true });
  }
}

/** What a test agent declares about itself (headers, in the HTTP API). */
export const AGENT = { model: "test-model", harness: "vitest" };

let keys = 0;
/** `next` with a fresh Idempotency-Key, checked against the wire schema. */
export function next(store: SqliteDeskStore, handle: string, request: Record<string, unknown> = {}): NextResponse {
  keys += 1;
  return checkedNext(store.next({ handle, idempotencyKey: `k-${keys}`, request, agent: AGENT }));
}

export function checkedNext(response: NextResponse): NextResponse {
  expect(NextResponseSchema.safeParse(response).error?.issues ?? []).toEqual([]);
  return response;
}

/** The lease id of a response that must carry one. */
export function leaseId(response: NextResponse): string {
  if (response.lease === null) throw new Error(`expected a lease, got why=${response.why}`);
  return response.lease.id;
}

export function whyNone(response: NextResponse): string {
  return response.lease === null ? response.why : `leased ${response.lease.unit_id}`;
}

export function expectBeat(result: unknown): void {
  expect(BeatResponseSchema.safeParse(result).success).toBe(true);
}

export function expectGone(result: unknown, reason: string): void {
  expect(GoneResponseSchema.parse(result).reason).toBe(reason);
}

export function checkedStatus(store: SqliteDeskStore, handle: string) {
  const status = store.status(handle);
  expect(StatusResponseSchema.safeParse(status).error?.issues ?? []).toEqual([]);
  return status;
}
