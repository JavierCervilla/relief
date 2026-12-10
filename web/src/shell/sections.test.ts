import { describe, expect, it } from "vitest";

import { inboxPath, inboxUnitOf } from "../inbox/route.js";
import { sectionOf } from "./sections.js";

describe("the section of a path", () => {
  it("is exact for each section", () => {
    expect(sectionOf("/review")?.path).toBe("/review");
    expect(sectionOf("/ledger")?.path).toBe("/ledger");
    expect(sectionOf("/review/x")).toBeNull();
    expect(sectionOf("/nowhere")).toBeNull();
  });

  it("an open unit of the inbox is still «Inbox»", () => {
    expect(sectionOf("/inbox")?.path).toBe("/inbox");
    expect(sectionOf("/inbox/U-relief-0012")?.path).toBe("/inbox");
  });

  it("names the open unit, only under /inbox/", () => {
    expect(inboxUnitOf("/inbox/U-relief-0012")).toBe("U-relief-0012");
    expect(inboxUnitOf("/inbox")).toBeNull();
    expect(inboxUnitOf("/inbox/a/b")).toBeNull();
    expect(inboxUnitOf("/review/U-relief-0012")).toBeNull();
  });

  it("opens a unit at its path, and the list at /inbox", () => {
    expect(inboxPath("U-relief-0012")).toBe("/inbox/U-relief-0012");
    expect(inboxPath(null)).toBe("/inbox");
  });
});
