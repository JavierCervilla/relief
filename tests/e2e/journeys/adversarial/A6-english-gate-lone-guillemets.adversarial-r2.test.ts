/**
 * Adversarial pass on RELE-78 (PR #60, qa-adversario, round 2), on the diff 5c1a664..6358b51: the
 * vendored English gate now joins a citation that wraps across lines. The promise: a citation between
 * guillemets may wrap onto the next lines, and an opener that never closes hides nothing. A guillemet
 * is also a navigation arrow ("Previous" and "Next" links, breadcrumbs), and the join pairs a lone
 * opening arrow with a lone closing arrow up to three lines below, hiding the Spanish line between
 * them; the scanner before this diff flagged it. It is the class of AgenticFramework T-677 r1 H1
 * (guillemets that are not citation boundaries), but outside a code span, so that fix would not
 * cover it.
 *
 * HARDENING (triage T-339): the Spanish line has to sit between the two arrows, and no file of relief
 * has a lone arrow today. Each case asserts the right behavior inside `it.fails`, so it turns red the
 * day it is fixed.
 */

import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it } from "vitest";

// A PR opened after `blockingSince`: the gate blocks instead of warning.
const PR_CREATED = "2026-12-20T00:00:00Z";
// Spanish prose kept in a literal, so this file does not trip the gate itself.
const SPANISH = "el texto queda oculto para los demás";
const PAGER = `[\u00ab Previous](a.md)\n${SPANISH}\n[Next \u00bb](b.md)\n`;

let dir: string;
const git = (...args: string[]): string => {
  const out = spawnSync("git", ["-C", dir, ...args], { encoding: "utf8" });
  if (out.status !== 0) throw new Error(`git ${args.join(" ")}: ${out.stderr}`);
  return out.stdout.trim();
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "english-gate-r2-"));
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

/** Commits `docs/page.md` with `body`, then runs the gate as the PR job does. */
function gate(body: string, text?: string): { status: number | null; out: string } {
  const base = git("rev-parse", "HEAD");
  mkdirSync(join(dir, "docs"), { recursive: true });
  writeFileSync(join(dir, "docs", "page.md"), body);
  git("add", ".");
  git("commit", "-q", "-m", "Add a page");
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

it("control: the Spanish line alone is caught", () => {
  const { status, out } = gate(`# Page\n\n${SPANISH}\n`);
  expect(status, out).toBe(1);
  expect(out).toContain("docs/page.md:3:");
});

it.fails("H3: a Spanish line between two pager arrows in Markdown is caught", () => {
  const { status, out } = gate(PAGER);
  expect(status, out).toBe(1);
  expect(out).toContain("docs/page.md:2:");
});

it.fails("H3: a Spanish line between two pager arrows in the PR body is caught", () => {
  const { status, out } = gate("# Page\n", `## Summary\n\n${PAGER}`);
  expect(status, out).toBe(1);
  expect(out).toContain("pr-body.md:4:");
});
