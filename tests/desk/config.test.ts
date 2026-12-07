import { describe, expect, it } from "vitest";

import {
  DEFAULT_PROTECTED_PATHS,
  DeskConfigSchema,
  loadDeskConfig,
  resolveCommand,
} from "../../src/desk/config.js";
import { RepoGlobSchema } from "../../src/desk/primitives.js";
import { DESIGN_PROTECTED_PATHS } from "./intake-fakes.js";

const base = () => ({ ...loadDeskConfig("desk.config.json") });

describe("desk.config.json", () => {
  it("relief's own config parses, with vitest-one and the default queue cap of 5", () => {
    const config = loadDeskConfig("desk.config.json");
    expect(Object.keys(config.commands)).toContain("vitest-one");
    expect(config.max_pending_proposals).toBe(5);
    const rest: Record<string, unknown> = { ...config };
    delete rest.max_pending_proposals;
    expect(DeskConfigSchema.parse(rest).max_pending_proposals).toBe(5);
  });

  it("the default protected paths are exactly the design's §4 list, each a valid repo glob", () => {
    expect([...DEFAULT_PROTECTED_PATHS]).toEqual(DESIGN_PROTECTED_PATHS);
    for (const glob of DESIGN_PROTECTED_PATHS) expect(RepoGlobSchema.safeParse(glob).success, glob).toBe(true);
  });

  it.each([
    ["an unknown key", { extra: 1 }],
    ["a placeholder in the program", { commands: { x: ["<path>", "run"] } }],
    ["a command id that is not one", { commands: { "Bad Id": ["npx"] } }],
    ["no commands", { commands: {} }],
    ["no test globs", { test_globs: [] }],
    ["too many protected globs for a unit", { protected_paths: Array.from({ length: 45 }, (_, i) => `p${i}/**`) }],
    ["more than 60 required checks", { required_checks: Array.from({ length: 61 }, (_, i) => `check ${i}`) }],
  ])("refuses %s", (_what, patch) => {
    expect(DeskConfigSchema.safeParse({ ...base(), ...patch }).success).toBe(false);
  });

  it("fills <test_id> with the anchored, escaped pattern, without expanding $ patterns", () => {
    expect(resolveCommand(["vitest", "<path>", "-t", "<test_id>"], "tests/a.test.ts", "a $& b $' c")).toEqual([
      "vitest",
      "tests/a.test.ts",
      "-t",
      "^a \\$& b \\$' c$",
    ]);
  });
});
