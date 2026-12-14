/**
 * Adversarial pass on `POST /desk/v1/submit` (RELE-11): one pull request per lease and one lease per
 * pull request must hold when two submissions are judged at the same time, and a unit must never
 * be left out of circulation by a judge that failed. `it.fails` is an open finding (the assertion
 * states the promised behaviour and fails today); `it` is a probe the desk held.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../src/desk/config.js";
import { ExecGitPort } from "../../src/desk/git-port.js";
import type { ForgePort, PullRequestFacts } from "../../src/desk/ports.js";
import { LeasedUnitSchema, SubmissionResponseSchema, SubmitResponseSchema } from "../../src/desk/protocol.js";
import { leaseBranch } from "../../src/desk/store/desk-store.js";
import { buildRepo, FakeJudgeChecks, PR_URL, unitOf, type Built } from "../desk/judge/scenarios.js";
import { DeskHttp, type Answer } from "./helpers.js";

const PR_8 = "https://github.com/javiercervilla/relief/pull/8";

/** A forge that holds every answer until the test opens the gate, so two judges overlap. */
class GatedForge implements ForgePort {
  readonly prs = new Map<string, PullRequestFacts>();
  calls = 0;
  down = false;
  open: () => void = () => undefined;
  #gate: Promise<void> = Promise.resolve();

  close(): void {
    this.#gate = new Promise((resolve) => {
      this.open = resolve;
    });
  }

  async pullRequest(url: string): Promise<PullRequestFacts | null> {
    this.calls += 1;
    if (this.down) throw new Error("forge unreachable");
    await this.#gate;
    return this.prs.get(url) ?? null;
  }

  pr(url: string, headRef: string, headSha: string): void {
    this.prs.set(url, { headRef, headRepo: "javiercervilla/relief", repo: "javiercervilla/relief", headSha });
  }
}

let built: Built;
let forge: GatedForge;
let desk: DeskHttp;
let alice = "";
let lease = "";

beforeAll(() => {
  built = buildRepo();
});
afterAll(() => built.repo.dispose());
beforeEach(async () => {
  forge = new GatedForge();
  const judge = { config: loadDeskConfig("desk.config.json"), git: new ExecGitPort(built.repo.dir), forge, checks: new FakeJudgeChecks() };
  desk = await DeskHttp.start(undefined, judge);
  desk.store.seed(unitOf(built, 1));
  desk.store.seed(unitOf(built, 2));
  alice = desk.agent("alice");
  lease = LeasedUnitSchema.parse((await desk.next(alice)).body).lease.id;
});
afterEach(() => desk.close());

let keys = 0;
function submit(token: string, body: { lease: string; pr: string; head: string }, idem?: string): Promise<Answer> {
  keys += 1;
  const headers = { "idempotency-key": idem ?? `adv-submit-${String(keys).padStart(4, "0")}` };
  return desk.call("POST", "/desk/v1/submit", {
    token,
    headers,
    body: { lease_id: body.lease, pr_url: body.pr, head_sha: body.head },
  });
}

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(done()).toBe(true);
}

/** Sends `a`, waits until its judge is at the forge, sends `b`, then lets both judges answer. */
async function overlapping(a: () => Promise<Answer>, b: () => Promise<Answer>): Promise<string[]> {
  forge.close();
  const first = a();
  await until(() => forge.calls === 1);
  const second = b();
  await until(() => forge.calls === 2);
  forge.open();
  const answers = await Promise.all([first, second]);
  return answers.map((answer) => SubmitResponseSchema.parse(answer.body).submission_id);
}

async function reasonOf(id: string): Promise<string> {
  const answer = await desk.call("GET", `/desk/v1/submissions/${id}`, { token: alice });
  const s = SubmissionResponseSchema.parse(answer.body);
  return `${s.verdict ?? "judging"} ${s.reason ?? ""}`.trim();
}

