/**
 * Red test of a Relevo desk unit, from the adversarial round 4 on RELE-38 (A11): the desk shows a
 * person its `sub` so the operator can list it, and accepts any printable ASCII. RELEVO_PEOPLE split
 * each entry on its first `=`, so a `sub` that ends in base64 padding never fit and the desk refused
 * to start. A handle has no `=`, so the last one is the separator.
 */

import { describe, expect, it } from "vitest";

import { parsePeople } from "../../../src/http/oauth/login-config.js";

const PADDED = "dXNlcl8wMUFMSUNF==";

describe("A11 · a sub with an equals sign on RELEVO_PEOPLE", () => {
  it("lists a sub that ends in base64 padding, next to one without it", () => {
    expect(parsePeople(`${PADDED}=alice,user_01B=bob`)).toEqual(
      new Map([
        [PADDED, "alice"],
        ["user_01B", "bob"],
      ]),
    );
  });

  it("still refuses an entry with no handle, no sub or no separator", () => {
    const refused = ["user_01A=", "=alice", "user_01A", `${PADDED}`].map((raw) => typeof parsePeople(raw));
    expect(refused).toEqual(["string", "string", "string", "string"]);
  });
});
