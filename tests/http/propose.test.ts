/**
 * `POST /desk/v1/units` (RELE-52): an agent with a `proposer` token proposes a unit, which goes
 * through intake (the red test 3/3 on the runner) and lands in `proposed`, where only a person
 * publishes it. A proposer reaches that route and `join`, nothing else.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { IntakePorts } from "../../src/desk/intake.js";
import { ErrorResponseSchema, ProposalResponseSchema } from "../../src/desk/protocol.js";
import { InboxSchema, UnitViewSchema } from "../../src/desk/readings.js";
import type { UnitDraft } from "../../src/desk/store/desk-store.js";
import { SqliteDeskStore } from "../../src/desk/store/sqlite-store.js";
import { UnitSchema } from "../../src/desk/unit.js";
import { ROUTE_TABLE } from "../../src/http/routes.js";
import { FakeChecks, FakeGit, FakeRunner, proposal, run } from "../desk/intake-fakes.js";
import { loadDeskConfig } from "../../src/desk/config.js";
import { unitFixture } from "../desk/store/helpers.js";
import { DeskHttp, JOIN, type Answer } from "./helpers.js";

const PATH = "/desk/v1/units";

let ports: IntakePorts & { git: FakeGit; runner: FakeRunner; checks: FakeChecks };
let desk: DeskHttp;
let proposer: string;
beforeEach(async () => {
  ports = { config: loadDeskConfig("desk.config.json"), git: new FakeGit(), runner: new FakeRunner(), checks: new FakeChecks() };
  desk = await new DeskHttp(undefined, { ...JOIN }, undefined, undefined, undefined, ports).listen();
  proposer = desk.tokens.mint("proposer", "Intake-Bot");
});
afterEach(() => desk.close());

const propose = (token: string, body: unknown = proposal(), burst = false): Promise<Answer> =>
  desk.call("POST", PATH, { token, body, agent: false, burst });

function expectError(answer: Answer, status: number, error: string): Record<string, unknown> {
  expect({ status: answer.status, error: ErrorResponseSchema.parse(answer.body).error }).toEqual({ status, error });
  return answer.body;
}

const stored = (): number => desk.store.units({}).units.length;

describe("POST /desk/v1/units — who may propose", () => {
  it("a proposer gets 201 and a proposed, unapproved unit signed with its token's name", async () => {
    const answer = await propose(proposer);
    expect(answer.status).toBe(201);
    const body = ProposalResponseSchema.parse(answer.body);
    expect(body).toEqual({ id: "U-relief-0001", state: "proposed", checks: ports.config.required_checks });
    const unit = UnitSchema.parse(desk.store.unit(body.id));
    expect(unit).toMatchObject({ state: "proposed", approval: null, proposed_by: { handle: "intake-bot" } });
    expect(ports.runner.requests).toHaveLength(3);
  });

  it.each(["agent", "adversary", "reader", "human"] as const)("a %s token is 403 and nothing runs", async (scope) => {
    const token = scope === "agent" || scope === "adversary" ? desk.tokens.mint(scope, "intake-bot") : desk.tokens.mint(scope);
    expectError(await desk.call("POST", PATH, { token, body: proposal() }), 403, "forbidden_scope");
    expect(stored()).toBe(0);
    expect(ports.runner.requests).toHaveLength(0);
    expect(ports.git.calls).toBe(0);
  });

  it("without a token it is 401", async () => {
    expectError(await desk.call("POST", PATH, { body: proposal(), agent: false }), 401, "unauthorized");
  });

  it("a desk with no runner configured answers 503 and stores nothing", async () => {
    const bare = await DeskHttp.start();
    try {
      const token = bare.tokens.mint("proposer", "intake-bot");
      const answer = await bare.call("POST", PATH, { token, body: proposal(), agent: false });
      expect(expectError(answer, 503, "unavailable").message).toMatch(/no runner/);
      expect(bare.store.units({}).units).toEqual([]);
    } finally {
      await bare.close();
    }
  });
});

/** What every agent of the desk reaches, a proposer too: asking for features (RELE-71). */
const FEATURE_REQUESTS = ["POST /desk/v1/feature-requests", "GET /desk/v1/feature-requests", "GET /desk/v1/feature-requests/:id"];

