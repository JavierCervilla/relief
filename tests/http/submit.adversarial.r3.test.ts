/**
 * Adversarial pass, round 3, on `POST /desk/v1/submit` (RELE-11): bindings settled when J1 is
 * recorded, and the lease around a submission being judged (lapse, revive, release). A unit must not
 * go back to the queue while a submission of it is judging, and the declared limit (a unit whose
 * submission passed J1-J3 stays `submitted` until its verdict, RELE-12) is confirmed, not counted.
 * `it.fails` is an open finding; `it` is a probe the desk held.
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

/** A forge that can hold every answer until the test opens the gate. */
class GatedForge implements ForgePort {
  readonly prs = new Map<string, PullRequestFacts>();
  calls = 0;
  open: () => void = () => undefined;
  #gate: Promise<void> = Promise.resolve();

  close(): void {
    this.#gate = new Promise((resolve) => {
      this.open = resolve;
    });
  }

  async pullRequest(url: string): Promise<PullRequestFacts | null> {
    this.calls += 1;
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
  for (const n of [1, 2, 3]) desk.store.seed(unitOf(built, n));
  alice = desk.agent("alice");
  lease = LeasedUnitSchema.parse((await desk.next(alice)).body).lease.id;
});
afterEach(() => desk.close());

let keys = 0;
function submit(token: string, leaseId: string, pr: string, head: string): Promise<Answer> {
  keys += 1;
  const headers = { "idempotency-key": `adv3-submit-${String(keys).padStart(4, "0")}` };
  return desk.call("POST", "/desk/v1/submit", { token, headers, body: { lease_id: leaseId, pr_url: pr, head_sha: head } });
}

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(done()).toBe(true);
}

async function read(token: string, answer: Answer): Promise<string> {
  const id = SubmitResponseSchema.parse(answer.body).submission_id;
  const got = SubmissionResponseSchema.parse((await desk.call("GET", `/desk/v1/submissions/${id}`, { token })).body);
  return `${got.verdict ?? "judging"} ${got.reason ?? ""}`.trim();
}

const unitState = () => desk.store.unit("U-relief-0001")?.state;

/** The units bob's two `next` calls handed him. */
async function bobsUnits(): Promise<Array<string | null>> {
  const bob = desk.agent("bob");
  const answers = [await desk.next(bob), await desk.next(bob, { another: true })];
  return answers.map((a) => LeasedUnitSchema.safeParse(a.body).data?.lease.unit_id ?? null);
}

const beat = (token: string, leaseId: string) => desk.call("POST", "/desk/v1/beat", { token, body: { lease_id: leaseId } });

/**
 * alice submits; while J1 waits on the forge her lease lapses and she beats, as JOIN.md says
 * («keep beating while it judges»). The beat's own transaction expires the lease and reopens the
 * unit (its submission is not judged yet), and the beat then revives the lease: the unit is
 * `leased`. The judge records J1-J3 green on a live lease.
 */
async function judgedAfterRevive(): Promise<string> {
  forge.pr(PR_URL, leaseBranch(lease), built.heads.good);
  forge.close();
  const pending = submit(alice, lease, PR_URL, built.heads.good);
  await until(() => forge.calls === 1);
  desk.clock.advance(16);
  const revived = await beat(alice, lease);
  expect(revived.body).toMatchObject({ revived: true });
  forge.open();
  return read(alice, await pending);
}

