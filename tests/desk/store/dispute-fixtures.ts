/** Builders for disputes in the store (RELE-30): a submission waiting for J6 with disputed repros. */

import { expect } from "vitest";

import type { DeliverInput, Judgement, ReproDecision } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { leaseId, next, seen, unitFixture } from "./helpers.js";

const EARLY = (["J1", "J2", "J3"] as const).map((step) => ({ step, status: "pass" as const }));
const FIVE = (["J1", "J2", "J3", "J4", "J5"] as const).map((step) => ({ step, status: "pass" as const }));
export const PASSED: Judgement = {
  verdict: null,
  reason: null,
  steps: [...EARLY, ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))],
};
export const GREEN: Judgement = { verdict: null, reason: null, steps: [...FIVE, { step: "J6", status: "pending" }] };
export const DISPUTE: Judgement = {
  verdict: null,
  reason: null,
  steps: [...FIVE, { step: "J6", status: "pending", detail: "disputed: waiting for a person" }],
};
export const MOVED: Judgement = {
  verdict: "REJECTED",
  reason: "lease_invalid",
  steps: [{ step: "J1", status: "fail", detail: "moved" }, ...(["J2", "J3", "J4", "J5", "J6"] as const).map((step) => ({ step, status: "skipped" as const }))],
};

/** Six runs as J6 keeps them: red on the head, red on the base. */
export const RUNS: NonNullable<ReproDecision["runs"]> = [
  ...[0, 1, 2].map(() => ({ side: "head" as const, result: "failed" as const, duration_ms: 12, failure: "expected 1 to be 2" })),
  ...[0, 1, 2].map(() => ({ side: "base" as const, result: "failed" as const, duration_ms: 11, failure: "expected 1 to be 2" })),
];

export const sha = (n: number): string => String(n).repeat(40).slice(0, 40);
const repoPath = (i: number): string => `tests/x${i}.adversarial.test.ts`;

let keys = 0;

export interface Disputed {
  submission: string;
  lease: string;
  repros: string[];
}

/**
 * `handle` takes unit `n` (seeded unless `seeded`) and sends a submission whose J1-J5 passed; the
 * adversary delivers `count` repros and J6 records every one disputed, with RUNS.
 */
export function disputeOn(store: SqliteDeskStore, n: number, handle = `agent${n}`, count = 1): Disputed {
  if (store.unit(unitFixture(n).id) === null) store.seed(unitFixture(n));
  const lease = leaseId(next(store, handle, { another: true }));
  keys += 1;
  const pr = `https://github.com/javiercervilla/relief/pull/${100 + n}`;
  const sent = store.submit({ handle, idempotencyKey: `disp-${keys}`, request: { lease_id: lease, pr_url: pr, head_sha: sha(1) } });
  if ("error" in sent) throw new Error(sent.error);
  const id = sent.submission.id;
  store.recordJudgement(id, PASSED);
  store.recordVerdict(id, GREEN);
  const paths = Array.from({ length: count }, (_, i) => repoPath(i));
  const delivery: DeliverInput = {
    adversary: "eve",
    delivery: {
      schema: "relevo.desk.repros/v1",
      submission_id: id,
      head_sha: sha(1),
      repro_commit: "d".repeat(40),
      repros: paths.map((path) => ({ path, test_id: "a > b", class: "regression" as const, claim: `it breaks ${path}` })),
    },
    blobs: Object.fromEntries(paths.map((p) => [p, "f".repeat(40)])),
    kept: store.adversarialTarget(id)?.kept ?? [],
  };
  expect(store.deliverRepros(delivery)).toBe("recorded");
  const repros = (store.pendingAdversarial().find((p) => p.id === id)?.delivery?.repros ?? []).map((r) => r.id);
  store.recordAdversarial(id, DISPUTE, repros.map((r) => ({ id: r, status: "disputed" as const, runs: RUNS })), seen(store, id));
  return { submission: id, lease, repros };
}

export const ALICE = { by: "Alice", sub: "user_01PERSON" };
