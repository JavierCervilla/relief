/**
 * Adversarial pass, round 2, on `POST /desk/v1/submit` (RELE-11): the reservation a submission takes
 * at submit (`bound = 2`) and `reopenOrphans`. A reservation must never let one agent lock another's
 * pull request, and a unit must not go back to the queue while a submission of it is (or is about to
 * be) judging. `it.fails` is an open finding; `it` is a probe the desk held.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../src/desk/config.js";
import { ExecGitPort } from "../../src/desk/git-port.js";
import type { ForgePort, PullRequestFacts } from "../../src/desk/ports.js";
import { LeasedUnitSchema, SubmissionResponseSchema, SubmitResponseSchema } from "../../src/desk/protocol.js";
import { leaseBranch } from "../../src/desk/store/desk-store.js";
import { buildRepo, FakeJudgeChecks, PR_URL, unitOf, type Built } from "../desk/judge/scenarios.js";
import { DeskHttp, type Answer } from "./helpers.js";

/** A forge that can hold every answer until the test opens the gate, or be down. */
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
let mallory = "";
let aliceLease = "";
let malloryLease = "";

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
  desk.store.seed(unitOf(built, 3));
  alice = desk.agent("alice");
  mallory = desk.agent("mallory");
  aliceLease = LeasedUnitSchema.parse((await desk.next(alice)).body).lease.id;
  malloryLease = LeasedUnitSchema.parse((await desk.next(mallory)).body).lease.id;
});
afterEach(() => desk.close());