describe("a proposer reaches nothing else", () => {
  const others = [...ROUTE_TABLE]
    .filter(([name, route]) => "run" in route && route.sessionOnly !== true && name !== `POST ${PATH}`)
    .map(([name]) => name)
    .filter((name) => !FEATURE_REQUESTS.includes(name));

  it.each(others.filter((n) => n !== "GET /desk/v1/join"))("%s is 403 for a proposer", async (name) => {
    const [method = "", path = ""] = name.split(" ");
    desk.store.seed(unitFixture(9));
    const answer = await desk.call(method, path.replace(":id", "U-relief-0009"), { token: proposer, body: {} });
    expectError(answer, 403, "forbidden_scope");
  });

  it("join is served to a proposer: the MCP reads it before any tool call", async () => {
    const answer = await desk.call("GET", "/desk/v1/join", { token: proposer, agent: false });
    expect(answer.status).toBe(200);
    expect(answer.text).toBe(JOIN.text);
  });

  it("the route list above is not empty and covers the unit reads", () => {
    expect(others).toContain("GET /desk/v1/units/:id");
    expect(others).toContain("GET /desk/v1/inbox");
    expect(others).toContain("POST /desk/v1/next");
  });
});

describe("400 per field: the body is the contract's ProposalRequest, strict", () => {
  const FIELDS = Object.keys(proposal());

  it.each(FIELDS)("without %s it is 400, and nothing runs", async (field) => {
    const body = proposal();
    delete body[field];
    expectError(await propose(proposer, body), 400, "bad_request");
    expect(ports.runner.requests).toHaveLength(0);
  });

  it.each(FIELDS)("%s of the wrong type is 400", async (field) => {
    expectError(await propose(proposer, { ...proposal(), [field]: 7 }), 400, "bad_request");
  });

  it.each(["approval", "approved_hash", "state", "id"])("a body that sets %s is 400 (I2: a proposal fixes no hash)", async (field) => {
    expectError(await propose(proposer, { ...proposal(), [field]: "a".repeat(64) }), 400, "bad_request");
    expect(stored()).toBe(0);
  });

  it("a glob with too many stars in one segment is 400", async () => {
    expectError(await propose(proposer, { ...proposal(), allowed_paths: ["src/*_*_*_*_*_*.ts"] }), 400, "bad_request");
  });

  it("proposed_by.handle other than the token's name is 400, and nothing runs", async () => {
    const body = { ...proposal(), proposed_by: { handle: "someone-else", model: "m", harness: "h" } };
    const error = expectError(await propose(proposer, body), 400, "bad_request");
    expect(error.message).toMatch(/proposed_by\.handle/);
    expect(ports.git.calls).toBe(0);
    expect(stored()).toBe(0);
  });

  it("the handle compares without case: Intake-Bot in the body is the token's intake-bot", async () => {
    const body = { ...proposal(), proposed_by: { handle: "INTAKE-BOT", model: "m", harness: "h" } };
    expect((await propose(proposer, body)).status).toBe(201);
  });
});

