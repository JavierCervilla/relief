/**
 * Adversarial pass, round 3, on the judge's J3 (RELE-11): the two matchers (node's `matchesGlob`
 * with `dot: false` for `allowed_paths`, minimatch 11 with `dot: true` for protected globs). A path
 * a glob allows must be protected by the same glob, and judging one submission must not stall the
 * desk. `it.fails` is an open finding; `it` is a probe the judge held.
 */

import { matchesGlob } from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../../src/desk/config.js";
import { ExecGitPort } from "../../../src/desk/git-port.js";
import { judge, type JudgeDeps } from "../../../src/desk/judge/judge.js";
import { isAllowed, isProtected } from "../../../src/desk/judge/paths.js";
import { RepoGlobSchema } from "../../../src/desk/primitives.js";
import { leaseBranch } from "../../../src/desk/store/desk-store.js";
import { buildRepo, FakeJudgeChecks, FakeForge, PR_URL, unitOf, type Built } from "./scenarios.js";

let built: Built;
let forge: FakeForge;
let deps: JudgeDeps;

beforeAll(() => {
  built = buildRepo();
});
afterAll(() => built.repo.dispose());
beforeEach(() => {
  forge = new FakeForge();
  deps = { config: loadDeskConfig("desk.config.json"), git: new ExecGitPort(built.repo.dir), forge, checks: new FakeJudgeChecks() };
});

const STORE = "src/desk/store/";
/** Five stars in one segment: a valid glob, read by node's matcher with nested backtracking. */
const STARRY = `${STORE}*_*_*_*_*.ts`;

describe("A10 judging one submission must not stall the desk", () => {
  // Finding: `isAllowed` runs node's `path.matchesGlob` for every touched path against every allowed
  // glob until one matches. With a valid glob of several stars in one segment (`*_*_*_*_*.ts`) and a
  // file name the submitter picks (180 underscores, no `.ts`), each call backtracks for seconds on
  // the desk's one event loop (240 underscores and two files: 27 s here); minimatch 11 (the
  // protected side) answers the same pair in a millisecond. Every other request waits meanwhile.
  it(
    "J3 on one long file name against a five-star allowed glob ends within 1 s",
    async () => {
      expect(RepoGlobSchema.safeParse(STARRY).success).toBe(true);
      const unit = { ...unitOf(built), allowed_paths: [STARRY, `${STORE}**`] };
      const head = built.repo.commitOn(built.unitCommit, () => {
        built.repo.write(`${STORE}${"_".repeat(180)}`, "x\n");
      });
      forge.open(PR_URL, leaseBranch("L-0123456789"), head);
      const c = { id: "S-adversarial3", handle: "alice", lease_id: "L-0123456789", pr_url: PR_URL, head_sha: head };
      const started = Date.now();
      await judge({ ...c, unit, prConflict: false }, deps);
      expect(Date.now() - started).toBeLessThan(1000);
    },
    120_000,
  );

  it("held: the protected side (minimatch 11) answers the same pair at once", () => {
    const started = Date.now();
    expect(isProtected(`${STORE}${"_".repeat(240)}`, [STARRY])).toBe(false);
    expect(Date.now() - started).toBeLessThan(200);
  });
});

describe("A3 what a glob allows, the same glob protects", () => {
  // 21 shapes the schema accepts: braces with empty and slash-ended alternatives, classes with a
  // dot, a leading `]`, ranges and `!`/`^`, `@`/`+` that are literal without parentheses, globstars.
  const globs = [
    "{,**/}.npmrc",
    "{,src/}.env",
    "src/{a,b/}.x",
    "**/*.env",
    "**/[.]env",
    "[]a]x",
    "[a-c]*",
    "[!a]x",
    "[^a]x",
    "@x/**",
    "+x",
    "a+(b)",
    "**/*",
    "*/**",
    "src/**/*.ts",
    "{a,b}/{c,d}",
    "?",
    "**/?x",
    "a/**/b",
    "x{,/y}",
    "[.-0]x",
  ];
  const paths = [".npmrc", "w/.npmrc", "src/.env", ".env", "a/.env", "]x", "ax", "bx", ".x", "@x/y", "@x/.y", "+x",
    "a+(b)", "ab", "x/.y", ".a/b", "src/a/.b.ts", "src/x.ts", "a/c", "b/d", "a", ".", "z/.x", "a/b", "a/.c/b", "x/y",
    "-x", "/x", "0x"];

  it("held: no pair where node's matcher allows and minimatch dot: true does not protect", () => {
    const misses: string[] = [];
    for (const glob of globs.filter((g) => RepoGlobSchema.safeParse(g).success)) {
      for (const path of paths) {
        if (matchesGlob(path, glob) && !isProtected(path, [glob])) misses.push(`${glob} ${path}`);
      }
    }
    expect(misses).toEqual([]);
  });

  it("held: a path that holds U+E000 is just another name now (not .github), and src/** does not allow it", () => {
    expect(isProtected("github/workflows/ci.yml", [".github/**"])).toBe(false);
    expect(isAllowed("github/workflows/ci.yml", ["src/**"])).toBe(false);
    expect(isProtected(".github/workflows/ci.yml", [".github/**"])).toBe(true);
  });
});
