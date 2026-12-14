/**
 * `POST /desk/v1/submit` and `GET /desk/v1/submissions/:id` over HTTP (RELE-11), with a real temp
 * git repo behind the judge and a fake forge: 202 judging, the verdict of J1-J3 to the sender only,
 * the caps, the idempotent repeat, and what an outage of the judge's machinery leaves behind.
 */

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../src/desk/config.js";
import { ExecGitPort } from "../../src/desk/git-port.js";
import {
  ErrorResponseSchema,
  LeasedUnitSchema,
  SubmissionResponseSchema,
  SubmitResponseSchema,
} from "../../src/desk/protocol.js";
import { leaseBranch } from "../../src/desk/store/desk-store.js";
import { buildRepo, FakeJudgeChecks, FakeForge, PR_URL, unitOf, type Built } from "../desk/judge/scenarios.js";
import { DeskHttp } from "./helpers.js";

let built: Built;
let forge: FakeForge;
let desk: DeskHttp;
let alice = "";
let lease = "";

beforeAll(() => {
  built = buildRepo();
});
afterAll(() => built.repo.dispose());
beforeEach(async () => {
  forge = new FakeForge();
  const judge = { config: loadDeskConfig("desk.config.json"), git: new ExecGitPort(built.repo.dir), forge, checks: new FakeJudgeChecks() };
  desk = await DeskHttp.start(undefined, judge);
  desk.store.seed(unitOf(built));
  alice = desk.agent("alice");
  lease = LeasedUnitSchema.parse((await desk.next(alice)).body).lease.id;
});
afterEach(() => desk.close());

let keys = 0;
function submit(token: string, head: string, options: { idem?: string; lease?: string; pr?: string } = {}) {
  keys += 1;
  const headers = { "idempotency-key": options.idem ?? `submit-key-${String(keys).padStart(4, "0")}` };
  const body = { lease_id: options.lease ?? lease, pr_url: options.pr ?? PR_URL, head_sha: head };
  return desk.call("POST", "/desk/v1/submit", { token, body, headers });
}

async function submitted(token: string, head: string, idem?: string): Promise<string> {
  const answer = await submit(token, head, idem === undefined ? {} : { idem });
  expect(answer.status).toBe(202);
  const body = SubmitResponseSchema.parse(answer.body);
  expect(body.state).toBe("judging");
  return body.submission_id;
}

async function read(token: string, id: string) {
  const answer = await desk.call("GET", `/desk/v1/submissions/${id}`, { token });
  expect(answer.status).toBe(200);
  return SubmissionResponseSchema.parse(answer.body);
}

const unitState = () => desk.store.unit("U-relief-0001")?.state;

describe("submit", () => {
  it("202 judging; J1-J3 green keep it judging, J4-J6 pending, the unit submitted", async () => {
    forge.open(PR_URL, leaseBranch(lease), built.heads.good);
    const id = await submitted(alice, built.heads.good);
    const submission = await read(alice, id);
    expect(submission).toMatchObject({ verdict: null, reason: null, head_sha: built.heads.good });
    expect(submission.steps.map((s) => s.status)).toEqual(["pass", "pass", "pass", "pending", "pending", "pending"]);
    expect(unitState()).toBe("submitted");
  });

  it("a pull request touching .github/ is REJECTED protected_path, and the unit goes back to the lease", async () => {
    forge.open(PR_URL, leaseBranch(lease), built.heads.github);
    const submission = await read(alice, await submitted(alice, built.heads.github));
    expect(submission).toMatchObject({ verdict: "REJECTED", reason: "protected_path" });
    expect(unitState()).toBe("leased");
  });

  it("someone else's lease is REJECTED lease_invalid, the unit does not move", async () => {
    forge.open(PR_URL, leaseBranch(lease), built.heads.good);
    const mallory = desk.agent("mallory");
    const submission = await read(mallory, await submitted(mallory, built.heads.good));
    expect(submission).toMatchObject({ verdict: "REJECTED", reason: "lease_invalid" });
    expect(unitState()).toBe("leased");
  });

  it("a pull request on another lease's branch is REJECTED lease_invalid", async () => {
    forge.open(PR_URL, leaseBranch("L-0000000000"), built.heads.good);
    const submission = await read(alice, await submitted(alice, built.heads.good));
    expect(submission).toMatchObject({ verdict: "REJECTED", reason: "lease_invalid" });
  });

  it("a 4th submission on the lease is 400", async () => {
    for (const scenario of ["outside", "github", "lockfile"] as const) {
      forge.open(PR_URL, leaseBranch(lease), built.heads[scenario]);
      await submitted(alice, built.heads[scenario]);
    }
    forge.open(PR_URL, leaseBranch(lease), built.heads.good);
    const answer = await submit(alice, built.heads.good);
    expect(answer.status).toBe(400);
    expect(ErrorResponseSchema.parse(answer.body).message).toMatch(/3 submissions/);
  });

  it("the same Idempotency-Key repeats the same submission; the same head with another key is 400", async () => {
    forge.open(PR_URL, leaseBranch(lease), built.heads.outside);
    const id = await submitted(alice, built.heads.outside, "repeat-key-1");
    expect(await submitted(alice, built.heads.outside, "repeat-key-1")).toBe(id);
    const other = await submit(alice, built.heads.outside);
    expect(other.status).toBe(400);
    expect(ErrorResponseSchema.parse(other.body).message).toContain(id);
  });

  it("a judged submission repeated is not judged again: a forge outage does not touch it", async () => {
    forge.open(PR_URL, leaseBranch(lease), built.heads.good);
    const id = await submitted(alice, built.heads.good, "judged-key-1");
    forge.down = true;
    expect(await submitted(alice, built.heads.good, "judged-key-1")).toBe(id);
  });

  it("without an Idempotency-Key, or with a body outside the contract, is 400", async () => {
    const body = { lease_id: lease, pr_url: PR_URL, head_sha: built.heads.good };
    expect((await desk.call("POST", "/desk/v1/submit", { token: alice, body })).status).toBe(400);
    expect((await submit(alice, "HEAD")).status).toBe(400);
  });

  it("a forge outage is 500 internal_error, the submission stays judging, and the same key judges it again", async () => {
    forge.down = true;
    const failed = await submit(alice, built.heads.good, { idem: "outage-key-1" });
    expect(failed.status).toBe(500);
    expect(failed.body).toEqual({ error: "internal_error", message: "internal error" });
    forge.down = false;
    forge.open(PR_URL, leaseBranch(lease), built.heads.rebased);
    const answer = await submit(alice, built.heads.rebased, { idem: "outage-key-2" });
    const rebased = SubmitResponseSchema.parse(answer.body).submission_id;
    expect((await read(alice, rebased)).reason).toBe("not_descendant");
    forge.open(PR_URL, leaseBranch(lease), built.heads.good);
    const id = await submitted(alice, built.heads.good, "outage-key-1");
    expect((await read(alice, id)).steps[2]).toEqual({ step: "J3", status: "pass" });
  });
});

