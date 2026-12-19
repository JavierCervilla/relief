/**
 * The adversary's routes over HTTP (RELE-13): the `adversary` scope and its token, the queue of
 * submissions waiting for J6, and a delivery checked against a real temp git repo before anything is
 * stored (only added plain test files on a commit whose only parent is the head, exactly the new
 * repros plus the ratchet, the ratchet unchanged).
 */

import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../src/desk/config.js";
import { ExecGitPort } from "../../src/desk/git-port.js";
import { AdversarialPendingSchema, ErrorResponseSchema, ReproDeliveryResponseSchema } from "../../src/desk/protocol.js";
import type { Judgement } from "../../src/desk/store/desk-store.js";
import { SqliteTokenStore } from "../../src/desk/store/token-store.js";
import { runTokenCli } from "../../src/http/token-cli.js";
import { FakeForge, FakeJudgeChecks, judgePorts, LATE_NUL, PR_URL, TempRepo } from "../desk/judge/scenarios.js";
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
/** The head of the submission under test: `first`, or `other` once a ratchet is set up. */
let head = "";
/** Commits on `head` (or on `other` for `notOnHead`), by scenario. */
const c: Record<string, string> = {};

beforeAll(() => {
  repo = new TempRepo();
  repo.write("src/a.ts", "export const a = 1;\n");
  repo.write("tests/old.test.ts", "it('old', () => {});\n");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "head");
  first = repo.git("rev-parse", "HEAD");
  other = repo.commitOn(first, () => repo.write("src/a.ts", "export const a = 2;\n"));
  const on = (change: () => void) => repo.commitOn(first, change);
  c.good = on(() => repo.write(REPRO, BODY));
  c.ratchetOnly = on(() => repo.write(RATCHET, "it('ratchet', () => {});\n"));
  c.notOnHead = repo.commitOn(other, () => repo.write(REPRO, BODY));
  c.modifies = on(() => {
    repo.write(REPRO, BODY);
    repo.write("tests/old.test.ts", "it('old', () => { throw new Error(); });\n");
  });
  c.outsideGlobs = on(() => {
    repo.write(REPRO, BODY);
    repo.write("src/helper.ts", "export {};\n");
  });
  c.binary = on(() => repo.write(REPRO, LATE_NUL));
  c.symlink = on(() => {
    mkdirSync(join(repo.dir, "tests/desk"), { recursive: true });
    symlinkSync("../old.test.ts", join(repo.dir, REPRO));
  });
  c.executable = on(() => {
    repo.write(REPRO, BODY);
    chmodSync(join(repo.dir, REPRO), 0o755);
  });
  c.extra = on(() => {
    repo.write(REPRO, BODY);
    repo.write("tests/desk/extra.test.ts", BODY);
  });
  c.empty = on(() => undefined);
  c.merge = repo.git("commit-tree", `${c.good}^{tree}`, "-p", first, "-p", other, "-m", "two parents");
});
afterAll(() => repo.dispose());

let desk: DeskHttp;
let judge: { config: ReturnType<typeof loadDeskConfig>; git: ExecGitPort; forge: FakeForge; checks: FakeJudgeChecks; runs: FakeJudgeChecks };
let eve = "";
let submission = "";
beforeEach(async () => {
  judge = { config: loadDeskConfig("desk.config.json"), git: new ExecGitPort(repo.dir), forge: new FakeForge(), ...judgePorts() };
  desk = await DeskHttp.start(undefined, judge);
  eve = desk.tokens.mint("adversary", "eve");
  head = first;
  submission = waitingSubmission("alice", 1);
});
afterEach(() => desk.close());

let keys = 0;
/** `handle` takes unit `n` and sends a submission of `head` whose J1-J5 passed. */
function waitingSubmission(handle: string, n: number, judgement: Judgement = GREEN): string {
  desk.store.seed(unitFixture(n));
  keys += 1;
  const next = desk.store.next({ handle, idempotencyKey: `adv-next-${keys}`, request: { another: true }, agent: { model: "m", harness: "h" } });
  if (next.lease === null) throw new Error(next.why);
  const sent = desk.store.submit({ handle, idempotencyKey: `adv-sub-${keys}`, request: { lease_id: next.lease.id, pr_url: PR_URL, head_sha: head } });
  if ("error" in sent) throw new Error(sent.error);
  desk.store.recordJudgement(sent.submission.id, PASSED);
  if (judgement !== PASSED) desk.store.recordVerdict(sent.submission.id, judgement);
  return sent.submission.id;
}

