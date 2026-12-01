import { describe, expect, it } from "vitest";

import { casePath } from "../../src/desk/ports.js";
import { parseVitestJson, testIdPattern } from "../../src/desk/vitest-report.js";

const ROOT = "/tmp/run-1";
const file = (status: string, assertionResults: unknown[], message = "", name = `${ROOT}/tests/a.test.ts`) => ({
  name,
  status,
  message,
  assertionResults,
});
const assertion = (title: string, status: string, ancestorTitles: string[] = ["outer"]) => ({
  ancestorTitles,
  title,
  status,
  fullName: [...ancestorTitles, title].join(" "),
});

describe("testIdPattern — what <test_id> becomes", () => {
  const ids = ["outer > case one", "a.b (c)+? [d] $e ^f |g {2} \\ * - /"];

  it.each(ids)("matches %s exactly, with and without the u flag", (id) => {
    for (const flags of ["", "u"]) {
      const pattern = new RegExp(testIdPattern(id), flags);
      expect(pattern.test(id)).toBe(true);
      expect(pattern.test(`${id} more`)).toBe(false);
      expect(pattern.test(`x ${id}`)).toBe(false);
    }
  });

  it("a metacharacter is literal: a dot does not match any character", () => {
    expect(new RegExp(testIdPattern("a.b")).test("axb")).toBe(false);
  });
});

describe("parseVitestJson — vitest's JSON report to per-case results", () => {
  it("keeps ancestorTitles and title, ignores fullName, maps pending and todo to skipped", () => {
    const report = {
      testResults: [
        file("failed", [
          assertion("case one", "failed"),
          assertion("case two", "passed"),
          assertion("later", "pending"),
          assertion("idea", "todo"),
        ]),
      ],
    };
    const { loadError, cases } = parseVitestJson(report, ROOT);
    expect(loadError).toBe(false);
    expect(cases.map((c) => [casePath(c), c.status])).toEqual([
      ["outer > case one", "failed"],
      ["outer > case two", "passed"],
      ["outer > later", "skipped"],
      ["outer > idea", "skipped"],
    ]);
  });

  it("names each case's file relative to the root; a file outside it keeps its absolute name", () => {
    const report = {
      testResults: [file("failed", [assertion("a", "failed")]), file("failed", [assertion("b", "failed")], "", "/elsewhere/b.test.ts")],
    };
    expect(parseVitestJson(report, `${ROOT}/`).cases.map((c) => c.file)).toEqual(["tests/a.test.ts", "/elsewhere/b.test.ts"]);
  });

  it("a file that failed with a message is a load error, even next to a good file", () => {
    const report = { testResults: [file("passed", [assertion("a", "passed")]), file("failed", [], "Cannot find module")] };
    expect(parseVitestJson(report, ROOT).loadError).toBe(true);
  });

  it.each([null, {}, { testResults: [{ status: "failed" }] }, "not json"])("an unreadable report is a load error: %j", (r) => {
    expect(parseVitestJson(r, ROOT)).toEqual({ loadError: true, cases: [] });
  });
});
