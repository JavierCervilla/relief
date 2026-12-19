/**
 * What J1-J6 did not look at (RELE-79): an ACCEPTED submission names it in `unreviewed`, so the
 * person who decides the merge knows what is still theirs to read. The desk derives the list from
 * the verdict, so the submission's reading and the unit's list of submissions say the same.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { SubmissionResponseSchema, UNREVIEWED } from "../../../src/desk/protocol.js";
import { UnitSubmissionsSchema } from "../../../src/desk/readings.js";
import type { Judgement } from "../../../src/desk/store/desk-store.js";
import type { SqliteDeskStore } from "../../../src/desk/store/sqlite-store.js";
import { Harness, leaseId, next, seen, unitFixture } from "./helpers.js";

const PR = "https://github.com/javiercervilla/relief/pull/7";
const HEAD = "1".repeat(40);
const COMMIT = "d".repeat(40);
const REPRO = "tests/desk/lease.adversarial.test.ts";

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
beforeEach(() => {
  h = new Harness();
  store = h.open();
  store.seed(unitFixture(1));
});
afterEach(() => h.dispose());

/** A submission with J1-J5 passed and one repro delivered, so J6 can decide it. */
function delivered(): string {
  const lease = leaseId(next(store, "alice"));
  const result = store.submit({ handle: "alice", idempotencyKey: "unreviewed", request: { lease_id: lease, pr_url: PR, head_sha: HEAD } });
  if ("error" in result) throw new Error(result.error);
  const id = result.submission.id;
  store.recordJudgement(id, PASSED);
  store.recordVerdict(id, GREEN);
  const repros = [{ path: REPRO, test_id: "a > b", class: "regression" as const, claim: "it breaks" }];
  const delivery = { schema: "relevo.desk.repros/v1" as const, submission_id: id, head_sha: HEAD, repro_commit: COMMIT, repros };
  expect(store.deliverRepros({ adversary: "eve", delivery, blobs: { [REPRO]: "f".repeat(40) }, kept: [] })).toBe("recorded");
  return id;
}

const reproOf = (id: string): string => store.pendingAdversarial().find((p) => p.id === id)?.delivery?.repros[0]?.id ?? "";

function decided(judgement: Judgement, status: "dropped" | "kept"): string {
  const id = delivered();
  store.recordAdversarial(id, judgement, [{ id: reproOf(id), status }], seen(store, id));
  return id;
}

describe("unreviewed", () => {
  it("an ACCEPTED submission names plan drift, scope judgement and UI shape as unreviewed", () => {
    const submission = store.submission("alice", decided(ACCEPTED, "dropped"));
    expect(submission?.verdict).toBe("ACCEPTED");
    expect(submission?.unreviewed).toEqual(["plan_drift", "scope_judgement", "ui_shape"]);
    expect(SubmissionResponseSchema.safeParse(submission).error?.issues ?? []).toEqual([]);
  });

  it("the unit's list of submissions says the same", () => {
    decided(ACCEPTED, "dropped");
    const list = store.unitSubmissions(unitFixture(1).id);
    expect(list?.submissions[0]?.unreviewed).toEqual([...UNREVIEWED]);
    expect(UnitSubmissionsSchema.safeParse(list).error?.issues ?? []).toEqual([]);
  });

  it("a REJECTED hands nothing over, so it names nothing", () => {
    expect(store.submission("alice", decided(BREAK, "kept"))?.unreviewed).toEqual([]);
  });

  it("nor does a submission still judging", () => {
    expect(store.submission("alice", delivered())?.unreviewed).toEqual([]);
  });
});