const repro = (path = REPRO) => ({ path, test_id: "a beat > revives", class: "regression", claim: "a beat revives a lapsed lease" });

function body(extra: Record<string, unknown> = {}) {
  return { schema: "relevo.desk.repros/v1", submission_id: submission, head_sha: head, repro_commit: c.good, repros: [repro()], ...extra };
}

const deliver = (payload: unknown, token = eve) => desk.call("POST", "/desk/v1/adversarial/repros", { token, body: payload, agent: false });
const pending = (token = eve) => desk.call("GET", "/desk/v1/adversarial/pending", { token, agent: false });
const delivered = () => desk.store.pendingAdversarial().find((p) => p.id === submission)?.delivery ?? null;

async function refused(payload: unknown, why: RegExp): Promise<void> {
  const answer = await deliver(payload);
  expect(answer.status).toBe(400);
  expect(ErrorResponseSchema.parse(answer.body)).toMatchObject({ error: "bad_request", message: expect.stringMatching(why) });
  expect(delivered()).toBeNull();
}

/** Puts RATCHET in the unit's ratchet: an earlier submission of the unit broke on it. */
function ratchet(): void {
  const earlier = submission;
  expect(desk.store.deliverRepros({ adversary: "eve", delivery: body({ repro_commit: c.ratchetOnly, repros: [repro(RATCHET)] }) as never, blobs: { [RATCHET]: repo.git("rev-parse", `${c.ratchetOnly}:${RATCHET}`) } })).toBe("recorded");
  const id = desk.store.pendingAdversarial().find((p) => p.id === earlier)?.delivery?.repros[0]?.id ?? "";
  desk.store.recordAdversarial(earlier, BREAK, [{ id, status: "kept" }], seen(desk.store, earlier));
  keys += 1;
  const lease = desk.store.status("alice").leases[0]?.id ?? "";
  const sent = desk.store.submit({ handle: "alice", idempotencyKey: `adv-sub-${keys}`, request: { lease_id: lease, pr_url: PR_URL, head_sha: other } });
  if ("error" in sent) throw new Error(sent.error);
  desk.store.recordJudgement(sent.submission.id, PASSED);
  desk.store.recordVerdict(sent.submission.id, GREEN);
  submission = sent.submission.id;
  head = other;
}

