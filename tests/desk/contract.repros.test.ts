/**
 * `relevo.desk.repros/v1` (RELE-13): the adversarial pass's delivery and the adversary's queue. The
 * rules that need the desk (test_globs, the ratchet, git) are in `tests/http/adversary.test.ts`.
 */

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { AdversarialPendingSchema, MAX_REPROS, REPRO_DELIVERY_SCHEMA, ReproDeliverySchema } from "../../src/desk/protocol.js";

type Json = Record<string, unknown>;
const example = (file: string): Json => JSON.parse(readFileSync(`docs/contracts/examples/${file}`, "utf8")) as Json;
const delivery = () => example("ReproDelivery.json");
const repro = (n: number) => ({ path: `tests/desk/repro-${n}.test.ts`, test_id: `case ${n}`, class: "crash", claim: "it crashes" });
const valid = (body: unknown) => ReproDeliverySchema.safeParse(body).success;

describe("ReproDelivery", () => {
  it("the example validates, and names its schema", () => {
    expect(ReproDeliverySchema.safeParse(delivery()).error?.issues ?? []).toEqual([]);
    expect(delivery().schema).toBe(REPRO_DELIVERY_SCHEMA);
    expect(valid({ ...delivery(), schema: "relevo.desk.repros/v2" })).toBe(false);
  });

  it("an extra field, at the top or in a repro, is refused", () => {
    expect(valid({ ...delivery(), extra: 1 })).toBe(false);
    expect(valid({ ...delivery(), repros: [{ ...repro(1), extra: 1 }] })).toBe(false);
  });

  it("at most 10 repros", () => {
    expect(MAX_REPROS).toBe(10);
    expect(valid({ ...delivery(), repros: Array.from({ length: 10 }, (_, i) => repro(i)) })).toBe(true);
    expect(valid({ ...delivery(), repros: Array.from({ length: 11 }, (_, i) => repro(i)) })).toBe(false);
  });

  it("one repro per path", () => {
    expect(valid({ ...delivery(), repros: [repro(1), { ...repro(1), test_id: "another case" }] })).toBe(false);
    expect(valid({ ...delivery(), repros: [repro(1), repro(2)] })).toBe(true);
  });

  it("the class is one of the six", () => {
    for (const c of ["crash", "hang", "regression", "security", "special_case", "spec"]) {
      expect(valid({ ...delivery(), repros: [{ ...repro(1), class: c }] })).toBe(true);
    }
    expect(valid({ ...delivery(), repros: [{ ...repro(1), class: "flaky" }] })).toBe(false);
  });

  it("paths are repo paths; test_id and claim are bounded single lines with no credential", () => {
    expect(valid({ ...delivery(), repros: [{ ...repro(1), path: "../x.test.ts" }] })).toBe(false);
    expect(valid({ ...delivery(), repros: [{ ...repro(1), test_id: "a\nb" }] })).toBe(false);
    expect(valid({ ...delivery(), repros: [{ ...repro(1), test_id: "x".repeat(301) }] })).toBe(false);
    expect(valid({ ...delivery(), repros: [{ ...repro(1), claim: "x".repeat(600) }] })).toBe(true);
    expect(valid({ ...delivery(), repros: [{ ...repro(1), claim: "x".repeat(601) }] })).toBe(false);
    expect(valid({ ...delivery(), repros: [{ ...repro(1), claim: `ghp_${"a".repeat(36)}` }] })).toBe(false);
  });

  it("repro_commit is a full SHA or null", () => {
    expect(valid({ ...delivery(), repro_commit: null, repros: [] })).toBe(true);
    expect(valid({ ...delivery(), repro_commit: "abc" })).toBe(false);
    expect(valid({ ...delivery(), head_sha: "HEAD" })).toBe(false);
  });
});

describe("AdversarialPending", () => {
  it("lists at most 50", () => {
    const [entry] = (example("AdversarialPending.json").pending as Json[]) ?? [];
    expect(AdversarialPendingSchema.safeParse({ pending: Array.from({ length: 50 }, () => entry) }).success).toBe(true);
    expect(AdversarialPendingSchema.safeParse({ pending: Array.from({ length: 51 }, () => entry) }).success).toBe(false);
  });
});