describe("A1 one pull request per lease, under concurrency", () => {
  // Finding: `prConflict` is read when the submission is stored and a row only becomes `bound` when
  // its judgement is recorded, after the forge answers; two submissions in flight see no binding.
  it("two pull requests judged at the same time on one lease: one of them is lease_invalid", async () => {
    forge.pr(PR_URL, leaseBranch(lease), built.heads.good);
    forge.pr(PR_8, leaseBranch(lease), built.heads.atBudget);
    const ids = await overlapping(
      () => submit(alice, { lease, pr: PR_URL, head: built.heads.good }),
      () => submit(alice, { lease, pr: PR_8, head: built.heads.atBudget }),
    );
    const reasons = [await reasonOf(ids[0] ?? ""), await reasonOf(ids[1] ?? "")];
    expect(reasons).toContain("REJECTED lease_invalid");
  });

  it("one pull request judged at the same time on two leases: one of them is lease_invalid", async () => {
    const second = LeasedUnitSchema.parse((await desk.next(alice, { another: true })).body).lease.id;
    forge.pr(PR_URL, leaseBranch(lease), built.heads.good);
    const ids = await overlapping(
      () => submit(alice, { lease, pr: PR_URL, head: built.heads.good }),
      () => submit(alice, { lease: second, pr: PR_URL, head: built.heads.good }),
    );
    const reasons = [await reasonOf(ids[0] ?? ""), await reasonOf(ids[1] ?? "")];
    expect(reasons).toContain("REJECTED lease_invalid");
  });

  it("held: the same two pull requests one after the other: the second is lease_invalid", async () => {
    forge.pr(PR_URL, leaseBranch(lease), built.heads.good);
    forge.pr(PR_8, leaseBranch(lease), built.heads.atBudget);
    const one = await submit(alice, { lease, pr: PR_URL, head: built.heads.good });
    const two = await submit(alice, { lease, pr: PR_8, head: built.heads.atBudget });
    expect(await reasonOf(SubmitResponseSchema.parse(one.body).submission_id)).toBe("judging");
    expect(await reasonOf(SubmitResponseSchema.parse(two.body).submission_id)).toBe("REJECTED lease_invalid");
  });

  it("held: the same key sent twice at the same time is one submission", async () => {
    forge.pr(PR_URL, leaseBranch(lease), built.heads.good);
    const body = { lease, pr: PR_URL, head: built.heads.good };
    const ids = await overlapping(
      () => submit(alice, body, "same-key-adv-1"),
      () => submit(alice, body, "same-key-adv-1"),
    );
    expect(new Set(ids).size).toBe(1);
    expect(await reasonOf(ids[0] ?? "")).toBe("judging");
  });
});

describe("A9 a failed judge must not take the unit out of circulation", () => {
  // Finding: `holdUnit` moves the unit to `submitted` before the judge runs; when the judge throws
  // (500) and the lease then lapses, `expireLapsed` only reopens `leased` units and the repeat is
  // REJECTED lease_invalid, whose `giveBack` needs a live lease. Every submission ends judged, no
  // lease is live, and the unit stays `submitted`: nobody can take it again.
  it("a 500, then the lease lapses: the unit goes back to open and another agent can take it", async () => {
    forge.down = true;
    const failed = await submit(alice, { lease, pr: PR_URL, head: built.heads.good }, "outage-adv-1");
    expect(failed.status).toBe(500);
    forge.down = false;
    desk.clock.advance(16);
    forge.pr(PR_URL, leaseBranch(lease), built.heads.good);
    const again = await submit(alice, { lease, pr: PR_URL, head: built.heads.good }, "outage-adv-1");
    expect(await reasonOf(SubmitResponseSchema.parse(again.body).submission_id)).toBe("REJECTED lease_invalid");
    const bob = desk.agent("bob");
    const first = await desk.next(bob);
    const taken = await desk.next(bob, { another: true });
    expect(desk.store.unit("U-relief-0001")?.state).not.toBe("submitted");
    // `next` hands out the oldest open unit first, so the reopened U-relief-0001 may come either time.
    expect(JSON.stringify([first.body, taken.body])).toContain("U-relief-0001");
  });

  it("held: a REJECTED on a live lease gives the unit back to it", async () => {
    forge.pr(PR_URL, leaseBranch(lease), built.heads.github);
    await submit(alice, { lease, pr: PR_URL, head: built.heads.github });
    expect(desk.store.unit("U-relief-0001")?.state).toBe("leased");
  });
});