describe("409 proposal_refused: intake's typed reason", () => {
  it("a red test that passes is refused with red_passes, nothing stored", async () => {
    ports.runner.results = [run("passed")];
    const error = expectError(await propose(proposer), 409, "proposal_refused");
    expect(error.reason).toBe("red_passes");
    expect(stored()).toBe(0);
  });

  it("a base whose required checks are red is refused with base_checks_red, before any run", async () => {
    ports.checks.red.add(ports.config.required_checks[0] ?? "");
    expect(expectError(await propose(proposer), 409, "proposal_refused").reason).toBe("base_checks_red");
    expect(ports.runner.requests).toHaveLength(0);
  });

  // RELE-52: the check name ends in the refusal's message, which the contract keeps to one line.
  it("a red check with an awkward but valid name still comes back as a 409", async () => {
    const name = `ci / «unit» (node 22) ${"x".repeat(170)}`;
    ports.config = { ...ports.config, required_checks: [name] };
    ports.checks.red.add(name);
    const error = expectError(await propose(proposer), 409, "proposal_refused");
    expect({ reason: error.reason, message: error.message }).toEqual({
      reason: "base_checks_red",
      message: `base_checks_red: required check not green on base_sha: ${name}`,
    });
  });

  it("a proposal for another repo is refused with repo_mismatch", async () => {
    const body = { ...proposal(), repo: "someone/else" };
    expect(expectError(await propose(proposer, body), 409, "proposal_refused").reason).toBe("repo_mismatch");
  });
});

