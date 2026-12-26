import { describe, expect, it } from "vitest";

import { requestOf, requestPath } from "./route.js";

describe("the paths of «Requests»", () => {
  it("names the open request, only under /requests/", () => {
    expect(requestOf("/requests/FR-relief-0003")).toBe("FR-relief-0003");
    expect(requestOf("/requests")).toBeNull();
    expect(requestOf("/requests/a/b")).toBeNull();
    expect(requestOf("/inbox/FR-relief-0003")).toBeNull();
  });

  it("opens a request at its path, and the list at /requests", () => {
    expect(requestPath("FR-relief-0003")).toBe("/requests/FR-relief-0003");
    expect(requestPath(null)).toBe("/requests");
  });
});
