import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { binaryPaths, ExecGitPort, linesByPath, parseRaw } from "../../src/desk/git-port.js";
import { MAX_BLOB_BYTES, MAX_BLOBS_READ, type FileChange } from "../../src/desk/ports.js";

/** A throwaway repo, isolated from the user's git config (signing, hooks, templates). */
class TempRepo {
  readonly dir = mkdtempSync(join(tmpdir(), "desk-git-"));
  readonly #env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

  constructor() {
    this.git("init", "-q", "-b", "main");
  }

  git(...args: string[]): string {
    const flags = ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false"];
    return execFileSync("git", [...flags, ...args], { cwd: this.dir, env: this.#env, encoding: "utf8" }).trim();
  }

  write(path: string, content: string | Buffer): void {
    mkdirSync(join(this.dir, path, ".."), { recursive: true });
    writeFileSync(join(this.dir, path), content);
  }

  commit(message: string): string {
    this.git("add", "-A");
    this.git("commit", "-q", "--allow-empty", "-m", message);
    return this.git("rev-parse", "HEAD");
  }
}

let repo: TempRepo;
let port: ExecGitPort;
const sha: Record<string, string> = {};

beforeAll(() => {
  repo = new TempRepo();
  repo.write("src/a.ts", "export const a = 1;\n");
  repo.write("src/run.sh", "echo hi\n");
  repo.write("src/old name.ts", "export const moved = 1;\n".repeat(5));
  repo.write("tests/gone.test.ts", "it('x', () => {});\n");
  sha.base = repo.commit("base");
  repo.write("tests/new é.test.ts", "it('red', () => { throw new Error(); });\n");
  repo.write("tests/fixture.bin", Buffer.from([0, 1, 2, 0, 255]));
  repo.write("src/a.ts", "export const a = 2;\n");
  unlinkSync(join(repo.dir, "tests/gone.test.ts"));
  repo.git("mv", "src/old name.ts", "src/new-name.ts");
  chmodSync(join(repo.dir, "src/run.sh"), 0o755);
  symlinkSync("../src/a.ts", join(repo.dir, "tests/link.test.ts"));
  sha.head = repo.commit("everything at once");
  repo.git("update-index", "--add", "--cacheinfo", `160000,${sha.base},vendor/sub`);
  repo.git("commit", "-q", "-m", "submodule");
  sha.sub = repo.git("rev-parse", "HEAD");
  repo.write("tests/late.test.ts", Buffer.concat([Buffer.from(`//${"x".repeat(9000)}\n`), Buffer.from([0xff, 0xfe])]));
  repo.write("tests/huge.test.ts", "a".repeat(MAX_BLOB_BYTES + 1));
  repo.write("tests/fine.test.ts", "// caf\u00e9\n");
  sha.content = repo.commit("content checks");
  for (let i = 0; i <= MAX_BLOBS_READ; i++) repo.write(`tests/many/${i}.test.ts`, `// ${i}\n`);
  sha.many = repo.commit("too many files");
  repo.write("src/a.ts", Buffer.concat([Buffer.from(`//${"x".repeat(9000)}\n`), Buffer.from([0])]));
  sha.lateModified = repo.commit("a modified file turns binary past byte 8000");
  port = new ExecGitPort(repo.dir);
});
afterAll(() => rmSync(repo.dir, { recursive: true, force: true }));

describe("GitPort over real git, against a temp repo", () => {
  it("parents: the single parent, none for a root commit, null for an unknown commit", async () => {
    expect(await port.parents(sha.head ?? "")).toEqual([sha.base]);
    expect(await port.parents(sha.base ?? "")).toEqual([]);
    expect(await port.parents("0123456789012345678901234567890123456789")).toBeNull();
  });

  it("changes: added, modified, deleted, renamed, mode change, symlink and binary", async () => {
    const changes = (await port.changes(sha.base ?? "", sha.head ?? "")) as FileChange[];
    const byPath = Object.fromEntries(changes.map((c) => [c.path, c]));
    expect(byPath["tests/new é.test.ts"]).toMatchObject({ status: "A", newMode: "100644", binary: false });
    expect(byPath["tests/fixture.bin"]).toMatchObject({ status: "A", binary: true });
    expect(byPath["src/a.ts"]).toMatchObject({ status: "M", oldMode: "100644", newMode: "100644" });
    expect(byPath["tests/gone.test.ts"]).toMatchObject({ status: "D", newMode: "000000" });
    expect(byPath["src/new-name.ts"]).toMatchObject({ status: "R", oldPath: "src/old name.ts" });
    expect(byPath["src/run.sh"]).toMatchObject({ status: "M", oldMode: "100644", newMode: "100755" });
    expect(byPath["tests/link.test.ts"]).toMatchObject({ status: "A", newMode: "120000" });
  });

  it("changes: a submodule (gitlink) shows mode 160000", async () => {
    expect(await port.changes(sha.head ?? "", sha.sub ?? "")).toEqual([
      expect.objectContaining({ status: "A", path: "vendor/sub", newMode: "160000" }),
    ]);
  });

  it("reads every added blob whole: invalid UTF-8 past byte 8000 is binary, an oversized file is tooLarge", async () => {
    const changes = (await port.changes(sha.sub ?? "", sha.content ?? "")) as FileChange[];
    const byPath = Object.fromEntries(changes.map((c) => [c.path, c]));
    expect(byPath["tests/late.test.ts"]).toMatchObject({ binary: true, tooLarge: false });
    expect(byPath["tests/huge.test.ts"]).toMatchObject({ tooLarge: true });
    expect(byPath["tests/fine.test.ts"]).toMatchObject({ binary: false, tooLarge: false });
  });

  it("reads a modified file's blob whole too: a NUL past byte 8000 is binary (RELE-11, J3)", async () => {
    const changes = (await port.changes(sha.many ?? "", sha.lateModified ?? "")) as FileChange[];
    expect(changes).toEqual([expect.objectContaining({ status: "M", path: "src/a.ts", binary: true })]);
  });

  it("counts lines added plus removed per file", async () => {
    const changes = (await port.changes(sha.base ?? "", sha.head ?? "")) as FileChange[];
    const lines = Object.fromEntries(changes.map((c) => [c.path, c.lines]));
    expect(lines["src/a.ts"]).toBe(2);
    expect(lines["tests/gone.test.ts"]).toBe(1);
    expect(lines["tests/fixture.bin"]).toBe(0);
  });

  it("isAncestor: true for an ancestor or itself, false otherwise, null for an unknown commit", async () => {
    expect(await port.isAncestor(sha.base ?? "", sha.head ?? "")).toBe(true);
    expect(await port.isAncestor(sha.head ?? "", sha.head ?? "")).toBe(true);
    expect(await port.isAncestor(sha.head ?? "", sha.base ?? "")).toBe(false);
    expect(await port.isAncestor("0123456789012345678901234567890123456789", sha.head ?? "")).toBeNull();
    await expect(port.isAncestor("--all", sha.head ?? "")).rejects.toThrow(/40-char/);
  });

  it("more added files than it reads is too_large, before reading any", async () => {
    expect(await port.changes(sha.content ?? "", sha.many ?? "")).toEqual({ error: "too_large" });
  });

  it("a diff larger than the buffer is a typed too_large, not a throw", async () => {
    expect(await new ExecGitPort(repo.dir, 64).changes(sha.base ?? "", sha.head ?? "")).toEqual({ error: "too_large" });
  });

  it("the desk's own GIT_* environment does not reach git", async () => {
    const saved = process.env.GIT_DIR;
    process.env.GIT_DIR = join(repo.dir, "no-such-git-dir");
    try {
      expect(await port.parents(sha.head ?? "")).toEqual([sha.base]);
    } finally {
      if (saved === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = saved;
    }
  });

  it("the global git config of the desk's HOME is not read (a broken one does not break the port)", async () => {
    const saved = process.env.HOME;
    const home = mkdtempSync(join(tmpdir(), "desk-home-"));
    writeFileSync(join(home, ".gitconfig"), "[broken\n");
    process.env.HOME = home;
    try {
      expect(await port.parents(sha.head ?? "")).toEqual([sha.base]);
    } finally {
      if (saved === undefined) delete process.env.HOME;
      else process.env.HOME = saved;
      rmSync(home, { recursive: true, force: true });
    }
  });

  it("refuses anything that is not a full sha before it reaches git", async () => {
    for (const bad of ["--output=/tmp/x", "HEAD", "main", `${sha.head ?? ""} `, "-n"]) {
      await expect(port.parents(bad)).rejects.toThrow(/40-char/);
      await expect(port.changes(sha.base ?? "", bad)).rejects.toThrow(/40-char/);
    }
  });
});

describe("-z parsers", () => {
  it("raw: two paths for a rename or copy, one otherwise; a path may hold a tab or a colon", () => {
    const raw = ":000000 100644 0 1 A\0:x\tb\0:100644 100644 1 2 R087\0old\0new\0";
    expect(parseRaw(raw).map((c) => [c.status, c.oldPath, c.path])).toEqual([
      ["A", null, ":x\tb"],
      ["R", "old", "new"],
    ]);
  });

  it("numstat: `-` is binary, for a plain path, a tabbed path and a rename target", () => {
    expect([...binaryPaths("-\t-\ta\tb\0" + "1\t0\tc\0" + "-\t-\t\0old\0new\0")]).toEqual(["a\tb", "new"]);
  });

  it("numstat: lines added plus deleted per new path, 0 for binary", () => {
    const lines = linesByPath("3\t2\ta\tb\0" + "-\t-\tbin\0" + "4\t1\t\0old\0new\0");
    expect([...lines]).toEqual([["a\tb", 5], ["bin", 0], ["new", 5]]);
  });
});
