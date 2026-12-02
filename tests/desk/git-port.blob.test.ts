/** `ExecGitPort.blobId` (RELE-13) on a throwaway repo: J6's ratchet compares repros by this id. */

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { ExecGitPort } from "../../src/desk/git-port.js";
import { TempRepo } from "./judge/scenarios.js";

let repo: TempRepo;
let git: ExecGitPort;
let first = "";
let second = "";
beforeAll(() => {
  repo = new TempRepo();
  repo.write("tests/a.test.ts", "it('a', () => {});\n");
  repo.git("add", "-A");
  repo.git("commit", "-q", "-m", "a");
  first = repo.git("rev-parse", "HEAD");
  second = repo.commitOn(first, () => repo.write("tests/a.test.ts", "it('b', () => {});\n"));
  git = new ExecGitPort(repo.dir);
});
afterAll(() => repo.dispose());

describe("blobId", () => {
  it("is the blob git stores for the path in that commit", async () => {
    expect(await git.blobId(first, "tests/a.test.ts")).toBe(repo.git("rev-parse", `${first}:tests/a.test.ts`));
    expect(await git.blobId(first, "tests/a.test.ts")).toMatch(/^[0-9a-f]{40}$/);
  });

  it("changes with the content", async () => {
    expect(await git.blobId(second, "tests/a.test.ts")).not.toBe(await git.blobId(first, "tests/a.test.ts"));
  });

  it("is null for a path the commit lacks, or a commit the repo lacks", async () => {
    expect(await git.blobId(first, "tests/missing.test.ts")).toBeNull();
    expect(await git.blobId("0".repeat(40), "tests/a.test.ts")).toBeNull();
  });

  it("refuses what is not a SHA or a repo path before git sees it", async () => {
    await expect(git.blobId("HEAD", "tests/a.test.ts")).rejects.toThrow();
    await expect(git.blobId(first, "../outside")).rejects.toThrow();
  });
});
