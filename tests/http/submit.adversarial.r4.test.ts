/**
 * Adversarial pass, round 4, on `holdForVerdict` (RELE-11, H7): once J1-J3 pass the unit is
 * `submitted`, and a unit whose submission is judging must not reach another agent by any ordering
 * of release, beat, lapse, repeat or a second submission; nor may the hold move a unit that left the
 * lease while the judge worked. `it.fails` is an open finding; `it` is a probe the desk held. The
 * first finding (H9) is closed in RELE-12: an I12 release is refused while a submission judges.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { approvalHash } from "../../src/desk/approval-hash.js";
import { loadDeskConfig } from "../../src/desk/config.js";
import { ExecGitPort } from "../../src/desk/git-port.js";
import type { ForgePort, PullRequestFacts } from "../../src/desk/ports.js";
import { LeasedUnitSchema, SubmissionResponseSchema, SubmitResponseSchema } from "../../src/desk/protocol.js";
import { leaseBranch } from "../../src/desk/store/desk-store.js";
import { UnitSchema } from "../../src/desk/unit.js";
import type { JudgeDeps } from "../../src/desk/judge/judge.js";
import { judgeTick } from "../../src/desk/judge/tick.js";
import { buildRepo, FakeJudgeChecks, PR_URL, reportOf, unitOf, type Built } from "../desk/judge/scenarios.js";
import { DeskHttp, type Answer } from "./helpers.js";

const PR_8 = "https://github.com/javiercervilla/relief/pull/8";
const U1 = "U-relief-0001";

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
let checks: FakeJudgeChecks;
let judgeDeps: JudgeDeps;
let desk: DeskHttp;
let alice = "";
let lease = "";

beforeAll(() => {
  built = buildRepo();
});
afterAll(() => built.repo.dispose());
beforeEach(async () => {
  forge = new GatedForge();
  checks = new FakeJudgeChecks();
  judgeDeps = { config: loadDeskConfig("desk.config.json"), git: new ExecGitPort(built.repo.dir), forge, checks, runs: checks };
  desk = await DeskHttp.start(undefined, judgeDeps);
  for (const n of [1, 2, 3]) desk.store.seed(unitOf(built, n));
  alice = desk.agent("alice");
  lease = LeasedUnitSchema.parse((await desk.next(alice)).body).lease.id;
});
afterEach(() => desk.close());

let keys = 0;
function submit(pr: string, head: string, idem?: string): Promise<Answer> {
  keys += 1;
  const headers = { "idempotency-key": idem ?? `adv4-submit-${String(keys).padStart(4, "0")}` };
  return desk.call("POST", "/desk/v1/submit", { token: alice, headers, body: { lease_id: lease, pr_url: pr, head_sha: head } });
}

async function until(done: () => boolean): Promise<void> {
  for (let i = 0; i < 500 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 5));
  expect(done()).toBe(true);
}

async function read(answer: Answer): Promise<string> {
  const id = SubmitResponseSchema.parse(answer.body).submission_id;
  const got = SubmissionResponseSchema.parse((await desk.call("GET", `/desk/v1/submissions/${id}`, { token: alice })).body);
  return `${got.verdict ?? "judging"} ${got.reason ?? ""}`.trim();
}

const state = () => desk.store.unit(U1)?.state;
const release = (reason: string) =>
  desk.call("POST", "/desk/v1/release", { token: alice, body: { lease_id: lease, reason } });

/** The units bob's two `next` calls handed him. */
async function bobsUnits(): Promise<Array<string | null>> {
  const bob = desk.agent("bob");
  const answers = [await desk.next(bob), await desk.next(bob, { another: true })];
  return answers.map((a) => LeasedUnitSchema.safeParse(a.body).data?.lease.unit_id ?? null);
}

/** alice's submission of PR #7 at `good`, J1-J3 green: the unit is held for its verdict. */
async function judging(): Promise<void> {
  forge.pr(PR_URL, leaseBranch(lease), built.heads.good);
  expect(await read(await submit(PR_URL, built.heads.good, "adv4-judging-1"))).toBe("judging");
  expect(state()).toBe("submitted");
}

