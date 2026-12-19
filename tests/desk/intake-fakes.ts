import { readFileSync } from "node:fs";

import { loadDeskConfig } from "../../src/desk/config.js";
import type { IntakeDeps } from "../../src/desk/intake.js";
import type { ChecksPort, FileChange, GitPort, RunnerPort, RunRequest, RunResult } from "../../src/desk/ports.js";
import { SqliteDeskStore } from "../../src/desk/store/sqlite-store.js";

export const BASE = "3f2a9c1e5b7d4a6f8e0c2b4d6f8a0c2e4b6d8f0a";
export const UNIT_COMMIT = "9b1d3f5a7c9e1b3d5f7a9c1e3b5d7f9a1c3e5b7d";
export const RED_PATH = "tests/desk/lease-expiry.test.ts";
export const TEST_ID = "lease expires without a beat after 15 minutes";

/** The design's §4 list, pinned as literals: the code must not drift from it. */
export const DESIGN_PROTECTED_PATHS = [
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

export function proposal(): Record<string, unknown> {
  return JSON.parse(readFileSync("docs/contracts/examples/ProposalRequest.json", "utf8")) as Record<string, unknown>;
}

export const added = (path: string, extra: Partial<FileChange> = {}): FileChange => ({
  status: "A",
  path,
  oldPath: null,
  oldMode: "000000",
  newMode: "100644",
  binary: false,
  tooLarge: false,
  lines: 1,
  ...extra,
});

export class FakeGit implements GitPort {
  parentsOf: Record<string, string[]> = { [UNIT_COMMIT]: [BASE] };
  diff: FileChange[] = [added(RED_PATH)];
  calls = 0;

  async parents(sha: string): Promise<string[] | null> {
    this.calls += 1;
    return this.parentsOf[sha] ?? null;
  }

  tooLarge = false;

  async changes(): Promise<FileChange[] | { error: "too_large" }> {
    this.calls += 1;
    return this.tooLarge ? { error: "too_large" } : this.diff;
  }

  async isAncestor(): Promise<boolean | null> {
    throw new Error("intake never asks for ancestry");
  }

  async blobId(): Promise<string | null> {
    throw new Error("intake never asks for a blob id");
  }

  async mergeBase(): Promise<string | null> {
    throw new Error("intake never asks for a merge base");
  }
}

const RED_OUTPUT = "\u001b[31mFAIL\u001b[39m /tmp/run-1/tests/desk/lease-expiry.test.ts > expired (12ms)\nAssertionError: expected 'leased' to be 'open'";

/** A run where only the red case ran, with that status. */
export const run = (status: "passed" | "failed", output = RED_OUTPUT, extra: Partial<RunResult> = {}): RunResult => ({
  exitCode: status === "failed" ? 1 : 0,
  output,
  loadError: false,
  cases: [{ file: RED_PATH, ancestorTitles: [], title: TEST_ID, status }],
  ...extra,
});

export class FakeRunner implements RunnerPort {
  /** Answers in order; the last one repeats. */
  results: RunResult[] = [run("failed", RED_OUTPUT, { root: "/tmp/run-1" })];
  requests: RunRequest[] = [];
  /** Awaited before each answer: a slow run, or one that never ends on its own (RELE-22). */
  hold: ((request: RunRequest) => Promise<void>) | null = null;
  /** How many runs answered, the late ones included. */
  answered = 0;

  async run(request: RunRequest): Promise<RunResult> {
    this.requests.push(request);
    if (this.hold !== null) await this.hold(request);
    this.answered += 1;
    return this.results[Math.min(this.requests.length - 1, this.results.length - 1)] as RunResult;
  }
}

export class FakeChecks implements ChecksPort {
  red = new Set<string>();
  calls = 0;

  async baseBranch(): Promise<string> {
    return "main";
  }

  async conclusions(_repo: string, _sha: string, names: readonly string[]): Promise<Record<string, string | null>> {
    this.calls += 1;
    return Object.fromEntries(names.map((n) => [n, this.red.has(n) ? "failure" : "success"]));
  }

  async judgeReport(): Promise<string | null> {
    return null;
  }

  async reproReport(): Promise<string | null> {
    return null;
  }

  /** Intake never reruns a check; J5 alone does. */
  async retryRed(): Promise<"spent"> {
    return "spent";
  }
}

export interface World extends IntakeDeps {
  git: FakeGit;
  runner: FakeRunner;
  checks: FakeChecks;
  store: SqliteDeskStore;
}

export function world(): World {
  return {
    config: loadDeskConfig("desk.config.json"),
    git: new FakeGit(),
    runner: new FakeRunner(),
    checks: new FakeChecks(),
    store: new SqliteDeskStore({ path: ":memory:", clock: () => new Date("2026-12-01T10:00:00.000Z") }),
  };
}
