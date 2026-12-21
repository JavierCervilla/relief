/**
 * `desk.config.json`: what one repo tells the desk (design doc RELE-4 §2, §4, §5). Strict: an
 * unknown key is an error, so a typo cannot silently drop a rule.
 */

import { readFileSync } from "node:fs";

import { z } from "zod";

import { CommandIdSchema, hasHiddenCodepoint, RepoGlobSchema, RepoSchema, untrustedLine } from "./primitives.js";
import { testIdPattern } from "./vitest-report.js";

/** Placeholders a command template may carry; the desk fills them from the proposal. */
export const PATH_PLACEHOLDER = "<path>";
export const TEST_ID_PLACEHOLDER = "<test_id>";

/**
 * Paths no fix may touch, whatever the repo says (§4). A repo adds to them, never removes. The
 * repo's own `test_globs` and the unit's `red_test.path` join them when a unit is built.
 */
export const DEFAULT_PROTECTED_PATHS: readonly string[] = [
  ".github/**",
  ".claude/**",
  "**/vitest.config.*",
  "**/vitest.setup.*",
  "**/jest.config.*",
  "**/jest.setup.*",
  "**/conftest.py",
  "**/eslint.config.*",
  "**/.eslintrc*",
  "**/.gitleaks*",
  "**/.semgrep*",
  ".semgrep/**",
  ".english-gate/**",
  ".living-canvas/**",
  "**/package.json",
  "**/package-lock.json",
  "**/npm-shrinkwrap.json",
  "**/pnpm-lock.yaml",
  "**/yarn.lock",
  "**/pyproject.toml",
  "**/poetry.lock",
  "**/requirements*.txt",
  "**/Cargo.toml",
  "**/Cargo.lock",
  "**/go.mod",
  "**/go.sum",
  "**/CODEOWNERS",
  "JOIN.md",
  "desk.config.json",
];

/** Leaves room in a unit's 100 protected globs for the proposal's own extras. */
const MAX_REPO_PROTECTED = 70;

/** A command template's limits: entries, and characters per entry before its placeholders are filled. */
export const MAX_TEMPLATE_ARG = 200;
export const MAX_TEMPLATE_ARGS = 30;

/** One argv entry of a command template. The program (first entry) takes no placeholder. */
const ArgSchema = z
  .string()
  .min(1)
  .max(MAX_TEMPLATE_ARG)
  .refine((s) => !hasHiddenCodepoint(s), "contains a hidden or bidi codepoint");

const TemplateSchema = z
  .array(ArgSchema)
  .min(1)
  .max(MAX_TEMPLATE_ARGS)
  .refine((argv) => !(argv[0] ?? "").includes("<"), "the program is fixed, no placeholder in it");

const budget = z.int().min(1).max(5000);

/** RELE-73: the kinds the desk merges by itself. A chore is never a key (RELE-82). */
const AutoMergePolicySchema = z.object({ fix: z.boolean().default(false), feature: z.boolean().default(false) }).strict();

export const DeskConfigSchema = z
  .object({
    repo: RepoSchema,
    /** Closed list: a proposal names an entry, never a command (the desk runs it). */
    commands: z
      .record(CommandIdSchema, TemplateSchema)
      .refine((c) => Object.keys(c).length >= 1 && Object.keys(c).length <= 20, "1 to 20 commands"),
    test_globs: z.array(RepoGlobSchema).min(1).max(50),
    /** Extras on top of DEFAULT_PROTECTED_PATHS. */
    protected_paths: z.array(RepoGlobSchema).max(50),
    /**
     * 80: relief's own list is 62 (two gates and 60 mutation shards) and the shards may grow. Each
     * name is one line: it travels in a unit's acceptance and in intake's answers (RELE-52).
     */
    required_checks: z.array(untrustedLine(200)).min(1).max(80),
    diff_budget_lines: z.object({ warmup: budget, solid: budget, hard: budget }).strict(),
    /** I11: proposals waiting for the human, per repo and proposer (RELE-52). */
    max_pending_proposals: z.int().min(1).max(50).default(5),
    /** RELE-71: feature requests one handle may have open, waiting for a person to mark them. */
    max_pending_feature_requests: z.int().min(1).max(50).default(5),
    /**
     * RELE-63: the desk squash-merges an ACCEPTED submission's pull request at the head it judged.
     * Off unless a person turns it on for this repo; the token then needs `pull_requests: write`.
     * RELE-73: a policy per unit kind, `{ fix, feature }`; `true` is both. A chore is never a key.
     */
    auto_merge: z.boolean().default(false).or(AutoMergePolicySchema),
  })
  .strict()
  // A unit holds at most 100 protected globs: the defaults, these two lists, then the proposal's.
  .refine(
    (c) => DEFAULT_PROTECTED_PATHS.length + c.protected_paths.length + c.test_globs.length <= MAX_REPO_PROTECTED,
    `defaults + protected_paths + test_globs within ${MAX_REPO_PROTECTED} globs`,
  );

export type DeskConfig = z.infer<typeof DeskConfigSchema>;

/**
 * RELE-73: does this config's policy let the desk merge a unit of `kind` by itself? Only the
 * config decides: `true` means fix and feature, and a chore never (RELE-82).
 */
export function autoMergesKind(policy: DeskConfig["auto_merge"] | undefined, kind: string): boolean {
  if (kind !== "fix" && kind !== "feature") return false;
  if (typeof policy === "boolean") return policy;
  return policy?.[kind] === true;
}

/** RELE-73: does this config's policy merge any kind at all? */
export function autoMergesAny(policy: DeskConfig["auto_merge"] | undefined): boolean {
  return autoMergesKind(policy, "fix") || autoMergesKind(policy, "feature");
}

export function loadDeskConfig(path: string): DeskConfig {
  return DeskConfigSchema.parse(JSON.parse(readFileSync(path, "utf8")));
}

/** Both placeholders, found in one pass over the template (RELE-58). */
const PLACEHOLDERS = /<path>|<test_id>/g;

/**
 * The argv of a command entry with its placeholders filled in. `<test_id>` never receives the id
 * raw: it receives `testIdPattern(id)`, anchored and regex-escaped, so `-t` selects that one case.
 * One pass (RELE-58): what a value brings is never read as a placeholder, so a path cannot complete
 * a `<test_id>` the template never wrote, and `MAX_WIRE_ARG` bounds every entry.
 */
export function resolveCommand(template: readonly string[], path: string, testId: string): string[] {
  const pattern = testIdPattern(testId);
  // A function replacer: a string replacement would expand `$&` and `$'` written by the agent.
  return template.map((arg) => arg.replace(PLACEHOLDERS, (found) => (found === PATH_PLACEHOLDER ? path : pattern)));
}
