/**
 * Red test of a Relevo desk unit, from the adversarial pass on RELE-39 (A1): the 400 of
 * `GET /desk/v1/units` says «not a cursor this desk gave», but any well-formed `<at>.<unit id>`
 * passed, also one naming a unit this desk never had, and read a page from wherever it pointed.
 */

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { UnitPageSchema } from "../../src/desk/readings.js";
import { unitFixture } from "../desk/store/helpers.js";
import { DeskHttp } from "./helpers.js";

/** One page of the unit list, and one more unit. */
const PAGE_AND_ONE = 51;

let desk: DeskHttp;
let reader = "";
beforeEach(async () => {
  desk = await DeskHttp.start();
  reader = desk.tokens.mint("reader");
});
afterEach(() => desk.close());

const units = (cursor?: string) =>
  desk.call("GET", `/desk/v1/units${cursor === undefined ? "" : `?cursor=${cursor}`}`, { token: reader, agent: false });

describe("A1 · the cursor of the unit list", () => {
  it("is refused when it names a unit this desk never had", async () => {
    desk.store.seed(unitFixture(1));
    const forged = Buffer.from("999999999999999.U-relief-0999").toString("base64url");
    const { status, body } = await units(forged);
    expect({ status, error: body.error }).toEqual({ status: 400, error: "bad_request" });
  });

  it("still reads the next page after the unit it names changed state", async () => {
    for (let n = 1; n <= PAGE_AND_ONE; n += 1) desk.store.seed(unitFixture(n));
    const first = UnitPageSchema.parse((await units()).body);
    const last = first.units.at(-1)?.id ?? "";
    desk.store.withdraw(last);
    const next = await units(first.next_cursor ?? "");
    expect(next.status).toBe(200);
    expect(UnitPageSchema.parse(next.body).units).toHaveLength(1);
  });
});
