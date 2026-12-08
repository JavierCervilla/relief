import { describe, expect, it } from "vitest";

import { land } from "./landing.js";

describe("land", () => {
  it("goes to the section only once the desk confirms the session", async () => {
    const order: string[] = [];
    const confirm = () => {
      order.push("confirm");
      return Promise.resolve(true);
    };
    const result = await land({ kind: "signed-in", next: "/disputes" }, confirm);
    expect(result).toEqual({ kind: "go", next: "/disputes" });
    expect(order).toEqual(["confirm"]);
  });

  it("stays on «Sign in» when the desk does not confirm it", async () => {
    const result = await land(
      { kind: "signed-in", next: "/disputes" },
      () => Promise.resolve(false),
    );
    expect(result).toEqual({ kind: "failed", next: "/disputes" });
  });

  it("never asks the desk after a refusal", async () => {
    let asked = false;
    const confirm = () => {
      asked = true;
      return Promise.resolve(true);
    };
    const refused = { kind: "not-on-desk", sub: "user_01X" } as const;
    expect(await land(refused, confirm)).toEqual(refused);
    expect(await land({ kind: "failed" }, confirm)).toEqual({
      kind: "failed",
      next: "/inbox",
    });
    expect(asked).toBe(false);
  });
});
