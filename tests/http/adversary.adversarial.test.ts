/**
 * Adversarial pass on RELE-13, the delivery route: the handler reads the unit's ratchet in one
 * transaction (`adversarialTarget`), asks git, and records in another (`deliverRepros`). The promise
 * is that a recorded delivery adds exactly the new repros plus the unit's ratchet. `it.fails` is an
 * open finding: its body asserts the promise and fails against the current code.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../src/desk/config.js";
import { ExecGitPort } from "../../src/desk/git-port.js";
import type { JudgeDeps } from "../../src/desk/judge/judge.js";
import type { GitPort } from "../../src/desk/ports.js";
import type { Judgement } from "../../src/desk/store/desk-store.js";
import { FakeForge, judgePorts, PR_URL, TempRepo } from "../desk/judge/scenarios.js";
import { seen, unitFixture } from "../desk/store/helpers.js";
import { DeskHttp } from "./helpers.js";

const FIVE = (["J1", "J2", "J3", "J4", "J5"] as const).map((step) => ({ step, status: "pass" as const }));
const PASSED: Judgement = { verdict: null, reason: null, steps: [...FIVE.slice(0, 3), ...(["J4", "J5", "J6"] as const).map((step) => ({ step, status: "pending" as const }))] };
const GREEN: Judgement = { verdict: null, reason: null, steps: [...FIVE, { step: "J6", status: "pending" }] };
const BREAK: Judgement = { verdict: "REJECTED", reason: "adversarial_break", steps: [...FIVE, { step: "J6", status: "fail", detail: "x" }] };
const REPRO = "tests/desk/lease.adversarial.test.ts";
const RATCHET = "tests/desk/ratchet.test.ts";
const BODY = "it('breaks', () => { throw new Error(); });\n";

let repo: TempRepo;
let first = "";
let other = "";
let ratchetOnly = "";
let withoutRatchet = "";
beforeAll(() => {
  repo = new TempRepo();
  repo.write("src/a.ts", "export const a = 1;\n");
  repo.write("tests/old.test.ts", "it('old', () => {});\n");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "head");
  first = repo.git("rev-parse", "HEAD");
  other = repo.commitOn(first, () => repo.write("src/a.ts", "export const a = 2;\n"));
  ratchetOnly = repo.commitOn(first, () => repo.write(RATCHET, "it('ratchet', () => {});\n"));
  withoutRatchet = repo.commitOn(other, () => repo.write(REPRO, BODY));
});
afterAll(() => repo.dispose());

/** The real git, with `parents` held at a gate: the window between the handler's two transactions. */
class GatedGit implements GitPort {
  readonly #real: ExecGitPort;
  entered: Promise<void>;
  #enter: () => void = () => undefined;
  #release: () => void = () => undefined;
  readonly #gate: Promise<void>;

  constructor(dir: string) {
    this.#real = new ExecGitPort(dir);
    this.entered = new Promise((resolve) => {
      this.#enter = resolve;
    });
    this.#gate = new Promise((resolve) => {
      this.#release = resolve;
    });
  }

  release(): void {
    this.#release();
  }

  async parents(commit: string) {
    this.#enter();
    await this.#gate;
    return this.#real.parents(commit);
  }

  changes(base: string, head: string) {
    return this.#real.changes(base, head);
  }

  isAncestor(a: string, d: string) {
    return this.#real.isAncestor(a, d);
  }

  blobId(commit: string, path: string) {
    return this.#real.blobId(commit, path);
  }

  mergeBase(commit: string, branch: string) {
    return this.#real.mergeBase(commit, branch);
  }
}

let desk: DeskHttp;
let git: GatedGit;
beforeEach(async () => {
  git = new GatedGit(repo.dir);
  const judge: JudgeDeps = { config: loadDeskConfig("desk.config.json"), git, forge: new FakeForge(), ...judgePorts() };
  desk = await DeskHttp.start(undefined, judge);
});
afterEach(() => desk.close());

const repro = (path = REPRO) => ({ path, test_id: "a beat > revives", class: "regression", claim: "a beat revives a lapsed lease" });

