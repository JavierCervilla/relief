/**
 * Red test of a Relevo desk unit, from the follow-up of RELE-11: J3 reads `unit_commit..head_sha`, so once
 * an agent merges the default branch (what JOIN.md asks for, never a rebase), every file `main` changed
 * since counts as the agent's and the submission is `protected_path`. J3 judges what the agent did to what
 * it merged. The git here is a fake over whole trees: no process, no clone.
 */

import { describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../../src/desk/config.js";
import { judge } from "../../../src/desk/judge/judge.js";
import type { FileChange, GitPort } from "../../../src/desk/ports.js";
import { leaseBranch } from "../../../src/desk/store/desk-store.js";
import { unitFixture } from "../store/helpers.js";
import { FakeForge, judgePorts, PR_URL, RED, SOURCE } from "./scenarios.js";

type Tree = Readonly<Record<string, string>>;
interface Commit {
  tree: Tree;
  parents: readonly string[];
}

const UNIT = unitFixture(1);
const MAIN = "c".repeat(40);
const HEAD = "d".repeat(40);
const NEW_TEST = "tests/http/new-on-main.test.ts";
const OLD_TEST = "tests/old.test.ts";
const SERVER = "src/http/server.ts";

const AT_BASE: Tree = { [SOURCE]: "lease 1", [SERVER]: "server 1", [OLD_TEST]: "old 1" };
const AT_UNIT: Tree = { ...AT_BASE, [RED]: "red" };
/** What the default branch did since: a new test, a changed one, and source outside `allowed_paths`. */
const AT_MAIN: Tree = { ...AT_BASE, [SERVER]: "server 2", [OLD_TEST]: "old 2", [NEW_TEST]: "new" };
/** The default branch merged into the unit, with the fix. */
const MERGED: Tree = { ...AT_MAIN, [RED]: "red", [SOURCE]: "lease 2" };

const without = (tree: Tree, path: string): Tree => Object.fromEntries(Object.entries(tree).filter(([p]) => p !== path));

function change(path: string, from: string | undefined, to: string | undefined): FileChange {
  const status = from === undefined ? "A" : to === undefined ? "D" : "M";
  const mode = (content: string | undefined) => (content === undefined ? "000000" : "100644");
  return { status, path, oldPath: null, oldMode: mode(from), newMode: mode(to), binary: false, tooLarge: false, lines: 2 };
}

/** The history base → unit and base → main, with `head` as given; `origin/main` is MAIN. */
function gitWith(head: Commit): GitPort {
  const commits = new Map<string, Commit>([
    [UNIT.base_sha, { tree: AT_BASE, parents: [] }],
    [UNIT.unit_commit, { tree: AT_UNIT, parents: [UNIT.base_sha] }],
    [MAIN, { tree: AT_MAIN, parents: [UNIT.base_sha] }],
    [HEAD, head],
  ]);
  const treeOf = (sha: string): Tree => commits.get(sha)?.tree ?? {};
  const reaches = (from: string, to: string): boolean =>
    from === to || (commits.get(from)?.parents ?? []).some((parent) => reaches(parent, to));
  return {
    parents: async (sha) => [...(commits.get(sha)?.parents ?? [])],
    isAncestor: async (ancestor, descendant) => reaches(descendant, ancestor),
    blobId: async (sha, path) => treeOf(sha)[path] ?? null,
    mergeBase: async (sha, branch) => (branch !== "main" ? null : reaches(sha, MAIN) ? MAIN : UNIT.base_sha),
    changes: async (from, to) => {
      const [a, b] = [treeOf(from), treeOf(to)];
      const paths = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((p) => a[p] !== b[p]);
      return paths.map((p) => change(p, a[p], b[p]));
    },
  };
}

/** The judge's answer on a head with `tree`: the reason it gives, or `judging` when J1-J3 pass. */
async function judged(tree: Tree, parents: readonly string[] = [UNIT.unit_commit, MAIN]): Promise<string> {
  const forge = new FakeForge();
  forge.open(PR_URL, leaseBranch("L-0123456789"), HEAD);
  const deps = { config: loadDeskConfig("desk.config.json"), git: gitWith({ tree, parents }), forge, ...judgePorts() };
  const sent = { id: "S-0123456789", handle: "alice", lease_id: "L-0123456789", pr_url: PR_URL, head_sha: HEAD, unit: UNIT, prConflict: false };
  const result = await judge(sent, deps);
  return result.verdict === null ? "judging" : `${result.reason}`;
}

describe("J3 · a head that merged the default branch", () => {
  it("counts what the agent did, not what the default branch brought", async () => {
    expect(await judged(MERGED)).toBe("judging");
  });

  it.each([
    ["takes back a test the default branch changed", { ...MERGED, [OLD_TEST]: "old 1" }, "protected_path"],
    ["drops a test the default branch added", without(MERGED, NEW_TEST), "protected_path"],
    ["changes the unit's red test", { ...MERGED, [RED]: "green" }, "protected_path"],
    ["deletes the unit's red test", without(MERGED, RED), "protected_path"],
    ["takes back source outside allowed_paths", { ...MERGED, [SERVER]: "server 1" }, "scope_violation"],
    ["changes source outside allowed_paths", { ...MERGED, [SERVER]: "server 3" }, "scope_violation"],
  ])("still refuses one that %s", async (_what, tree, reason) => {
    expect(await judged(tree)).toBe(reason);
  });

  it("is judged as before without a merge: the default branch's files copied in are the agent's", async () => {
    expect(await judged({ ...AT_UNIT, [SOURCE]: "lease 2" }, [UNIT.unit_commit])).toBe("judging");
    expect(await judged(MERGED, [UNIT.unit_commit])).toBe("protected_path");
  });
});
