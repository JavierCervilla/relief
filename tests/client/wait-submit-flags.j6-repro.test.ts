/**
 * J6 adversary repro for U-relief-0031: `--pr-url` and `--head-sha` are submit's flags. `beat`
 * refuses them, but `wait` takes them in silence and starts leasing a unit, so an agent that typed
 * `wait` for `submit` waits for a new lease instead of being told its command line is wrong.
 */

import { describe, expect, it } from "vitest";

import { parseCommand } from "../../src/client/args.js";

const JOIN = "a".repeat(64);

describe("U-relief-0031 adversary: wait given submit's flags", () => {
  it("is a command-line error, not a wait", () => {
    const parsed = parseCommand(["wait", "--join-sha256", JOIN, "--pr-url", "https://github.com/javiercervilla/relief/pull/7", "--head-sha", "b".repeat(40)]);
    expect("error" in parsed).toBe(true);
  });
});