let keys = 0;
function submit(token: string, lease: string, head: string, idem?: string): Promise<Answer> {
  keys += 1;
  const headers = { "idempotency-key": idem ?? `adv2-submit-${String(keys).padStart(4, "0")}` };
  return desk.call("POST", "/desk/v1/submit", { token, headers, body: { lease_id: lease, pr_url: PR_URL, head_sha: head } });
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

const unitState = (id: string) => desk.store.unit(id)?.state;

/** The units bob's two `next` calls handed him. */
async function bobsUnits(): Promise<Array<string | null>> {
  const bob = desk.agent("bob");
  const answers = [await desk.next(bob), await desk.next(bob, { another: true })];
  return answers.map((a) => LeasedUnitSchema.safeParse(a.body).data?.lease.unit_id ?? null);
}

describe("A7 a reservation must not lock someone else's pull request", () => {
  // Finding: `caseOf` reserves (bound = 2) the pull request a sender names on any live lease of
  // theirs before the forge says whose it is. A 500 leaves that reservation in place for as long as
  // the sender's lease lives, and prConflict honours it: mallory names alice's PR #7 during a forge
  // outage, and alice's own submission of #7 is REJECTED lease_invalid (and its head is spent).
  it("mallory's 500 on alice's PR does not make alice's submission of it lease_invalid", async () => {
    forge.pr(PR_URL, leaseBranch(aliceLease), built.heads.good);
    forge.down = true;
    expect((await submit(mallory, malloryLease, built.heads.good)).status).toBe(500);
    forge.down = false;
    const answer = await submit(alice, aliceLease, built.heads.good);
    expect(await read(alice, answer)).toBe("judging");
  });

  // Same reservation, no outage: mallory's submission of alice's PR is waiting on the forge when
  // alice submits it; alice's J1 reads that reservation and refuses her own pull request.
  it("mallory's in-flight submission of alice's PR does not make alice's submission lease_invalid", async () => {
    forge.pr(PR_URL, leaseBranch(aliceLease), built.heads.good);
    forge.close();
    const theirs = submit(mallory, malloryLease, built.heads.good);
    await until(() => forge.calls === 1);
    const mine = submit(alice, aliceLease, built.heads.good);
    await until(() => forge.calls === 2);
    forge.open();
    const [malloryAnswer, aliceAnswer] = await Promise.all([theirs, mine]);
    expect(await read(mallory, malloryAnswer)).toBe("REJECTED lease_invalid");
    expect(await read(alice, aliceAnswer)).toBe("judging");
  });

  it("held: once mallory's submission is judged, the reservation goes and alice's PR is hers", async () => {
    forge.pr(PR_URL, leaseBranch(aliceLease), built.heads.good);
    expect(await read(mallory, await submit(mallory, malloryLease, built.heads.good))).toBe("REJECTED lease_invalid");
    expect(await read(alice, await submit(alice, aliceLease, built.heads.good))).toBe("judging");
  });

  it("held: a reservation left by a 500 stops counting once its lease lapses", async () => {
    forge.pr(PR_URL, leaseBranch(aliceLease), built.heads.good);
    forge.down = true;
    expect((await submit(mallory, malloryLease, built.heads.good)).status).toBe(500);
    forge.down = false;
    desk.clock.advance(16);
    const fresh = LeasedUnitSchema.parse((await desk.next(alice, { another: true })).body).lease.id;
    forge.pr(PR_URL, leaseBranch(fresh), built.heads.good);
    expect(await read(alice, await submit(alice, fresh, built.heads.good))).toBe("judging");
  });
});

describe("A9 a unit goes back to the queue only when no submission of it is judging", () => {
  // Finding: `releaseLease` sets the unit `open` whatever its state; after J1-J3 passed the unit is
  // `submitted` and its submission is judging, which `reopenOrphans` says keeps the unit until its
  // verdict. A release (an agent told to stop) hands it to the next agent while it is being judged.
  it("a release after J1-J3 passed does not give the unit to another agent", async () => {
    forge.pr(PR_URL, leaseBranch(aliceLease), built.heads.good);
    expect(await read(alice, await submit(alice, aliceLease, built.heads.good))).toBe("judging");
    const released = await desk.call("POST", "/desk/v1/release", {
      token: alice,
      body: { lease_id: aliceLease, reason: "out_of_time" },
    });
    expect(released.status).toBe(200);
    expect(await bobsUnits()).not.toContain("U-relief-0001");
  });

  // Finding: the lease lapses while J1-J3 wait on the forge; the next transaction's `reopenOrphans`
  // sees a submission not judged yet and reopens the unit, bob leases it, and then the judge records
  // J1-J3 green on alice's submission (its unit was read at submit). The unit ends leased to bob with
  // a submission of alice's judging on it.
  it("a lease that lapses while J1-J3 run: the unit is not both leased to bob and judging alice's", async () => {
    forge.pr(PR_URL, leaseBranch(aliceLease), built.heads.good);
    forge.close();
    const pending = submit(alice, aliceLease, built.heads.good);
    await until(() => forge.calls === 1);
    desk.clock.advance(16);
    const units = await bobsUnits();
    forge.open();
    const verdict = await read(alice, await pending);
    const bobHasIt = units.includes("U-relief-0001");
    expect({ bobHasIt, verdict }).not.toEqual({ bobHasIt: true, verdict: "judging" });
  });

  it("held: J1-J3 green and then a lapse keep the unit submitted; bob does not get it", async () => {
    forge.pr(PR_URL, leaseBranch(aliceLease), built.heads.good);
    expect(await read(alice, await submit(alice, aliceLease, built.heads.good))).toBe("judging");
    desk.clock.advance(16);
    expect(await bobsUnits()).not.toContain("U-relief-0001");
    expect(unitState("U-relief-0001")).toBe("submitted");
  });

  it("held: a REJECTED on a lapsed lease leaves the unit open, and alice's beat cannot take it back once bob has it", async () => {
    forge.pr(PR_URL, leaseBranch(aliceLease), built.heads.github);
    forge.down = true;
    expect((await submit(alice, aliceLease, built.heads.github, "adv2-outage-1")).status).toBe(500);
    forge.down = false;
    desk.clock.advance(16);
    expect(await read(alice, await submit(alice, aliceLease, built.heads.github, "adv2-outage-1"))).toBe(
      "REJECTED lease_invalid",
    );
    expect(unitState("U-relief-0001")).toBe("open");
    expect(await bobsUnits()).toContain("U-relief-0001");
    const beat = await desk.call("POST", "/desk/v1/beat", { token: alice, body: { lease_id: aliceLease } });
    expect(beat.status).toBe(410);
  });
});
