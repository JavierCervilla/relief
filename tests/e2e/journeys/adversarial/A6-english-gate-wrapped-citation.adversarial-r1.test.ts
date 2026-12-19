/**
 * Adversarial pass on RELE-78 (PR #60, qa-adversario, round 1). The promise attacked: the English
 * gate is now a required check, and its rule (CLAUDE.md, the scanner's own message) is that an English
 * line may cite Spanish UI text between «» and the gate ignores it. A citation that wraps onto the
 * next line is still between «», but the gate strips «...» one physical line at a time, so both halves
 * look Spanish and the PR goes red. This is not a made-up shape: replaying the PR job over the last 40
 * merges of main, 9 of them fail on exactly this, the latest RELE-23 (#55, 4d4d299), all written by
 * agents quoting the README.
 */

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

// A PR opened after `blockingSince`: the gate blocks instead of warning.
const PR_CREATED = "2026-12-20T00:00:00Z";
// The real citation of 4d4d299, kept in literals so this file does not trip the gate itself.
const HEAD = "«una que no existe nunca llega a `merged`, y";
const TAIL = "la unidad publicada se queda en `approved`»";
const LEAD = "Its RELE-27 H4 limit (";
const REST = ") is out of the list, because intake now refuses it.";

let dir: string;
const git = (...args: string[]): string => {
  const out = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  if (out.status !== 0) throw new Error(`git ${args.join(" ")}: ${out.stderr}`);
  return out.stdout.trim();
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "english-gate-"));
  mkdirSync(join(dir, ".english-gate"));
  for (const file of ["check-english.mjs", "config.json"]) {
    copyFileSync(join(".english-gate", file), join(dir, ".english-gate", file));
  }
  git("init", "-q", "-b", "main");
  git("config", "user.email", "qa@example.invalid");
  git("config", "user.name", "qa");
  git("add", ".");
  git("commit", "-q", "-m", "Base commit");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Commits `file` with `body` and `message`, then runs the gate as the PR job does. */
function gate(body: string, message = "Add a test", text?: string): { status: number | null; out: string } {
  const base = git("rev-parse", "HEAD");
  writeFileSync(join(dir, "a.test.ts"), body);
  git("add", ".");
  git("commit", "-q", "-m", message);
  const extra: string[] = [];
  if (text !== undefined) {
    writeFileSync(join(dir, "pr-body.md"), text);
    extra.push("--text", join(dir, "pr-body.md"));
  }
  const run = spawnSync(
    "node",
    [".english-gate/check-english.mjs", "--added", base, "--commits", base, ...extra, "--pr-created", PR_CREATED],
    { cwd: dir, encoding: "utf8" },
  );
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

it("control: the same citation on one line passes", () => {
  const { status, out } = gate(`/**\n * ${LEAD}${HEAD} ${TAIL}${REST}\n */\nexport {};\n`);
  expect(status, out).toBe(0);
});

it("a citation between «» that wraps in a code comment passes", () => {
  const { status, out } = gate(`/**\n * ${LEAD}${HEAD}\n * ${TAIL}${REST}\n */\nexport {};\n`);
  expect(status, out).toBe(0);
});

it("a citation between «» that wraps in a commit message passes", () => {
  const { status, out } = gate("export {};\n", `Drop the H4 limit\n\n${LEAD}${HEAD}\n${TAIL}${REST}\n`);
  expect(status, out).toBe(0);
});

it("a citation between «» that wraps in the PR body passes", () => {
  const { status, out } = gate("export {};\n", "Add a test", `## Summary\n\n${LEAD}${HEAD}\n${TAIL}${REST}\n`);
  expect(status, out).toBe(0);
});
