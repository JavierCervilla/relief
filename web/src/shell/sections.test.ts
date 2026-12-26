import { describe, expect, it } from "vitest";

import { inboxPath, inboxUnitOf } from "../inbox/route.js";
import {
  ACCOUNT,
  countOf,
  hubOf,
  sectionOf,
  SECTIONS,
  TABS,
  TRACK,
  type Section,
} from "./sections.js";

describe("the section of a path", () => {
  it("is exact for each section", () => {
    expect(sectionOf("/review")?.path).toBe("/review");
    expect(sectionOf("/ledger")?.path).toBe("/ledger");
    expect(sectionOf("/tokens")?.name).toBe("nav.tokens");
    expect(sectionOf("/review/x")).toBeNull();
    expect(sectionOf("/nowhere")).toBeNull();
  });

  it("«Requests» is a section, after «Inbox», counting open requests",
    () => {
      expect(SECTIONS.map((s) => s.path)).toEqual(
        ["/inbox", "/requests", "/review", "/disputes", "/ledger", "/tokens"],
      );
      const requests = SECTIONS[1] as Section;
      expect(sectionOf("/requests")).toBe(requests);
      expect(requests.name).toBe("nav.requests");
      expect(countOf(requests, { inbox: null, requests: 3 })).toBe(3);
      expect(countOf(requests, { inbox: null, requests: null })).toBeNull();
      const inbox = SECTIONS[0] as Section;
      expect(countOf(inbox, { inbox: null, requests: 3 })).toBeNull();
    });

  it("an open unit of the inbox is still «Inbox»", () => {
    expect(sectionOf("/inbox")?.path).toBe("/inbox");
    expect(sectionOf("/inbox/U-relief-0012")?.path).toBe("/inbox");
  });

  it("an open request is still «Requests»", () => {
    expect(sectionOf("/requests/FR-relief-0003")?.path).toBe("/requests");
  });

  it("a phone reaches every section from a tab, or from a tab's hub", () => {
    expect(sectionOf("/track")).toBe(TRACK);
    expect(sectionOf("/account")).toBe(ACCOUNT);
    const tabs = SECTIONS.map((s) => hubOf(s) ?? s);
    expect(tabs.every((tab) => TABS.includes(tab))).toBe(true);
    expect(tabs.map((tab) => tab.path)).toEqual(
      ["/inbox", "/requests", "/track", "/track", "/track", "/account"],
    );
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
