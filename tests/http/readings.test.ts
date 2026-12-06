/**
 * The reads people need (RELE-39): `GET /desk/v1/units`, `GET /desk/v1/inbox`,
 * `GET /desk/v1/units/:id/submissions` and the current approval hash on `GET /desk/v1/units/:id`.
 * Readers and people only: an agent never sees a `proposed` unit (I1).
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { approvalHash } from "../../src/desk/approval-hash.js";
import { ErrorResponseSchema } from "../../src/desk/protocol.js";
import { InboxSchema, UnitPageSchema, UnitSubmissionsSchema, UnitViewSchema } from "../../src/desk/readings.js";
import type { UnitDraft } from "../../src/desk/store/desk-store.js";
import { unitFixture } from "../desk/store/helpers.js";
import { DeskHttp, type Answer } from "./helpers.js";

const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"];
const ROUTES = ["/desk/v1/units", "/desk/v1/inbox", "/desk/v1/units/U-relief-0001/submissions"];

let desk: DeskHttp;
let reader = "";
beforeEach(async () => {
  desk = await DeskHttp.start();
  reader = desk.tokens.mint("reader");
});
afterEach(() => desk.close());

/** A proposed unit, `U-relief-0001` on an empty desk. */
function propose(): { id: string; hash: string } {
  const draft: Record<string, unknown> = { ...unitFixture(1), deps: [] };
  for (const key of OWNED_BY_STORE) delete draft[key];
  const proposed = desk.store.propose(draft as UnitDraft, 5);
  if ("error" in proposed) throw new Error(proposed.error);
  return { id: proposed.unit.id, hash: proposed.approvedHash };
}

const get = (path: string, token = reader): Promise<Answer> => desk.call("GET", path, { token, agent: false });

function ok(answer: Answer): unknown {
  expect({ status: answer.status, error: answer.body.error }).toEqual({ status: 200, error: undefined });
  return answer.body;
}

function expectError(answer: Answer, status: number, error: string): void {
  expect({ status: answer.status, error: ErrorResponseSchema.parse(answer.body).error }).toEqual({ status, error });
}

describe("who reads them", () => {
  it.each(ROUTES)("%s: a reader and a human read it; an agent and an adversary are 403", async (path) => {
    desk.store.seed(unitFixture(1));
    ok(await get(path));
    ok(await get(path, desk.tokens.mint("human")));
    expectError(await desk.call("GET", path, { token: desk.agent("alice") }), 403, "forbidden_scope");
    expectError(await get(path, desk.tokens.mint("adversary", "eve")), 403, "forbidden_scope");
  });

  it.each(ROUTES)("%s: without a token it is 401", async (path) => {
    expect((await desk.call("GET", path, { agent: false })).status).toBe(401);
  });
});

describe("GET /desk/v1/units", () => {
  it("lists proposed units too, as summaries, with their times", async () => {
    const { id } = propose();
    const page = UnitPageSchema.parse(ok(await get("/desk/v1/units")));
    expect(page.units.map((u) => [u.id, u.state])).toEqual([[id, "proposed"]]);
    expect(page.units[0]?.proposed_at).toBe("2026-12-01T10:00:00.000Z");
    expect(page.next_cursor).toBeNull();
  });

  it("filters by state and repo, and walks pages with the cursor", async () => {
    for (let n = 1; n <= 55; n++) {
      desk.store.seed(unitFixture(n));
      desk.clock.advance(1);
    }
    const first = UnitPageSchema.parse(ok(await get("/desk/v1/units?state=open&repo=javiercervilla/relief")));
    expect(first.units).toHaveLength(50);
    const cursor = encodeURIComponent(first.next_cursor ?? "");
    const second = UnitPageSchema.parse(ok(await get(`/desk/v1/units?state=open&cursor=${cursor}`)));
    expect(second.units.map((u) => u.id)).toEqual(["U-relief-0005", "U-relief-0004", "U-relief-0003", "U-relief-0002", "U-relief-0001"]);
    expect(UnitPageSchema.parse(ok(await get("/desk/v1/units?state=leased"))).units).toEqual([]);
  });

  it.each([
    ["an unknown state", "?state=lost"],
    ["a repo of another shape", "?repo=not-a-repo"],
    ["a cursor the desk did not give", "?cursor=bm90LWEtY3Vyc29y"],
    ["a decision cursor", "?cursor=MTc5NjU0OTQwMDAwMC5ELTRmMWM5YTJlN2IzZDVmOGEwYzZlMmI0ZDlmMWEzYzVl"],
    ["an empty cursor", "?cursor="],
    ["an unknown parameter", "?limit=10"],
    ["a repeated parameter", "?state=open&state=leased"],
  ])("%s is 400", async (_what, query) => {
    expectError(await get(`/desk/v1/units${query}`), 400, "bad_request");
  });
});

describe("GET /desk/v1/inbox", () => {
  it("counts the queues and lists the oldest of each", async () => {
    const { id } = propose();
    const inbox = InboxSchema.parse(ok(await get("/desk/v1/inbox")));
    expect(inbox.proposed).toMatchObject({ count: 1 });
    expect(inbox.proposed.oldest.map((u) => u.id)).toEqual([id]);
    expect([inbox.needs_review.count, inbox.disputes.count, inbox.in_progress.count]).toEqual([0, 0, 0]);
  });

  it("takes no query parameter", async () => {
    expectError(await get("/desk/v1/inbox?state=open"), 400, "bad_request");
  });
});

describe("GET /desk/v1/units/:id/submissions", () => {
  it("an empty list for a unit with none; 404 for an unknown unit; 400 for a bad id", async () => {
    desk.store.seed(unitFixture(1));
    const list = UnitSubmissionsSchema.parse(ok(await get("/desk/v1/units/U-relief-0001/submissions")));
    expect(list).toEqual({ unit_id: "U-relief-0001", submissions: [], more: false });
    expectError(await get("/desk/v1/units/U-relief-0099/submissions"), 404, "not_found");
    expectError(await get("/desk/v1/units/nope/submissions"), 400, "bad_request");
  });
});

describe("GET /desk/v1/units/:id — the approval hash to approve today", () => {
  it("a reader and a human get approval_hash, the hash publish checks", async () => {
    const { id, hash } = propose();
    for (const token of [reader, desk.tokens.mint("human")]) {
      const unit = UnitViewSchema.parse(ok(await get(`/desk/v1/units/${id}`, token)));
      expect(unit.approval_hash).toBe(hash);
    }
  });

  it("an agent does not get it", async () => {
    const unit = unitFixture(1);
    desk.store.seed(unit);
    const read = ok(await desk.call("GET", `/desk/v1/units/${unit.id}`, { token: desk.agent("alice") }));
    expect(read).not.toHaveProperty("approval_hash");
    expect(approvalHash(unit)).toMatch(/^[0-9a-f]{64}$/);
  });
});