describe("A5/A3 · a delivery checked against the ratchet of a submission that did not wait yet", () => {
  // Failure bundle rele13-delivery-ratchet-race: the unit has a ratchet repro. The
  // agent's next submission has J1-J3 recorded and its J4-J5 still running when the delivery comes
  // in. `adversarialTargetOp` answers `kept: []` for a submission that does not wait for J6, so the
  // handler checks the delivery against an empty ratchet; while git answers, the poller greens
  // J4-J5, and `deliverOp` (which re-checks the state, not the ratchet) records a repro_commit that
  // does not carry the ratchet. J6 then never runs the unit's acceptance test.
  // Red as `it`: expected 202 to be 400 (the delivery is recorded without the ratchet).
  it("a delivery whose repro_commit lacks the unit's ratchet is never recorded", async () => {
    desk.store.seed(unitFixture(1));
    const lease = desk.store.next({ handle: "alice", idempotencyKey: "n-1", request: { another: true }, agent: { model: "m", harness: "h" } });
    if (lease.lease === null) throw new Error(lease.why);
    const s1 = desk.store.submit({ handle: "alice", idempotencyKey: "s-1", request: { lease_id: lease.lease.id, pr_url: PR_URL, head_sha: first } });
    if ("error" in s1) throw new Error(s1.error);
    desk.store.recordJudgement(s1.submission.id, PASSED);
    desk.store.recordVerdict(s1.submission.id, GREEN);
    const ratchetDelivery = { schema: "relevo.desk.repros/v1" as const, submission_id: s1.submission.id, head_sha: first, repro_commit: ratchetOnly, repros: [repro(RATCHET)] as never };
    expect(desk.store.deliverRepros({ adversary: "eve", delivery: ratchetDelivery, blobs: { [RATCHET]: repo.git("rev-parse", `${ratchetOnly}:${RATCHET}`) } })).toBe("recorded");
    const keptId = desk.store.pendingAdversarial()[0]?.delivery?.repros[0]?.id ?? "";
    desk.store.recordAdversarial(s1.submission.id, BREAK, [{ id: keptId, status: "kept" }], seen(desk.store, s1.submission.id));

    const s2 = desk.store.submit({ handle: "alice", idempotencyKey: "s-2", request: { lease_id: lease.lease.id, pr_url: PR_URL, head_sha: other } });
    if ("error" in s2) throw new Error(s2.error);
    desk.store.recordJudgement(s2.submission.id, PASSED);

    const eve = desk.tokens.mint("adversary", "eve");
    const body = { schema: "relevo.desk.repros/v1", submission_id: s2.submission.id, head_sha: other, repro_commit: withoutRatchet, repros: [repro()] };
    const answer = desk.call("POST", "/desk/v1/adversarial/repros", { token: eve, body, agent: false });
    await git.entered;
    desk.store.recordVerdict(s2.submission.id, GREEN);
    git.release();
    const reply = await answer;
    const waiting = desk.store.pendingAdversarial().find((p) => p.id === s2.submission.id);
    expect(waiting?.kept.map((k) => k.path)).toEqual([RATCHET]);
    expect(reply.status).toBe(400);
    expect(waiting?.delivery).toBeNull();
  });
});

describe("A7 · scope isolation, probes (held)", () => {
  it("an adversary token reaches no unit, join, submission or attempts route", async () => {
    desk.store.seed(unitFixture(1));
    const eve = desk.tokens.mint("adversary", "eve");
    for (const path of ["/desk/v1/units/U-relief-0001", "/desk/v1/units/U-relief-0001/attempts", "/desk/v1/join", "/desk/v1/submissions/S-0123456789", "/desk/v1/status"]) {
      const answer = await desk.call("GET", path, { token: eve, agent: false });
      expect([path, answer.status]).toEqual([path, 403]);
    }
  });

  it("a reader or human token reaches no adversary route", async () => {
    for (const scope of ["reader", "human"] as const) {
      const token = desk.tokens.mint(scope);
      const answer = await desk.call("GET", "/desk/v1/adversarial/pending", { token, agent: false });
      expect([scope, answer.status]).toEqual([scope, 403]);
    }
  });
});
