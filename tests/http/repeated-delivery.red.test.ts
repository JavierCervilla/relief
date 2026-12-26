/**
 * Red test of a Relevo desk unit, from the follow-up of RELE-13: an adversary that did not get the
 * answer to its delivery sends it again. While the submission waits, the desk answers 202; once J6
 * decided, the same delivery answers 400, as if it had never been recorded.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../src/desk/config.js";
import type { JudgeDeps } from "../../src/desk/judge/judge.js";
import type { GitPort } from "../../src/desk/ports.js";
import type { Judgement, ReproDecision } from "../../src/desk/store/desk-store.js";
import { FakeForge, judgePorts } from "../desk/judge/scenarios.js";
import { seen, unitFixture } from "../desk/store/helpers.js";
import { DeskHttp } from "./helpers.js";

const FIVE = (["J1", "J2", "J3", "J4", "J5"] as const).map((step) => ({ step, status: "pass" as const }));
const EARLY: Judgement = { verdict: null, reason: null, steps: [...FIVE.slice(0, 3), ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))] };
const GREEN: Judgement = { verdict: null, reason: null, steps: [...FIVE, { step: "J6", status: "pending" }] };
const ACCEPTED: Judgement = { verdict: "ACCEPTED", reason: null, steps: [...FIVE, { step: "J6", status: "pass" }] };
const BREAK: Judgement = { verdict: "REJECTED", reason: "adversarial_break", steps: [...FIVE, { step: "J6", status: "fail", detail: "x" }] };
const REPRO = "tests/desk/lease.adversarial.test.ts";

const HEAD = "a".repeat(40);
const REPRO_COMMIT = "d".repeat(40);

/** The desk's clone: REPRO_COMMIT sits on HEAD and adds the repro, nothing else. */
const git: GitPort = {
  parents: async () => [HEAD],
  changes: async () => [{ status: "A", path: REPRO, oldPath: null, oldMode: "000000", newMode: "100644", binary: false, tooLarge: false, lines: 1 }],
  isAncestor: async () => true,
  blobId: async () => "f".repeat(40),
  mergeBase: async () => null,
};

let desk: DeskHttp;
beforeEach(async () => {
  const judge: JudgeDeps = { config: loadDeskConfig("desk.config.json"), git, forge: new FakeForge(), ...judgePorts() };
  desk = await DeskHttp.start(undefined, judge);
});
afterEach(() => desk.close());

/** A submission of unit `n` that waits for J6. Returns its id. */
function waiting(n: number, handle: string): string {
  desk.store.seed(unitFixture(n));
  const lease = desk.store.next({ handle, idempotencyKey: `n-${String(n)}`, request: {}, agent: { model: "m", harness: "h" } });
  if (lease.lease === null) throw new Error(lease.why);
  const sent = desk.store.submit({ handle, idempotencyKey: `s-${String(n)}`, request: { lease_id: lease.lease.id, pr_url: `https://github.com/javiercervilla/relief/pull/${String(n)}`, head_sha: HEAD } });
  if ("error" in sent) throw new Error(sent.error);
  desk.store.recordJudgement(sent.submission.id, EARLY);
  desk.store.recordVerdict(sent.submission.id, GREEN);
  return sent.submission.id;
}

/** The answers to a delivery, to the same one after J6 decided, and to another one after that. */
async function answers(id: string, token: string, judgement: Judgement, status: ReproDecision["status"]): Promise<number[]> {
  const deliver = async (claim: string): Promise<number> => {
    const repros = [{ path: REPRO, test_id: "breaks", class: "regression", claim }];
    const body = { schema: "relevo.desk.repros/v1", submission_id: id, head_sha: HEAD, repro_commit: REPRO_COMMIT, repros };
    return (await desk.call("POST", "/desk/v1/adversarial/repros", { token, body, agent: false })).status;
  };
  const first = await deliver("it breaks");
  const stored = desk.store.pendingAdversarial().find((p) => p.id === id)?.delivery?.repros[0]?.id ?? "";
  desk.store.recordAdversarial(id, judgement, [{ id: stored, status }], seen(desk.store, id));
  return [first, await deliver("it breaks"), await deliver("another claim")];
}

describe("POST /desk/v1/adversarial/repros after the verdict", () => {
  it("answers the delivery it recorded the same, and still refuses another one", async () => {
    const eve = desk.tokens.mint("adversary", "eve");
    expect({
      accepted: await answers(waiting(1, "alice"), eve, ACCEPTED, "dropped"),
      broken: await answers(waiting(2, "bob"), eve, BREAK, "kept"),
    }).toEqual({ accepted: [202, 202, 400], broken: [202, 202, 400] });
  });
});
