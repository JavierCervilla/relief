/**
 * `deploy/entrypoint.sh` (RELE-59) on a real `sh` and a real `git`, with no
 * Docker and no network beyond loopback:
 * - a clone killed halfway (a `.git` with no branch yet) is fetched again,
 *   never taken for a finished one, and every branch arrives (CodeRabbit,
 *   PR #38);
 * - a remote that takes the connection and never answers does not stop the
 *   sync loop: the fetch is cut, reported on stderr and tried again (H1 of the
 *   adversarial pass, round 1, kept as a gate).
 */

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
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
  // The sync loop is a background subshell of the entrypoint: kill its group.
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

function newRoot(): string {
  root = mkdtempSync(join(tmpdir(), "relevo-entrypoint-"));
  return root;
}

/** A bare origin with `main` and a lease branch, one commit each. */
function origin(dir: string): { url: string; main: string; lease: string } {
  const work = join(dir, "work");
  git("init", "-q", "-b", "main", work);
  git("-C", work, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "a");
  const main = git("-C", work, "rev-parse", "HEAD");
  git("-C", work, "checkout", "-q", "-b", "relevo/leases/l1");
  git("-C", work, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "b");
  const lease = git("-C", work, "rev-parse", "HEAD");
  git("-C", work, "checkout", "-q", "main");
  const bare = join(dir, "origin.git");
  git("clone", "-q", "--bare", work, bare);
  return { url: `file://${bare}`, main, lease };
}

/**
 * Runs the entrypoint until its command exits. The sync loop it leaves in the
 * background shares its process group: `afterEach` kills that group.
 */
async function run(env: Record<string, string>, command: string[]): Promise<number | null> {
  child = spawn("sh", [ENTRYPOINT, ...command], { detached: true, stdio: "ignore", env: { ...GIT_ENV, ...env } });
  return new Promise((done) => child?.on("exit", (code) => done(code)));
}

describe("entrypoint · the first clone", () => {
  it("finishes a clone killed halfway, and every branch arrives", async () => {
    const dir = newRoot();
    const { url, main, lease } = origin(dir);
    const clone = join(dir, "clone");
    // What a clone killed while it waits for the remote's refs leaves: a .git, no HEAD.
    git("init", "-q", clone);

    expect(await run({ RELEVO_SYNC_DIR: clone, RELEVO_SYNC_URL: url, RELEVO_SYNC_SECONDS: "3600" }, ["true"])).toBe(0);

    expect(git("-C", clone, "rev-parse", "refs/remotes/origin/main")).toBe(main);
    expect(git("-C", clone, "cat-file", "-t", lease)).toBe("commit");
  });

  it("keeps a finished clone as it is", async () => {
    const dir = newRoot();
    const { url, main } = origin(dir);
    const clone = join(dir, "clone");
    git("clone", "-q", "--no-checkout", url, clone);
    const marker = join(clone, ".git", "relevo-kept");
    mkdirSync(marker);

    const env = { RELEVO_SYNC_DIR: clone, RELEVO_SYNC_URL: "file:///nowhere.git", RELEVO_SYNC_SECONDS: "3600" };
    expect(await run(env, ["true"])).toBe(0);

    expect(git("-C", clone, "rev-parse", "HEAD")).toBe(main);
    expect(existsSync(marker)).toBe(true);
  });
});

/** A remote that takes the connection and never says a word. Counts connections. */
async function silentRemote(): Promise<{ port: number; connections: () => number }> {
  let count = 0;
  server = createServer((socket) => {
    count++;
    sockets.push(socket);
    socket.on("data", () => { /* read, never answer */ });
    socket.on("error", () => { /* the test kills it */ });
  });
  await new Promise<void>((done) => server?.listen(0, "127.0.0.1", done));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;
  return { port, connections: () => count };
}

describe("entrypoint · the sync loop against a remote that stalls", () => {
  it("cuts a fetch that never ends, says so on stderr, and tries again", async () => {
    const dir = newRoot();
    const { url } = origin(dir);
    const clone = join(dir, "clone");
    git("clone", "-q", "--no-checkout", url, clone);
    const remote = await silentRemote();

    let stderr = "";
    child = spawn("sh", [ENTRYPOINT, "node", "-e", "setTimeout(() => {}, 15000)"], {
      detached: true,
      stdio: ["ignore", "ignore", "pipe"],
      env: {
        ...GIT_ENV,
        HOME: dir,
        RELEVO_SYNC_DIR: clone,
        // The entrypoint points origin at RELEVO_SYNC_URL on every start.
        RELEVO_SYNC_URL: `http://127.0.0.1:${remote.port}/relief.git`,
        RELEVO_SYNC_SECONDS: "1",
        RELEVO_SYNC_TIMEOUT: "2",
      },
    });
    child.stderr?.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });

    await new Promise((done) => setTimeout(done, 9_000));

    const seen = `connections: ${remote.connections()}, stderr: ${JSON.stringify(stderr)}`;
    expect(stderr.includes("git fetch failed or timed out"), seen).toBe(true);
    expect(remote.connections(), seen).toBeGreaterThanOrEqual(2);
  }, 20_000);
});
