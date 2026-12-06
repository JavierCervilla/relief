/** `GET /desk/v1/decisions` (RELE-17): the desk's decision record, to readers and people. */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DecisionPageSchema, ErrorResponseSchema } from "../../src/desk/protocol.js";
import type { UnitDraft } from "../../src/desk/store/desk-store.js";
import { unitFixture } from "../desk/store/helpers.js";
import { DeskHttp, type Answer } from "./helpers.js";

const PATH = "/desk/v1/decisions";
const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"];

let desk: DeskHttp;
let reader = "";
beforeEach(async () => {
  desk = await DeskHttp.start();
  reader = desk.tokens.mint("reader");
});
afterEach(() => desk.close());

/** Publishes `n` new units, `minutes` apart; returns their ids, oldest first. */
function publish(n: number, minutes = 1): string[] {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const draft: Record<string, unknown> = { ...unitFixture(1), deps: [] };
    for (const key of OWNED_BY_STORE) delete draft[key];
    const proposed = desk.store.propose(draft as UnitDraft, 500);
    if ("error" in proposed) throw new Error(proposed.error);
    desk.store.publish(proposed.unit.id, { by: "maintainer", sub: "user_01A", approved_hash: proposed.approvedHash });
    ids.push(proposed.unit.id);
    desk.clock.advance(minutes);
  }
  return ids;
}

async function list(query = "", token = reader): Promise<Answer> {
  return desk.call("GET", `${PATH}${query}`, { token, agent: false });
}

function pageOf(answer: Answer) {
  expect({ status: answer.status, body: answer.body }).toMatchObject({ status: 200 });
  return DecisionPageSchema.parse(answer.body);
}

function expectBadRequest(answer: Answer): void {
  expect({ status: answer.status, error: ErrorResponseSchema.parse(answer.body).error }).toEqual({
    status: 400,
    error: "bad_request",
  });
}

describe("GET /desk/v1/decisions — who reads it", () => {
  it("a reader and a human read it; an agent and an adversary are 403", async () => {
    publish(1);
    expect(pageOf(await list()).decisions).toHaveLength(1);
    expect(pageOf(await list("", desk.tokens.mint("human"))).decisions).toHaveLength(1);
    for (const token of [desk.agent("alice"), desk.tokens.mint("adversary", "eve")]) {
      const answer = await desk.call("GET", PATH, { token });
      expect({ status: answer.status, error: answer.body.error }).toEqual({ status: 403, error: "forbidden_scope" });
    }
  });

  it("without a token it is 401", async () => {
    expect((await desk.call("GET", PATH, { agent: false })).status).toBe(401);
  });
});

describe("GET /desk/v1/decisions — what it answers", () => {
  it("an empty desk: no decisions, no cursor", async () => {
    expect(pageOf(await list())).toEqual({ decisions: [], next_cursor: null });
  });

  it("newest first, each a relevo.desk.decision/v1", async () => {
    const ids = publish(3);
    const { decisions } = pageOf(await list());
    expect(decisions.map((d) => d.unit_id)).toEqual([...ids].reverse());
    expect(decisions[0]).toMatchObject({ schema: "relevo.desk.decision/v1", kind: "publish", by: "maintainer" });
  });

  it("pages of 50 with an opaque cursor, every decision once, across ties of `at`", async () => {
    publish(60, 0);
    const first = pageOf(await list());
    expect(first.decisions).toHaveLength(50);
    expect(first.next_cursor).toEqual(expect.any(String));
    const second = pageOf(await list(`?cursor=${encodeURIComponent(first.next_cursor ?? "")}`));
    expect(second).toMatchObject({ next_cursor: null });
    expect(second.decisions).toHaveLength(10);
    const all = [...first.decisions, ...second.decisions].map((d) => d.id);
    expect(new Set(all).size).toBe(60);
  });

  it("filters by unit and kind, together with the cursor", async () => {
    const ids = publish(3);
    expect(pageOf(await list(`?unit=${ids[1] ?? ""}`)).decisions.map((d) => d.unit_id)).toEqual([ids[1]]);
    expect(pageOf(await list("?kind=publish")).decisions).toHaveLength(3);
    expect(pageOf(await list("?kind=dismiss")).decisions).toEqual([]);
    const both = pageOf(await list(`?kind=publish&unit=${ids[2] ?? ""}`));
    expect(both.decisions.map((d) => d.unit_id)).toEqual([ids[2]]);
  });
});

describe("GET /desk/v1/decisions — what it refuses", () => {
  it.each([
    ["an unknown kind", "?kind=merge"],
    ["a unit id of another shape", "?unit=relief-1"],
    ["a cursor the desk did not give", "?cursor=bm90LWEtY3Vyc29y"],
    ["an empty cursor", "?cursor="],
    ["an unknown parameter", "?limit=10"],
    ["a repeated parameter", "?kind=publish&kind=reject"],
  ])("%s is 400", async (_what, query) => {
    publish(1);
    expectBadRequest(await list(query));
  });
});