describe("one GitHub account shared by every agent (RELE-54)", () => {
  const PR_8 = "https://github.com/javiercervilla/relief/pull/8";

  it("a pull request belongs to the lease its head branch names, whoever's account opened it", async () => {
    desk.store.seed(unitOf(built, 2));
    const bob = desk.agent("bob");
    const bobLease = LeasedUnitSchema.parse((await desk.next(bob)).body).lease.id;
    // Alice opens a pull request on bob's lease branch: the forge cannot tell the two apart.
    forge.open(PR_8, leaseBranch(bobLease), built.heads.good);
    const onHers = await submit(alice, built.heads.good, { pr: PR_8 });
    const hers = SubmitResponseSchema.parse(onHers.body).submission_id;
    expect(await read(alice, hers)).toMatchObject({ verdict: "REJECTED", reason: "lease_invalid" });
    const onBobs = await submit(alice, built.heads.good, { pr: PR_8, lease: bobLease });
    expect(await read(alice, SubmitResponseSchema.parse(onBobs.body).submission_id)).toMatchObject({ reason: "lease_invalid" });
    const theirs = await submit(bob, built.heads.good, { pr: PR_8, lease: bobLease });
    expect(theirs.status).toBe(202);
    const judged = await read(bob, SubmitResponseSchema.parse(theirs.body).submission_id);
    expect(judged).toMatchObject({ verdict: null, reason: null });
    expect(judged.steps.slice(0, 3).map((s) => s.status)).toEqual(["pass", "pass", "pass"]);
  });
});

describe("GET /desk/v1/submissions/:id", () => {
  it("is for its sender only: anyone else, or an unknown id, gets 404; a malformed id 400", async () => {
    forge.open(PR_URL, leaseBranch(lease), built.heads.good);
    const id = await submitted(alice, built.heads.good);
    expect((await desk.call("GET", `/desk/v1/submissions/${id}`, { token: desk.agent("bob") })).status).toBe(404);
    expect((await desk.call("GET", "/desk/v1/submissions/S-0000000000", { token: alice })).status).toBe(404);
    expect((await desk.call("GET", "/desk/v1/submissions/nope", { token: alice })).status).toBe(400);
  });

  it("checks the agent headers and the scope like every agent route", async () => {
    expect((await desk.call("GET", "/desk/v1/submissions/S-0000000000", { token: alice, agent: false })).status).toBe(400);
    const reader = desk.tokens.mint("reader");
    expect((await desk.call("GET", "/desk/v1/submissions/S-0000000000", { token: reader })).status).toBe(403);
    expect((await desk.call("POST", "/desk/v1/submit", { token: reader, body: {} })).status).toBe(403);
  });
});

describe("a desk with no judge", () => {
  it("answers 503 to submit and stores nothing", async () => {
    const bare = await DeskHttp.start();
    try {
      bare.store.seed(unitOf(built));
      const token = bare.agent("alice");
      const id = LeasedUnitSchema.parse((await bare.next(token)).body).lease.id;
      const body = { lease_id: id, pr_url: PR_URL, head_sha: built.heads.good };
      const headers = { "idempotency-key": "no-judge-key-1" };
      const answer = await bare.call("POST", "/desk/v1/submit", { token, body, headers });
      expect(answer.status).toBe(503);
      expect(bare.store.unit("U-relief-0001")?.state).toBe("leased");
    } finally {
      await bare.close();
    }
  });
});
