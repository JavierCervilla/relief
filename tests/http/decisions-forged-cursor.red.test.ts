/**
 * Red test of a Relevo desk unit. It was an open `it.fails` finding in `tests/http/decisions.adversarial.test.ts`,
 * taken out of main so the desk could take it as a unit; it passes the day the fix lands, and then
 * stays as a gate.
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

describe("hardening (fix-forward)", () => {
  // «not a cursor this desk gave» is what the 400 says, but any well-formed `<at>.<D- id>` passes:
  // a cursor from another desk, or made up, reads a page from wherever it points.
  it("a cursor this desk never gave is 400", async () => {
    publishOne();
    const forged = Buffer.from(`999999999999999.D-${"f".repeat(32)}`).toString("base64url");
    expect(await status(`?cursor=${forged}`)).toBe(400);
  });
});
