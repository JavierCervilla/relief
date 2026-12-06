/**
 * Adversarial pass on the reads for people (RELE-39): `GET /desk/v1/units`, `GET /desk/v1/inbox`,
 * `GET /desk/v1/units/:id/submissions` and `approval_hash`. `it.fails` is an open hardening (its
 * body asserts the promise); `it` is a probe the desk held.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { UnitPageSchema } from "../../src/desk/readings.js";
import type { UnitDraft } from "../../src/desk/store/desk-store.js";
import { unitFixture } from "../desk/store/helpers.js";
import { DeskHttp, type Answer } from "./helpers.js";

const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"];

let desk: DeskHttp;
let reader = "";
beforeEach(async () => {
  desk = await DeskHttp.start();
  reader = desk.tokens.mint("reader");
});
afterEach(() => desk.close());

const get = (path: string): Promise<Answer> => desk.call("GET", path, { token: reader, agent: false });
const cursorOf = (text: string): string => Buffer.from(text).toString("base64url");

function propose(n: number): string {
  const draft: Record<string, unknown> = { ...unitFixture(n), deps: [] };
  for (const key of OWNED_BY_STORE) delete draft[key];
  const proposed = desk.store.propose(draft as UnitDraft, 50);
  if ("error" in proposed) throw new Error(proposed.error);
  return proposed.unit.id;
}

describe("I1 — an agent, through every spelling of the new paths", () => {
  it("never reads a proposed unit, its summary or an approval hash", async () => {
    const id = propose(1);
    const agent = desk.agent("alice");
    const paths = [
      "/desk/v1/units",
      "/desk/v1/units/",
      "/desk/v1/units?state=proposed",
      "/desk/v1/inbox",
      "/desk/v1/inbox/",
      "/desk/v1/units/submissions",
      `/desk/v1/units/${id}`,
      `/desk/v1/units/${id}/`,
      `/desk/v1/units/${id}?x=1`,
      `/desk/v1/units/${id}/submissions`,
      `/desk/v1/units/${id}/submissions/`,
      `/desk/v1/units/${id}%2Fsubmissions`,
      `/desk/v1/units/./${id}`,
    ];
    const leaks = [];
    for (const path of paths) {
      const answer = await desk.call("GET", path, { token: agent });
      const text = JSON.stringify(answer.body);
      if (answer.status === 200 || text.includes("approval_hash") || text.includes(unitFixture(1).spec.summary)) {
        leaks.push({ path, status: answer.status });
      }
    }
    expect(leaks).toEqual([]);
  });
});

describe("GET /desk/v1/units — the cursor, attacked", () => {
  it("a trailing newline, a leading zero, padding or a decision id in the cursor is 400", async () => {
    desk.store.seed(unitFixture(1));
    const at = Date.parse("2026-12-01T10:00:00.000Z");
    const bad = [
      cursorOf(`${at}.U-relief-0001\n`),
      cursorOf(`0${at}.U-relief-0001`),
      `${cursorOf(`${at}.U-relief-0001`)}=`,
      cursorOf(`${at}.D-${"a".repeat(32)}`),
    ];
    const answers = [];
    for (const cursor of bad) answers.push((await get(`/desk/v1/units?cursor=${encodeURIComponent(cursor)}`)).status);
    expect(answers).toEqual([400, 400, 400, 400]);
    expect((await get(`/desk/v1/decisions?cursor=${cursorOf(`${at}.U-relief-0001`)}`)).status).toBe(400);
  });

  it("exactly 50 units are one page with no cursor; the 51st is the whole next page", async () => {
    for (let n = 1; n <= 50; n++) desk.store.seed(unitFixture(n));
    expect(UnitPageSchema.parse((await get("/desk/v1/units")).body).next_cursor).toBeNull();
    desk.store.seed(unitFixture(51));
    const first = UnitPageSchema.parse((await get("/desk/v1/units")).body);
    const second = UnitPageSchema.parse((await get(`/desk/v1/units?cursor=${first.next_cursor ?? ""}`)).body);
    expect([first.units.length, second.units.length, second.next_cursor]).toEqual([50, 1, null]);
  });
});

describe("hardening (fix-forward)", () => {
  // A person walks the list while agents work: a unit on a later page that changes state between
  // two reads jumps above the cursor, so the walk never shows it (59 of 60 units seen).
  it.fails("A3 · a walk of every page shows each unit that existed when it began", async () => {
    for (let n = 1; n <= 60; n++) {
      desk.store.seed(unitFixture(n));
      desk.clock.advance(1);
    }
    const first = UnitPageSchema.parse((await get("/desk/v1/units")).body);
    desk.clock.advance(1);
    desk.store.withdraw("U-relief-0003");
    const second = UnitPageSchema.parse((await get(`/desk/v1/units?cursor=${first.next_cursor ?? ""}`)).body);
    const seen = new Set([...first.units, ...second.units].map((u) => u.id));
    expect(seen.size).toBe(60);
  });

  // The decisions' known hardening, inherited: any well-formed `<at>.<unit id>` passes, so a
  // made-up cursor reads a page from wherever it points instead of «not a cursor this desk gave».
  it.fails("A1 · a cursor this desk never gave is 400", async () => {
    desk.store.seed(unitFixture(1));
    const forged = cursorOf("999999999999999.U-relief-0999");
    expect((await get(`/desk/v1/units?cursor=${forged}`)).status).toBe(400);
  });
});
