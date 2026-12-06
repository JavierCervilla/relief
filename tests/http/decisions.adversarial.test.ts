/**
 * Adversarial pass on `GET /desk/v1/decisions` (RELE-17): the query string checked whole, and the
 * cursor. `it.fails` is an open hardening (its body asserts the promise); `it` is a probe the desk held.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { UnitDraft } from "../../src/desk/store/desk-store.js";
import { unitFixture } from "../desk/store/helpers.js";
import { DeskHttp } from "./helpers.js";

const PATH = "/desk/v1/decisions";
const OWNED_BY_STORE = ["id", "unit_branch", "state", "approval", "failed_attempts", "credit_weight"];

let desk: DeskHttp;
let reader = "";
beforeEach(async () => {
  desk = await DeskHttp.start();
  reader = desk.tokens.mint("reader");
});
afterEach(() => desk.close());

function publishOne(): void {
  const draft: Record<string, unknown> = { ...unitFixture(1), deps: [] };
  for (const key of OWNED_BY_STORE) delete draft[key];
  const proposed = desk.store.propose(draft as UnitDraft, 500);
  if ("error" in proposed) throw new Error(proposed.error);
  desk.store.publish(proposed.unit.id, { by: "maintainer", sub: "user_01A", approved_hash: proposed.approvedHash });
}

async function status(query: string): Promise<number> {
  return (await desk.call("GET", `${PATH}${query}`, { token: reader, agent: false })).status;
}

describe("GET /desk/v1/decisions — the query string, attacked", () => {
  it("names on Object.prototype, empty names, a bare key, wrong case and smuggled bytes are 400", async () => {
    publishOne();
    const bad = [
      "?__proto__=x",
      "?constructor=x",
      "?toString=1",
      "?=x",
      "?kind",
      "?Kind=publish",
      "?kind=PUBLISH",
      "?kind=publish%00",
      "?unit=U-relief-0001%0A",
      "?cursor=%20",
      "?__proto__[kind]=x",
    ];
    const answers = [];
    for (const query of bad) answers.push({ query, status: await status(query) });
    expect(answers).toEqual(bad.map((query) => ({ query, status: 400 })));
  });

  it("a trailing separator and a percent-encoded name are the same query", async () => {
    publishOne();
    expect([await status("?&"), await status("?kind=publish&"), await status("?kin%64=publish")]).toEqual([200, 200, 200]);
  });
});

describe("hardening (fix-forward)", () => {
  // «not a cursor this desk gave» is what the 400 says, but any well-formed `<at>.<D- id>` passes:
  // a cursor from another desk, or made up, reads a page from wherever it points.
  it.fails("a cursor this desk never gave is 400", async () => {
    publishOne();
    const forged = Buffer.from(`999999999999999.D-${"f".repeat(32)}`).toString("base64url");
    expect(await status(`?cursor=${forged}`)).toBe(400);
  });
});