describe("a glob stored before the star cap (RELE-52)", () => {
  const MANY_STARS = "src/*a*b*c*d*e*f*";
  let dir = "";
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "desk-stars-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** A version-8 file holding a proposed unit whose glob has six stars in one segment. */
  function v8StoreWithManyStars(path: string): string {
    const before = new SqliteDeskStore({ path, clock: () => new Date("2026-12-14T10:00:00.000Z") });
    const draft: Record<string, unknown> = { ...unitFixture(1), deps: [] };
    for (const key of ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"]) delete draft[key];
    const proposed = before.propose(draft as UnitDraft, 5);
    if ("error" in proposed) throw new Error(proposed.error);
    before.close();
    const raw = new DatabaseSync(path);
    raw.prepare("UPDATE units SET body = json_set(body, '$.allowed_paths', json(?)) WHERE id = ?").run(
      JSON.stringify([MANY_STARS]),
      proposed.unit.id,
    );
    // Version 8: tokens with the four-scope CHECK, as in schema-version.test.ts.
    raw.exec(`CREATE TABLE tokens_v8 (hash TEXT PRIMARY KEY CHECK (length(hash) = 64),
        scope TEXT NOT NULL CHECK (scope IN ('agent', 'reader', 'human', 'adversary')),
        handle TEXT CHECK ((scope IN ('agent', 'adversary')) = (handle IS NOT NULL)),
        created_at INTEGER NOT NULL) STRICT;
      INSERT INTO tokens_v8 SELECT * FROM tokens; DROP TABLE tokens; ALTER TABLE tokens_v8 RENAME TO tokens;
      PRAGMA user_version = 8`);
    raw.close();
    return proposed.unit.id;
  }

  it("upgrades, reads 200 and publishes; a new proposal with that glob is still 400", async () => {
    const path = join(dir, "v8.db");
    const id = v8StoreWithManyStars(path);
    const old = await new DeskHttp(new SqliteDeskStore({ path, clock: () => new Date() }), { ...JOIN }).listen();
    try {
      const read = await old.call("GET", `/desk/v1/units/${id}`, { token: old.tokens.mint("reader"), agent: false });
      expect(read.status).toBe(200);
      const unit = UnitViewSchema.parse(read.body);
      expect(unit.allowed_paths).toEqual([MANY_STARS]);
      const by = { by: "maintainer", sub: "user_01A", approved_hash: unit.approval_hash ?? "" };
      expect(old.store.publish(id, by)).toEqual({ published: true, state: "open" });
    } finally {
      await old.close();
    }
    expectError(await propose(proposer, { ...proposal(), allowed_paths: [MANY_STARS] }), 400, "bad_request");
  });
});

describe("I11: the queue is per proposer", () => {
  it("the sixth pending proposal of one proposer is 429, before anything runs; another proposer still proposes", async () => {
    for (let i = 0; i < ports.config.max_pending_proposals; i++) expect((await propose(proposer)).status).toBe(201);
    const runs = ports.runner.requests.length;
    const full = expectError(await propose(proposer), 429, "rate_limited");
    expect(full.message).toMatch(/^queue_full: /);
    expect(full.retry_after_s).toBeUndefined();
    expect(ports.runner.requests).toHaveLength(runs);
    const other = desk.tokens.mint("proposer", "arch-bot");
    const body = { ...proposal(), proposed_by: { handle: "arch-bot", model: "m", harness: "h" } };
    expect((await propose(other, body)).status).toBe(201);
  });

  it("two tokens of one proposer share its rate budget (proposer:<handle>)", async () => {
    const second = desk.tokens.mint("proposer", "intake-bot");
    expect((await propose(proposer)).status).toBe(201);
    expectError(await propose(second, proposal(), true), 429, "rate_limited");
    const other = desk.tokens.mint("proposer", "arch-bot");
    const body = { ...proposal(), proposed_by: { handle: "arch-bot", model: "m", harness: "h" } };
    expect((await propose(other, body, true)).status).toBe(201);
  });
});

describe("intake's time budget (RELE-22): stored within it or not at all", () => {
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

  it("a run still alive at the budget: 503 with Retry-After, the run aborted, nothing stored then or later", async () => {
    let release = (): void => undefined;
    ports.runner.hold = () => new Promise((resolve) => {
      release = resolve;
    });
    ports.budgetMs = 50;
    const answer = await propose(proposer);
    const refused = expectError(answer, 503, "unavailable");
    expect(refused.message).toMatch(/time budget: nothing was stored/);
    expect({ header: answer.headers["retry-after"], body: refused.retry_after_s }).toEqual({ header: "60", body: 60 });
    expect(ports.runner.requests[0]?.signal?.aborted).toBe(true);
    release();
    await wait(20);
    expect({ runs: ports.runner.requests.length, stored: stored() }).toEqual({ runs: 1, stored: 0 });
  });

  it("a store that commits only past the budget (a lock wait) stores nothing and answers 503, never a late 201", async () => {
    ports.budgetMs = 100;
    const store = desk.store;
    const real = store.propose.bind(store);
    store.propose = (draft, maxPending, deadline) => {
      // SQLite's busy wait is synchronous: the signal's timer cannot fire while it lasts.
      const until = Date.now() + 150;
      while (Date.now() < until) { /* waiting for the lock */ }
      return real(draft, maxPending, deadline);
    };
    expectError(await propose(proposer), 503, "unavailable");
    expect(stored()).toBe(0);
  });

  it("runs that end after the budget store nothing; the retry within it stores one unit", async () => {
    ports.runner.hold = () => wait(30);
    ports.budgetMs = 50;
    expectError(await propose(proposer), 503, "unavailable");
    await wait(100);
    expect(stored()).toBe(0);
    ports.runner.hold = null;
    expect((await propose(proposer)).status).toBe(201);
    expect(stored()).toBe(1);
  });
});

describe("journey: a proposal waits for a person (I1)", () => {
  it("it shows in a person's inbox, and an agent never sees it", async () => {
    const { id } = ProposalResponseSchema.parse((await propose(proposer)).body);
    const inbox = await desk.call("GET", "/desk/v1/inbox", { token: desk.tokens.mint("human"), agent: false });
    const { proposed } = InboxSchema.parse(inbox.body);
    expect({ count: proposed.count, ids: proposed.oldest.map((u) => u.id) }).toEqual({ count: 1, ids: [id] });
    const agent = desk.agent("alice");
    expectError(await desk.call("GET", "/desk/v1/inbox", { token: agent }), 403, "forbidden_scope");
    expectError(await desk.call("GET", `/desk/v1/units/${id}`, { token: agent }), 404, "not_found");
    expect((await desk.next(agent)).body).toMatchObject({ lease: null, why: "no_units" });
    expect(desk.store.unit(id)?.approval).toBeNull();
  });
});
