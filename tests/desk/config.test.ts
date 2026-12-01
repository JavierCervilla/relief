import { describe, expect, it } from "vitest";

import {
  DEFAULT_PROTECTED_PATHS,
  DeskConfigSchema,
  loadDeskConfig,
  resolveCommand,
} from "../../src/desk/config.js";
import { RepoGlobSchema } from "../../src/desk/primitives.js";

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

  it("every default protected path is a valid repo glob", () => {
    for (const glob of DEFAULT_PROTECTED_PATHS) expect(RepoGlobSchema.safeParse(glob).success, glob).toBe(true);
  });

  it.each([
    ["an unknown key", { extra: 1 }],
    ["a placeholder in the program", { commands: { x: ["<path>", "run"] } }],
    ["a command id that is not one", { commands: { "Bad Id": ["npx"] } }],
    ["no commands", { commands: {} }],
    ["no test globs", { test_globs: [] }],
    ["too many protected globs for a unit", { protected_paths: Array.from({ length: 45 }, (_, i) => `p${i}/**`) }],
  ])("refuses %s", (_what, patch) => {
    expect(DeskConfigSchema.safeParse({ ...base(), ...patch }).success).toBe(false);
  });

  it("fills placeholders without expanding $ patterns", () => {
    expect(resolveCommand(["vitest", "<path>", "-t", "<test_id>"], "tests/a.test.ts", "a $& b $' c")).toEqual([
      "vitest",
      "tests/a.test.ts",
      "-t",
      "a $& b $' c",
    ]);
  });
});
