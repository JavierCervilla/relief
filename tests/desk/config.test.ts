import { describe, expect, it } from "vitest";

import {
  DEFAULT_PROTECTED_PATHS,
  DeskConfigSchema,
  loadDeskConfig,
  resolveCommand,
} from "../../src/desk/config.js";
import { RepoGlobSchema } from "../../src/desk/primitives.js";
import { ProposalResponseSchema } from "../../src/desk/protocol.js";
import { AcceptanceSchema } from "../../src/desk/unit.js";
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

  // RELE-71: open feature requests per handle, 1 to 50, 5 when the file does not say.
  it("max_pending_feature_requests defaults to 5 and takes an integer from 1 to 50", () => {
    expect(base().max_pending_feature_requests).toBe(5);
    const rest: Record<string, unknown> = { ...base() };
    delete rest.max_pending_feature_requests;
    expect(DeskConfigSchema.parse(rest).max_pending_feature_requests).toBe(5);
    for (const ok of [1, 50]) expect(DeskConfigSchema.safeParse({ ...rest, max_pending_feature_requests: ok }).success).toBe(true);
    for (const bad of [0, 51, 2.5, "5"]) {
      expect(DeskConfigSchema.safeParse({ ...rest, max_pending_feature_requests: bad }).success, String(bad)).toBe(false);
    }
  });

  // RELE-63: the desk merges only where a person turned it on.
  it("auto_merge is off by default and takes only a boolean", () => {
    const rest: Record<string, unknown> = { ...base() };
    delete rest.auto_merge;
    expect(DeskConfigSchema.parse(rest).auto_merge).toBe(false);
    expect(DeskConfigSchema.parse({ ...rest, auto_merge: true }).auto_merge).toBe(true);
    for (const bad of ["true", 1, null]) expect(DeskConfigSchema.safeParse({ ...rest, auto_merge: bad }).success, String(bad)).toBe(false);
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
    ["more than 80 required checks", { required_checks: Array.from({ length: 81 }, (_, i) => `check ${i}`) }],
    // RELE-52: a check name travels in a unit's acceptance and in intake's answers, one line each.
    ["a required check name on two lines", { required_checks: ["ci\nnext"] }],
    ["a required check name with a tab", { required_checks: ["ci\tunit"] }],
    ["a required check name with a bidi codepoint", { required_checks: ["ci \u202e tinu"] }],
  ])("refuses %s", (_what, patch) => {
    expect(DeskConfigSchema.safeParse({ ...base(), ...patch }).success).toBe(false);
  });

  // RELE-42: 60 mutation shards and two gates are 62 required checks; the cap is 80 in the config and
  // in the two lists frozen from it (a unit's acceptance and the proposal's answer).
  it("takes 80 required checks and the unit's lists take 80 too, but none takes 81", () => {
    const checks = (n: number) => Array.from({ length: n }, (_, i) => `check ${i}`);
    expect(DeskConfigSchema.safeParse({ ...base(), required_checks: checks(80) }).success).toBe(true);
    const acceptance = { adversarial: { required: true, timebox_min: 30 }, diff_budget_lines: 120 };
    expect(AcceptanceSchema.safeParse({ ...acceptance, checks: checks(80) }).success).toBe(true);
    expect(AcceptanceSchema.safeParse({ ...acceptance, checks: checks(81) }).success).toBe(false);
    const proposal = { id: "U-relief-0001", state: "proposed" };
    expect(ProposalResponseSchema.safeParse({ ...proposal, checks: checks(80) }).success).toBe(true);
    expect(ProposalResponseSchema.safeParse({ ...proposal, checks: checks(81) }).success).toBe(false);
  });

  it("fills <test_id> with the anchored, escaped pattern, without expanding $ patterns", () => {
    expect(resolveCommand(["vitest", "<path>", "-t", "<test_id>"], "tests/a.test.ts", "a $& b $' c")).toEqual([
      "vitest",
      "tests/a.test.ts",
      "-t",
      "^a \\$& b \\$' c$",
    ]);
  });

  it("fills both placeholders in one pass: a value never completes or becomes a placeholder (RELE-58)", () => {
    // `<<path>>` with the path `test_id` reads `<test_id>` once filled: it stays that text.
    expect(resolveCommand(["<<path>>", "<path>", "<test_id>"], "test_id", "<path>")).toEqual(["<test_id>", "test_id", "^<path>$"]);
    expect(resolveCommand(["<<test_id>path>"], "p", "<test_id>")).toEqual(["<^<test_id>$path>"]);
  });
});