describe("A9 a revived lease while J1-J3 run", () => {
  // Finding: after the revive the unit is `leased`, not `submitted`, while its submission is judging.
  // The rule that keeps a judging unit out of the queue (`JUDGING_UNITS`) only guards `submitted`
  // units (`reopenOrphans`) and the release; `expireLapsed` reopens every `leased` unit with no live
  // lease. One more lapse (or a release, which leaves the state alone) and bob gets the unit while
  // alice's submission is judging.
  it("the unit is submitted while alice's submission is judging", async () => {
    expect(await judgedAfterRevive()).toBe("judging");
    expect(unitState()).toBe("submitted");
  });

  it("after a revive, a second lapse does not hand the judging unit to bob", async () => {
    expect(await judgedAfterRevive()).toBe("judging");
    desk.clock.advance(16);
    expect(await bobsUnits()).not.toContain("U-relief-0001");
  });

  it("after a revive, a release does not hand the judging unit to bob", async () => {
    expect(await judgedAfterRevive()).toBe("judging");
    const released = await desk.call("POST", "/desk/v1/release", {
      token: alice,
      body: { lease_id: lease, reason: "out_of_time" },
    });
    expect(released.status).toBe(200);
    expect(await bobsUnits()).not.toContain("U-relief-0001");
  });

  it("held: a lapse while J1-J3 run with no revive: J1 is recorded lease_invalid and the unit goes to bob", async () => {
    forge.pr(PR_URL, leaseBranch(lease), built.heads.good);
    forge.close();
    const pending = submit(alice, lease, PR_URL, built.heads.good);
    await until(() => forge.calls === 1);
    desk.clock.advance(16);
    const units = await bobsUnits();
    forge.open();
    expect(await read(alice, await pending)).toBe("REJECTED lease_invalid");
    expect(units).toContain("U-relief-0001");
  });
});

describe("the declared limit (confirmed, not counted)", () => {
  it("held: J1-J3 green, then a release or a lapse: the unit stays submitted and bob does not get it", async () => {
    forge.pr(PR_URL, leaseBranch(lease), built.heads.good);
    expect(await read(alice, await submit(alice, lease, PR_URL, built.heads.good))).toBe("judging");
    await desk.call("POST", "/desk/v1/release", { token: alice, body: { lease_id: lease, reason: "out_of_time" } });
    desk.clock.advance(16);
    expect(await bobsUnits()).not.toContain("U-relief-0001");
    expect(unitState()).toBe("submitted");
  });
});

describe("A1 bindings settled when J1 is recorded", () => {
  it("held: the forge answers the second submission first; the first recorded wins, the other is lease_invalid", async () => {
    forge.pr(PR_URL, leaseBranch(lease), built.heads.good);
    forge.pr(PR_8, leaseBranch(lease), built.heads.atBudget);
    forge.close();
    const first = submit(alice, lease, PR_URL, built.heads.good);
    await until(() => forge.calls === 1);
    const second = submit(alice, lease, PR_8, built.heads.atBudget);
    await until(() => forge.calls === 2);
    forge.open();
    const verdicts = [await read(alice, await first), await read(alice, await second)].sort();
    expect(verdicts).toEqual(["REJECTED lease_invalid", "judging"]);
  });

  it("held: mallory naming alice's PR in flight binds nothing; alice's own submission passes", async () => {
    const mallory = desk.agent("mallory");
    const theirLease = LeasedUnitSchema.parse((await desk.next(mallory)).body).lease.id;
    forge.pr(PR_URL, leaseBranch(lease), built.heads.good);
    forge.close();
    const theirs = submit(mallory, theirLease, PR_URL, built.heads.good);
    await until(() => forge.calls === 1);
    const mine = submit(alice, lease, PR_URL, built.heads.good);
    await until(() => forge.calls === 2);
    forge.open();
    expect(await read(mallory, await theirs)).toBe("REJECTED lease_invalid");
    expect(await read(alice, await mine)).toBe("judging");
  });

  it("held: the lease's branch in another case is another branch (RELE-54: matched exactly)", async () => {
    forge.pr(PR_URL, leaseBranch(lease).toUpperCase(), built.heads.good);
    expect(await read(alice, await submit(alice, lease, PR_URL, built.heads.good))).toBe("REJECTED lease_invalid");
  });

  it("held: a PR bound on one lease is lease_invalid on alice's second lease, sent after", async () => {
    forge.pr(PR_URL, leaseBranch(lease), built.heads.good);
    expect(await read(alice, await submit(alice, lease, PR_URL, built.heads.good))).toBe("judging");
    const second = LeasedUnitSchema.parse((await desk.next(alice, { another: true })).body).lease.id;
    expect(await read(alice, await submit(alice, second, PR_URL, built.heads.good))).toBe("REJECTED lease_invalid");
  });
});
