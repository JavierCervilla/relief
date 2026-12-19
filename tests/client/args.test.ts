/** The command line of `relevo-client` (RELE-19): checked before anything is sent. */

import { describe, expect, it } from "vitest";

import { parseCommand } from "../../src/client/args.js";

const SHA = "a".repeat(64);

describe("parseCommand", () => {
  it("reads wait with its filters into the body of next", () => {
    expect(parseCommand(["wait", "--join-sha256", SHA, "--repo", "javiercervilla/relief", "--kind", "fix"])).toEqual({
      kind: "wait",
      joinSha256: SHA,
      stopFile: null,
      maxWaitS: 3600,
      body: { repo: "javiercervilla/relief", kind: "fix" },
    });
  });

  it("reads beat with its lease, stop file and state file", () => {
    const argv = ["beat", "--join-sha256", SHA, "--lease", "L-abcdefgh", "--stop-file", "/tmp/s", "--state-file", "/tmp/b"];
    expect(parseCommand(argv)).toEqual({ kind: "beat", joinSha256: SHA, stopFile: "/tmp/s", leaseId: "L-abcdefgh", stateFile: "/tmp/b" });
  });

  it.each([
    [["wait"], "--join-sha256"],
    [["wait", "--join-sha256", "abc"], "--join-sha256"],
    [["wait", "--join-sha256", SHA, "--level", "epic"], "not one the desk takes"],
    [["wait", "--join-sha256", SHA, "--max-wait-s", "1.5"], "whole seconds"],
    [["wait", "--join-sha256", SHA, "--lease", "L-abcdefgh"], "for beat"],
    [["beat", "--join-sha256", SHA], "--lease"],
    [["beat", "--join-sha256", SHA, "--lease", "L-abcdefgh", "--another"], "for wait"],
    [["run", "--join-sha256", SHA], "wait or beat"],
    [["wait", "--join-sha256", SHA, "--token", "rlv_x"], "--token"],
  ])("refuses %j", (argv, message) => {
    const out = parseCommand(argv);
    expect("error" in out && out.error).toContain(message);
  });
});
