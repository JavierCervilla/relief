import { describe, expect, it } from "vitest";

import {
  EXHAUSTED, exhaustedIn,
} from "../../../src/desk/runner/exhausted.js";

const file = (
  assertions: { status: string; failureMessages?: string[] }[],
  message = "",
  status = "failed",
) => ({
  testResults: [{
    name: "/work/tests/a.test.ts",
    status,
    message,
    assertionResults: assertions.map((a, i) => ({
      ancestorTitles: [], title: `case ${i}`, ...a,
    })),
  }],
});

describe("EXHAUSTED: what a runner limit prints when it bites", () => {
  it.each([
    "FATAL ERROR: Ineffective mark-compacts near heap limit Allocation " +
      "failed - JavaScript heap out of memory",
    "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap " +
      "out of memory",
    "# Fatal process out of memory: Zone",
    "Error [ERR_WORKER_OUT_OF_MEMORY]: Worker terminated due to reaching " +
      "memory limit: JS heap out of memory",
    "Error: Worker exited unexpectedly",
    "Error: ENOSPC: no space left on device, write",
    "Error: EMFILE: too many open files, open '/work/a.txt'",
    "Error: ENFILE: file table overflow, open '/work/a.txt'",
    "Error: spawn /bin/sh EAGAIN",
    "Error: spawnSync node EAGAIN",
    "sh: 1: Cannot fork: Resource temporarily unavailable",
    "bash: fork: retry: Resource temporarily unavailable",
    "  code: 'ENOSPC',",
  ])("matches %j", (line) => {
    expect(EXHAUSTED.exec(`before\n${line}\nafter`)).not.toBeNull();
  });

  it.each([
    "not ok 1 - tests/a.test.ts > retries on ENOSPC",
    "AssertionError: expected 1 to be 2",
    "handles EAGAIN from a non-blocking read",
    "the heap of tasks is out of order",
  ])("does not match an ordinary red line %j", (line) => {
    expect(EXHAUSTED.exec(line)).toBeNull();
  });
});

describe("exhaustedIn: the traces in vitest's JSON report", () => {
  it("finds an errno of exhausted resources in a failure message", () => {
    const report = file([{
      status: "failed",
      failureMessages: ["Error: ENOSPC: no space left on device, write"],
    }]);
    expect(exhaustedIn(report)).toMatch(/ENOSPC/);
  });

  it("finds it in a file's own message (a hook or the load failed)", () => {
    const report = file([], "Error: EMFILE: too many open files, open 'x'");
    expect(exhaustedIn(report)).toMatch(/EMFILE/);
  });

  it("reads a failed file with no failure of its own as a worker that died",
    () => {
      const report = file([{ status: "pending", failureMessages: [] }]);
      expect(exhaustedIn(report)).toMatch(/worker died/);
    });

  it("leaves an ordinary red to the agent: no trace", () => {
    const report = file([
      { status: "passed", failureMessages: [] },
      {
        status: "failed",
        failureMessages: ["AssertionError: expected 1 to be 2"],
      },
    ]);
    expect(exhaustedIn(report)).toBeNull();
  });

  it("never reads a trace from a title", () => {
    const report = {
      testResults: [{
        name: "/work/tests/a.test.ts", status: "failed", message: "",
        assertionResults: [{
          ancestorTitles: ["ENOSPC: no space left on device"],
          title: "JavaScript heap out of memory", status: "failed",
          failureMessages: ["AssertionError: expected 1 to be 2"],
        }],
      }],
    };
    expect(exhaustedIn(report)).toBeNull();
  });

  it.each([null, "x", { testResults: "no" }, {}])(
    "has no trace in a report it cannot read (%j)", (report) => {
      expect(exhaustedIn(report)).toBeNull();
    });
});