describe("A9 a judging unit must not reach another agent", () => {
  // H9 (closed in RELE-12): a release with a reason that takes the unit out of circulation
  // (`test_wrong`, `spec_ambiguous`, `missing_dependency`, `env_broken`) used to `unpublish` the
  // judging unit; re-approved by the human, `promoteReady` opened it and bob took it while alice's
  // submission still judged. The promise: bob never gets a unit being judged.
  it.each(["test_wrong", "spec_ambiguous", "missing_dependency", "env_broken"])(
    "release %s while a submission judges: 400, the unit stays submitted, nothing to re-approve, bob does not get it",
    async (reason) => {
      await judging();
      const refused = await release(reason);
      expect(refused.status).toBe(400);
      expect(refused.body.message).toBe("a submission of this lease is being judged: wait for its verdict");
      expect(state()).toBe("submitted");
      const unit = UnitSchema.parse(desk.store.unit(U1));
      const publisher = { by: "maintainer", sub: "user_01A", approved_hash: approvalHash(unit) };
      expect(desk.store.publish(U1, publisher)).toEqual({ error: "not_proposed" });
      expect(await bobsUnits()).not.toContain(U1);
    },
  );

  it("after the verdict, the same release test_wrong takes the unit out of circulation", async () => {
    await judging();
    checks.reports.set(built.heads.good, reportOf(built.heads.good, ["failed", "failed", "failed"]));
    await judgeTick(desk.store, judgeDeps, desk.clock.now());
    expect(state()).toBe("leased");
    expect((await release("test_wrong")).status).toBe(200);
    expect(state()).toBe("proposed");
    expect(await bobsUnits()).not.toContain(U1);
  });

  it("held: the winner is held, then the loser (PR #8, same lease) is REJECTED: giveBack leaves it submitted", async () => {
    forge.pr(PR_URL, leaseBranch(lease), built.heads.good);
    forge.pr(PR_8, leaseBranch(lease), built.heads.atBudget);
    forge.close();
    const winner = submit(PR_URL, built.heads.good);
    await until(() => forge.calls === 1);
    const loser = submit(PR_8, built.heads.atBudget);
    await until(() => forge.calls === 2);
    forge.open();
    const verdicts = [await read(await winner), await read(await loser)].sort();
    expect(verdicts).toEqual(["REJECTED lease_invalid", "judging"]);
    expect(state()).toBe("submitted");
    expect(await bobsUnits()).not.toContain(U1);
  });

  it("held: a later head on the same PR REJECTED at J3 leaves the held unit submitted", async () => {
    await judging();
    forge.pr(PR_URL, leaseBranch(lease), built.heads.github);
    expect(await read(await submit(PR_URL, built.heads.github))).toBe("REJECTED protected_path");
    expect(state()).toBe("submitted");
  });

  it("held: after the hold, a lapse and alice's beat: 410, the unit stays submitted, bob does not get it", async () => {
    await judging();
    desk.clock.advance(16);
    const beat = await desk.call("POST", "/desk/v1/beat", { token: alice, body: { lease_id: lease } });
    expect(beat.status).toBe(410);
    expect(await bobsUnits()).not.toContain(U1);
    expect(state()).toBe("submitted");
  });

  it("held: the same key repeated after a lapse changes nothing", async () => {
    await judging();
    desk.clock.advance(16);
    expect(await read(await submit(PR_URL, built.heads.good, "adv4-judging-1"))).toBe("judging");
    expect(state()).toBe("submitted");
    expect(await bobsUnits()).not.toContain(U1);
  });

  it("held: release out_of_time after the hold keeps it submitted", async () => {
    await judging();
    expect((await release("out_of_time")).status).toBe(200);
    expect(await bobsUnits()).not.toContain(U1);
  });
});

describe("A9 the hold must not move a unit that left the lease while the judge worked", () => {
  async function inFlight(during: () => Promise<void>): Promise<string> {
    forge.pr(PR_URL, leaseBranch(lease), built.heads.good);
    forge.close();
    const pending = submit(PR_URL, built.heads.good);
    await until(() => forge.calls === 1);
    await during();
    forge.open();
    return read(await pending);
  }

  it("held: released during the judge: J1 is lease_invalid and the unit stays open (bob gets it, nothing judging)", async () => {
    const verdict = await inFlight(async () => {
      expect((await release("out_of_time")).status).toBe(200);
    });
    expect(verdict).toBe("REJECTED lease_invalid");
    expect(state()).toBe("open");
  });

  it("held: withdrawn by the human during the judge: lease_invalid, and it stays withdrawn", async () => {
    const verdict = await inFlight(async () => {
      expect(desk.store.withdraw(U1)).toBe(true);
    });
    expect(verdict).toBe("REJECTED lease_invalid");
    expect(state()).toBe("withdrawn");
  });

  it("held: released test_wrong during the judge: lease_invalid, and it stays proposed", async () => {
    const verdict = await inFlight(async () => {
      expect((await release("test_wrong")).status).toBe(200);
    });
    expect(verdict).toBe("REJECTED lease_invalid");
    expect(state()).toBe("proposed");
  });

  it("held: lapsed and taken by bob during the judge: lease_invalid, bob keeps it leased", async () => {
    let units: Array<string | null> = [];
    const verdict = await inFlight(async () => {
      desk.clock.advance(16);
      units = await bobsUnits();
    });
    expect(units).toContain(U1);
    expect(verdict).toBe("REJECTED lease_invalid");
    expect(state()).toBe("leased");
  });
});
