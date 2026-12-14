import { afterEach, beforeEach, expect, it } from "vitest";

import { intake } from "../../src/desk/intake.js";
import { proposal, world, type World } from "./intake-fakes.js";

let w: World;
beforeEach(() => {
  w = world();
});
afterEach(() => w.store.close());

it("intake refuses a proposal whose deps name a unit that does not exist, and stores nothing", async () => {
  const result = await intake({ ...proposal(), deps: ["U-relief-0999"] }, w);
  expect(result.accepted ? "accepted" : result.reason).toBe("invalid_unit");
  expect(w.store.unit("U-relief-0001")).toBeNull();
});