describe("the adversary scope", () => {
  it("an adversary token on an agent route is 403, and an agent token on the adversary routes too", async () => {
    expect((await desk.next(eve)).status).toBe(403);
    expect((await desk.call("GET", "/desk/v1/status", { token: eve })).status).toBe(403);
    expect((await desk.call("GET", "/desk/v1/join", { token: eve })).status).toBe(403);
    const alice = desk.agent("alice");
    expect((await pending(alice)).status).toBe(403);
    expect((await deliver(body(), alice)).status).toBe(403);
    expect((await pending(desk.tokens.mint("human"))).status).toBe(403);
  });

  it("needs no agent headers, and is rate-limited by handle", async () => {
    expect((await pending()).status).toBe(200);
    const second = desk.tokens.mint("adversary", "Eve");
    const burst = await desk.call("GET", "/desk/v1/adversarial/pending", { token: second, agent: false, burst: true });
    expect(burst.status).toBe(429);
  });

  it("desk-token mints an adversary token only with a handle", () => {
    const dir = mkdtempSync(join(tmpdir(), "desk-token-adv-"));
    try {
      const db = join(dir, "desk.db");
      const cli = (argv: string[]) => runTokenCli(argv, { out: () => undefined, err: () => undefined, env: {} });
      expect(cli(["--scope", "adversary", "--db", db])).toBe(1);
      const out: string[] = [];
      expect(runTokenCli(["--scope", "adversary", "--handle", "Eve", "--db", db], { out: (t) => out.push(t), err: () => undefined, env: {} })).toBe(0);
      const tokens = new SqliteTokenStore({ path: db, clock: () => new Date() });
      expect(tokens.authenticate(out.join("").trim())).toEqual({ scope: "adversary", handle: "eve" });
      tokens.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("GET /desk/v1/adversarial/pending", () => {
  it("lists the submissions waiting for a delivery, never the adversary's own", async () => {
    waitingSubmission("eve", 2);
    waitingSubmission("bob", 3, PASSED);
    const answer = await pending();
    expect(answer.status).toBe(200);
    const listed = AdversarialPendingSchema.parse(answer.body).pending;
    expect(listed.map((p) => [p.submission_id, p.head_sha, p.branch])).toEqual([[submission, head, `relevo/repros/${submission}`]]);
  });
});

describe("POST /desk/v1/adversarial/repros", () => {
  it("202 judging; the same delivery again is 202 too, another one is 400", async () => {
    const answer = await deliver(body());
    expect(answer.status).toBe(202);
    expect(ReproDeliveryResponseSchema.parse(answer.body)).toEqual({ state: "judging" });
    expect(delivered()).toMatchObject({ adversary: "eve", repro_commit: c.good, repros: [{ path: REPRO, status: "pending" }] });
    expect((await deliver(body())).status).toBe(202);
    const again = await deliver(body({ repros: [{ ...repro(), claim: "something else" }] }));
    expect(again.status).toBe(400);
    expect(ErrorResponseSchema.parse(again.body).message).toBe("this submission already has another delivery");
    expect(desk.store.pendingAdversarial()[0]?.delivery?.repros).toHaveLength(1);
  });

  it("stores each new repro with its blob id in repro_commit", async () => {
    expect((await deliver(body())).status).toBe(202);
    const id = delivered()?.repros[0]?.id ?? "";
    desk.store.recordAdversarial(submission, BREAK, [{ id, status: "kept" }], seen(desk.store, submission));
    const later = waitingSubmission("bob", 2);
    expect(desk.store.adversarialTarget(later)?.kept).toEqual([]);
    keys += 1;
    const lease = desk.store.status("alice").leases[0]?.id ?? "";
    const sent = desk.store.submit({ handle: "alice", idempotencyKey: `adv-sub-${keys}`, request: { lease_id: lease, pr_url: PR_URL, head_sha: other } });
    if ("error" in sent) throw new Error(sent.error);
    desk.store.recordJudgement(sent.submission.id, PASSED);
    desk.store.recordVerdict(sent.submission.id, GREEN);
    expect(desk.store.adversarialTarget(sent.submission.id)?.kept).toEqual([
      expect.objectContaining({ path: REPRO, blob_id: repo.git("rev-parse", `${c.good}:${REPRO}`) }),
    ]);
  });

  it("the sender's own submission is 403 before git is asked, nothing stored", async () => {
    const own = desk.tokens.mint("adversary", "alice");
    for (const payload of [body(), body({ repro_commit: c.notOnHead })]) {
      const answer = await deliver(payload, own);
      expect(answer.status).toBe(403);
      expect(ErrorResponseSchema.parse(answer.body).error).toBe("forbidden_scope");
    }
    expect(delivered()).toBeNull();
  });

  it("a desk with no judge is 503", async () => {
    const bare = await DeskHttp.start();
    try {
      const answer = await bare.call("POST", "/desk/v1/adversarial/repros", { token: bare.tokens.mint("adversary", "eve"), body: body(), agent: false });
      expect(answer.status).toBe(503);
    } finally {
      await bare.close();
    }
  });

  it("a repro_commit the desk's clone does not have is 500, nothing stored", async () => {
    const answer = await deliver(body({ repro_commit: "0".repeat(40) }));
    expect(answer.status).toBe(500);
    expect(delivered()).toBeNull();
  });

  it.each([
    ["a parent other than head_sha", () => body({ repro_commit: c.notOnHead }), /only parent/],
    ["two parents", () => body({ repro_commit: c.merge }), /only parent/],
    ["a modified file", () => body({ repro_commit: c.modifies }), /only added files/],
    ["a file outside test_globs", () => body({ repro_commit: c.outsideGlobs }), /not a test file/],
    ["a binary file", () => body({ repro_commit: c.binary }), /binary/],
    ["a symlink", () => body({ repro_commit: c.symlink }), /mode 120000/],
    ["an executable file", () => body({ repro_commit: c.executable }), /mode 100755/],
    ["a file that is not a repro", () => body({ repro_commit: c.extra }), /not a repro/],
    ["a repro the commit does not add", () => body({ repro_commit: c.empty }), /does not add/],
    ["a repro path outside test_globs", () => body({ repros: [repro("src/a.test.ts")] }), /does not add|not a test/],
    ["another head_sha", () => body({ head_sha: other }), /head/],
    ["repro_commit with nothing to run", () => body({ repros: [] }), /null exactly when/],
    ["no repro_commit with repros", () => body({ repro_commit: null }), /null exactly when/],
  ])("%s is 400, nothing stored", async (_name, payload, why) => {
    await refused(payload(), why);
  });

  it("an unknown submission, or one whose J5 has not passed, is 400", async () => {
    await refused(body({ submission_id: "S-unknown000" }), /no such submission/);
    submission = waitingSubmission("bob", 2, PASSED);
    await refused(body(), /does not wait/);
  });

  it("a late delivery is 400, nothing stored", async () => {
    desk.clock.advance(45);
    await refused(body(), /deliver_by/);
  });

  it("with nothing to run and no ratchet, repro_commit null is 202", async () => {
    expect((await deliver(body({ repro_commit: null, repros: [] }))).status).toBe(202);
    expect(delivered()).toEqual({ adversary: "eve", repro_commit: null, repros: [] });
  });
});

describe("a ratchet that grows while git checks a delivery (H4)", () => {
  it("is 400, nothing stored: the store re-reads the ratchet when it records", async () => {
    keys += 1;
    const lease = desk.store.status("alice").leases[0]?.id ?? "";
    const sent = desk.store.submit({ handle: "alice", idempotencyKey: `adv-sub-${keys}`, request: { lease_id: lease, pr_url: PR_URL, head_sha: other } });
    if ("error" in sent) throw new Error(sent.error);
    desk.store.recordJudgement(sent.submission.id, PASSED);
    desk.store.recordVerdict(sent.submission.id, GREEN);
    const sibling = sent.submission.id;
    const real = judge.git.parents.bind(judge.git);
    judge.git.parents = async (commit: string) => {
      const blob = repo.git("rev-parse", `${c.ratchetOnly}:${RATCHET}`);
      const ratchetDelivery = { ...body({ submission_id: sibling, head_sha: other, repro_commit: c.ratchetOnly, repros: [repro(RATCHET)] }) };
      expect(desk.store.deliverRepros({ adversary: "eve", delivery: ratchetDelivery as never, blobs: { [RATCHET]: blob } })).toBe("recorded");
      const id = desk.store.pendingAdversarial().find((p) => p.id === sibling)?.delivery?.repros[0]?.id ?? "";
      desk.store.recordAdversarial(sibling, BREAK, [{ id, status: "kept" }], seen(desk.store, sibling));
      return real(commit);
    };
    const answer = await deliver(body());
    expect(answer.status).toBe(400);
    expect(ErrorResponseSchema.parse(answer.body).message).toMatch(/ratchet changed/);
    expect(delivered()).toBeNull();
  });
});

describe("the ratchet in a delivery", () => {
  beforeEach(() => ratchet());

  it("the queue shows the ratchet with its blob and branch", async () => {
    const [entry] = AdversarialPendingSchema.parse((await pending()).body).pending;
    expect(entry?.kept).toEqual([{ path: RATCHET, test_id: "a beat > revives", blob_id: repo.git("rev-parse", `${c.ratchetOnly}:${RATCHET}`), branch: expect.stringMatching(/^relevo\/repros\/S-/) }]);
  });

  it("a ratchet repro with another content, a missing one, or a new repro on its path: 400", async () => {
    const on = (change: () => void) => repo.commitOn(other, change);
    const changed = on(() => {
      repo.write(REPRO, BODY);
      repo.write(RATCHET, "it('ratchet', () => { /* changed */ });\n");
    });
    const kept = on(() => {
      repo.write(REPRO, BODY);
      repo.write(RATCHET, "it('ratchet', () => {});\n");
    });
    const incomplete = on(() => repo.write(REPRO, BODY));
    const ratchetOnly = on(() => repo.write(RATCHET, "it('ratchet', () => {});\n"));
    await refused(body({ repro_commit: changed }), /ratchet repro changed/);
    await refused(body({ repro_commit: incomplete }), /does not add tests\/desk\/ratchet/);
    await refused(body({ repro_commit: kept, repros: [repro(), repro(RATCHET)] }), /ratchet path/);
    await refused(body({ repro_commit: null, repros: [] }), /null exactly when/);
    expect((await deliver(body({ repro_commit: ratchetOnly, repros: [] }))).status).toBe(202);
  });

  it("the new repros plus an unchanged ratchet: 202", async () => {
    const kept = repo.commitOn(other, () => {
      repo.write(REPRO, BODY);
      repo.write(RATCHET, "it('ratchet', () => {});\n");
    });
    expect((await deliver(body({ repro_commit: kept }))).status).toBe(202);
  });
});
