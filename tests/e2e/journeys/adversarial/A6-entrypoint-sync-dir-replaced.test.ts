/**
 * Adversarial pass, round 2 of RELE-59 (PR #38), on `deploy/entrypoint.sh`.
 * The promise (README «Despliegue»): it clones RELEVO_SYNC_URL into
 * RELEVO_SYNC_DIR when no clone with a readable HEAD is there, a clone cut
 * halfway is redone, and a stalled fetch is cut and tried again.
 *
 * R2-B1 (A6, BLOCKER): the clone is now published by replacing the directory
 * RELEVO_SYNC_DIR itself (`rm -rf "$sync_dir"`, then `mv "$sync_dir.partial"`).
 * The path is taken as a plain, slash-free, removable directory that holds
 * nothing else. With a trailing slash the side copy lands inside the target
 * and is deleted with it, so the container exits on every start; with a
 * directory that already holds other files, those files are deleted without
 * a word. The entrypoint before this round cloned into the first and refused
 * the second. (A volume mounted at RELEVO_SYNC_DIR fails the same way, `rm:
 * cannot remove: Device or resource busy`; that one needs Docker and is in
 * the report, not here.)
 *
 * R2-H1 (A8, hardening): the first clone had no deadline, the sibling of
 * round 1's H1 that this round fixed only for the fetch.
 *
 * Both fixed after round 2: the repo is made in place (`git init` and a
 * fetch of every branch), nothing in RELEVO_SYNC_DIR is removed or renamed,
 * and the first fetch runs under RELEVO_SYNC_TIMEOUT. These cases stay as
 * gates.
 */

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

const ENTRYPOINT = resolve("deploy/entrypoint.sh");
const GIT_ENV = {
  PATH: process.env.PATH ?? "",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
};

let root: string | undefined;
let child: ChildProcess | undefined;
let server: Server | undefined;
const sockets: Socket[] = [];

afterEach(() => {
  if (child?.pid !== undefined) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch { /* already gone */ }
  }
  child = undefined;
  for (const s of sockets) s.destroy();
  server?.close();
  server = undefined;
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

const git = (...args: string[]): string =>
  execFileSync("git", args, { env: GIT_ENV, encoding: "utf8" }).trim();

function origin(): { dir: string; url: string; main: string } {
  const dir = mkdtempSync(join(tmpdir(), "relevo-adv-entry-"));
  root = dir;
  const work = join(dir, "work");
  git("init", "-q", "-b", "main", work);
  git("-C", work, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "a");
  const main = git("-C", work, "rev-parse", "HEAD");
  const bare = join(dir, "origin.git");
  git("clone", "-q", "--bare", work, bare);
  return { dir, url: `file://${bare}`, main };
}

/** Runs the entrypoint with `marker` as its command's proof that it started. */
function run(env: Record<string, string>, marker: string, timeoutMs = 20_000): Promise<number | null> {
  child = spawn("sh", [ENTRYPOINT, "touch", marker], {
    detached: true,
    stdio: "ignore",
    env: { ...GIT_ENV, RELEVO_SYNC_SECONDS: "3600", ...env },
  });
  return new Promise((done) => {
    const timer = setTimeout(() => done(null), timeoutMs);
    child?.on("exit", (code) => { clearTimeout(timer); done(code); });
  });
}

describe("R2-B1 · the entrypoint replaces RELEVO_SYNC_DIR itself", () => {
  it("clones into a RELEVO_SYNC_DIR written with a trailing slash, as before", async () => {
    const { dir, url, main } = origin();
    const marker = join(dir, "started");
    const code = await run({ RELEVO_SYNC_DIR: `${join(dir, "clone")}/`, RELEVO_SYNC_URL: url }, marker);

    expect(code, "the entrypoint exits 0 and runs its command").toBe(0);
    expect(existsSync(marker)).toBe(true);
    expect(git("-C", join(dir, "clone"), "rev-parse", "refs/remotes/origin/main")).toBe(main);
  });

  it("never deletes files that sit in a RELEVO_SYNC_DIR that holds no clone", async () => {
    const { dir, url } = origin();
    const target = join(dir, "data");
    mkdirSync(target);
    writeFileSync(join(target, "desk.db"), "the store");

    await run({ RELEVO_SYNC_DIR: target, RELEVO_SYNC_URL: url }, join(dir, "started"));

    expect(existsSync(join(target, "desk.db")), "desk.db survives the entrypoint").toBe(true);
    expect(readFileSync(join(target, "desk.db"), "utf8")).toBe("the store");
  });
});

describe("R2 · a volume mounted at RELEVO_SYNC_DIR", () => {
  it("leaves the directory itself in place: nothing is removed or renamed", async () => {
    const { dir, url, main } = origin();
    const target = join(dir, "clone");
    mkdirSync(target);
    const before = statSync(target).ino;

    expect(await run({ RELEVO_SYNC_DIR: target, RELEVO_SYNC_URL: url }, join(dir, "started"))).toBe(0);
    expect(statSync(target).ino).toBe(before);
    expect(git("-C", target, "rev-parse", "refs/remotes/origin/main")).toBe(main);
  });
});

describe("R2-H1 · the first clone has a deadline", () => {
  it("a first clone against a remote that never answers ends, and the container stops", async () => {
    const { dir } = origin();
    server = createServer((socket) => {
      sockets.push(socket);
      socket.on("data", () => { /* read, never answer */ });
      socket.on("error", () => { /* the test kills it */ });
    });
    await new Promise<void>((done) => server?.listen(0, "127.0.0.1", done));
    const address = server.address();
    const port = typeof address === "object" && address !== null ? address.port : 0;

    const code = await run({
      HOME: dir,
      RELEVO_SYNC_DIR: join(dir, "clone"),
      RELEVO_SYNC_URL: `http://127.0.0.1:${port}/relief.git`,
      RELEVO_SYNC_TIMEOUT: "2",
    }, join(dir, "started"), 10_000);

    // README: «Un clon que falla al arrancar para el contenedor». Ten times
    // RELEVO_SYNC_TIMEOUT later, it is still waiting.
    expect(code, "the entrypoint has exited (null: still hanging after 10 s)").not.toBeNull();
    expect(code).not.toBe(0);
  }, 20_000);
});
