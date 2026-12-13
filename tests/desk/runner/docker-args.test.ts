import { spawnSync } from "node:child_process";
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { RunnerConfigSchema } from "../../../src/desk/runner/config.js";
import {
  depsArgs,
  depsSteps,
  FULL_CHECK,
  LAUNCHER,
  REPORT_FILE,
  REPORT_READER,
  reportArgs,
  runArgs,
  STARTED_FILE,
  testArgs,
} from "../../../src/desk/runner/docker-args.js";

const IMAGE = `node:22-slim@sha256:${"b".repeat(64)}`;
const config = RunnerConfigSchema.parse({
  image: IMAGE,
  cloneDir: "/c",
  cacheDir: "/k",
  workDir: "/w",
  user: "1000:1001",
  pidsLimit: 99,
  memory: "512m",
  cpus: 1.5,
  tmpfsSize: "64m",
});
const mounts = { checkout: "/w/r/checkout", modules: "/k/x/node_modules" };
const ARGV = ["npx", "vitest", "run", "tests/a.test.ts", "-t", "^a > b$"];
const NONCE = "0123456789abcdef0123456789abcdef";

/** The value that follows `flag`, for every time it appears. */
const valuesOf = (args: string[], flag: string): string[] =>
  args.flatMap((a, i) => (a === flag ? [args[i + 1] ?? ""] : []));

describe("runArgs", () => {
  const args = runArgs(config, "relevo-run-1", mounts);

  it("is a detached docker run with every hardening flag", () => {
    expect(args[0]).toBe("run");
    expect(args).toContain("--detach");
    expect(args).not.toContain("--rm");
    expect(args).toContain("--read-only");
    expect(valuesOf(args, "--name")).toEqual(["relevo-run-1"]);
    expect(valuesOf(args, "--network")).toEqual(["none"]);
    expect(valuesOf(args, "--user")).toEqual(["1000:1001"]);
    expect(valuesOf(args, "--cap-drop")).toEqual(["ALL"]);
    expect(valuesOf(args, "--security-opt")).toEqual(["no-new-privileges"]);
    expect(valuesOf(args, "--pids-limit")).toEqual(["99"]);
    expect(valuesOf(args, "--memory")).toEqual(["512m"]);
    expect(valuesOf(args, "--memory-swap")).toEqual(["512m"]);
    expect(valuesOf(args, "--cpus")).toEqual(["1.5"]);
    expect(valuesOf(args, "--log-driver")).toEqual(["none"]);
    expect(valuesOf(args, "--tmpfs")).toContain("/tmp:rw,size=64m");
  });

  it("sizes the V8 heap explicitly at three quarters of the memory limit, the desk's NODE_OPTIONS only", () => {
    expect(valuesOf(args, "--env")).toEqual(["HOME=/tmp", "NODE_OPTIONS=--max-old-space-size=384"]);
    const big = runArgs(RunnerConfigSchema.parse({ ...config, memory: "1g" }), "r", mounts);
    expect(valuesOf(big, "--env")).toContain("NODE_OPTIONS=--max-old-space-size=768");
    expect(valuesOf(depsArgs(config, "d", "/k/.tmp-1"), "--env").join(" ")).not.toContain("NODE_OPTIONS");
  });

  it("mounts only the checkout and the modules, both read-only: no host dir is writable", () => {
    expect(valuesOf(args, "--mount")).toEqual([
      "type=bind,src=/w/r/checkout,dst=/work,readonly",
      "type=bind,src=/k/x/node_modules,dst=/work/node_modules,readonly",
    ]);
    expect(valuesOf(args, "--workdir")).toEqual(["/work"]);
  });

  it("only idles in the pinned image, for timeoutMs plus a margin: the command comes with docker exec", () => {
    const at = args.indexOf(IMAGE);
    expect(args[at - 1]).toBe("--entrypoint=node");
    expect(args.slice(at + 1)).toEqual(["-e", "setTimeout(() => {}, 600000)"]);
    const deps = depsArgs(config, "relevo-deps-1", "/k/.tmp-1");
    expect(deps.slice(deps.indexOf(IMAGE) + 1)).toEqual(["-e", "setTimeout(() => {}, 900000)"]);
    expect(args.filter((a) => a === IMAGE)).toHaveLength(1);
  });

  it("gives vite's cache dirs and the report a tmpfs, the report's of reportTmpfsSize", () => {
    expect(valuesOf(args, "--tmpfs")).toEqual([
      "/tmp:rw,size=64m",
      "/work/node_modules/.vite:rw,size=64m,mode=1777",
      "/work/node_modules/.vite-temp:rw,size=64m,mode=1777",
      "/work/node_modules/.vitest-cache:rw,size=64m,mode=1777",
      "/report:rw,size=16m,mode=1777",
    ]);
  });
});

describe("testArgs and reportArgs", () => {
  it("runs argv through the start launcher in the named container, then the reporters", () => {
    expect(testArgs("relevo-run-1", ARGV, NONCE)).toEqual([
      "exec", "relevo-run-1", "node", "-e", LAUNCHER, "--", STARTED_FILE, NONCE, ...ARGV,
      "--reporter=tap-flat",
      "--reporter=json",
      `--outputFile.json=${REPORT_FILE}`,
    ]);
    expect(STARTED_FILE).toBe("/report/.relevo-started");
  });

  it("reads the report and the start marker with the no-follow reader, capped", () => {
    expect(reportArgs("relevo-run-1", 99)).toEqual([
      "exec", "relevo-run-1", "node", "-e", REPORT_READER, REPORT_FILE, "99", STARTED_FILE,
      "/sys/fs/cgroup", "/tmp", "/work/node_modules/.vite", "/work/node_modules/.vite-temp",
      "/work/node_modules/.vitest-cache", "/report",
    ]);
    expect(REPORT_READER).toContain("O_NOFOLLOW");
  });
});

describe("LAUNCHER", () => {
  const dir = mkdtempSync(join(tmpdir(), "launcher-"));
  let n = 0;
  const launch = (program: string[], marker = join(dir, `started-${++n}`)) =>
    spawnSync(process.execPath, ["-e", LAUNCHER, "--", marker, NONCE, ...program], { encoding: "utf8" });
  const node = (code: string) => [process.execPath, "-e", code];

  it("writes the nonce to the marker before the program runs, and exits with its code", () => {
    const marker = join(dir, "before");
    const r = launch(node(`process.stdout.write(require("fs").readFileSync(${JSON.stringify(marker)}, "utf8"));
      process.exit(3)`), marker);
    expect(r.stdout).toBe(NONCE);
    expect(r.status).toBe(3);
    expect(readFileSync(marker, "utf8")).toBe(NONCE);
  });

  it("gives the program its argv untouched, with no nonce in its argv or env", () => {
    const r = launch([...node("console.log(JSON.stringify([process.argv.slice(1), process.env]))"),
      "--", "--reporter=json", "-t", "^a > b$"]);
    const [argv, env] = JSON.parse(r.stdout) as [string[], Record<string, string>];
    expect(argv).toEqual(["--reporter=json", "-t", "^a > b$"]);
    expect(JSON.stringify(env)).not.toContain(NONCE);
    expect(r.status).toBe(0);
  });

  it.each([
    ["the marker already exists", (m: string) => { writeFileSync(m, NONCE); return m; }],
    ["the marker is a symlink", (m: string) => { symlinkSync(join(dir, "nowhere"), m); return m; }],
    ["the marker's dir does not exist", (m: string) => join(m, "x")],
  ])("never runs the program when it cannot write a new marker: %s", (_, make) => {
    const marker = make(join(dir, `refused-${++n}`));
    const ran = join(dir, `ran-${n}`);
    const r = launch(node(`require("fs").writeFileSync(${JSON.stringify(ran)}, "x")`), marker);
    expect(r.status).toBe(125);
    expect(r.stderr).toContain("relevo: no start marker");
    expect(existsSync(ran)).toBe(false);
    expect(existsSync(join(dir, "nowhere"))).toBe(false);
  });

  it("exits 128 plus the signal that killed the program, as docker exec does", () => {
    expect(launch(node("process.kill(process.pid, 'SIGTERM')")).status).toBe(143);
  });

  it("exits 127 when the program is not there, 126 when it cannot be run", () => {
    expect(launch(["/nonexistent/program"]).status).toBe(127);
    expect(launch([dir]).status).toBe(126);
  });
});

describe("REPORT_READER", () => {
  const dir = mkdtempSync(join(tmpdir(), "report-reader-"));
  const marker = join(dir, ".started");
  const cgroup = join(dir, "cgroup");
  // cgroup v2: `max` in memory.events is the limit reached and reclaimed, not a kill.
  const events = (memory: string, pids: string) => {
    mkdirSync(cgroup, { recursive: true });
    writeFileSync(join(cgroup, "memory.events"), memory);
    writeFileSync(join(cgroup, "pids.events"), pids);
  };
  events("low 0\nhigh 0\nmax 3\noom 0\noom_kill 0\n", "max 0\n");
  const read = (path: string, max = 1024, tmpfs = [dir]) =>
    spawnSync(process.execPath, ["-e", REPORT_READER, path, String(max), marker, cgroup, ...tmpfs], {
      encoding: "utf8",
    });
  const NONE = "relevo-started:none\nrelevo-limits:none\n";

  it("frames a regular file with its byte count", () => {
    writeFileSync(join(dir, "ok.json"), '{"é":1}');
    const r = read(join(dir, "ok.json"));
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(`${NONE}relevo-report:ok:8\n{"é":1}`);
  });

  it("frames a missing file as missing", () => {
    expect(read(join(dir, "none.json")).stdout).toBe(`${NONE}relevo-report:missing\n`);
  });

  it("frames the start marker's nonce first", () => {
    writeFileSync(marker, NONCE);
    expect(read(join(dir, "none.json")).stdout).toBe(
      `relevo-started:${NONCE}\nrelevo-limits:none\nrelevo-report:missing\n`,
    );
    rmSync(marker);
  });

  it.each([
    ["a symlink", () => {
      writeFileSync(join(dir, "nonce"), NONCE);
      symlinkSync(join(dir, "nonce"), marker);
    }],
    ["not a nonce", () => writeFileSync(marker, `${NONCE}\n`)],
    ["a directory", () => mkdirSync(marker)],
  ])("frames a start marker that is %s as none", (_, make) => {
    make();
    expect(read(join(dir, "none.json")).stdout).toBe(`${NONE}relevo-report:missing\n`);
    rmSync(marker, { recursive: true, force: true });
  });

  it.each([
    ["a symlink", () => {
      writeFileSync(join(dir, "target.json"), "{}");
      symlinkSync(join(dir, "target.json"), join(dir, "link.json"));
      return join(dir, "link.json");
    }],
    ["a directory", () => {
      mkdirSync(join(dir, "dir.json"));
      return join(dir, "dir.json");
    }],
    ["a FIFO", () => {
      spawnSync("mkfifo", [join(dir, "fifo.json")]);
      return join(dir, "fifo.json");
    }],
    ["over the cap", () => {
      writeFileSync(join(dir, "big.json"), "x".repeat(2048));
      return join(dir, "big.json");
    }],
    ["not UTF-8", () => {
      writeFileSync(join(dir, "bin.json"), Buffer.from([0xff, 0xfe]));
      return join(dir, "bin.json");
    }],
  ])("frames %s as invalid, never its content", (_, make) => {
    const r = read(make());
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(`${NONE}relevo-report:invalid\n`);
  });

  it("answers with no frame when it cannot tell, so the runner is blamed", () => {
    const r = read(join(dir, "ok.json", "x"));
    expect(r.status).not.toBe(0);
    expect(r.stdout).not.toMatch(/relevo-(report|started):/);
  });

  it("names every runner limit the run hit: a kill by the memory limit, a refused fork", () => {
    events("max 9\noom 1\noom_kill 1\n", "max 4\n");
    const r = read(join(dir, "none.json"));
    events("low 0\nhigh 0\nmax 3\noom 0\noom_kill 0\n", "max 0\n");
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("relevo-started:none\nrelevo-limits:memory,pids\nrelevo-report:missing\n");
  });

  it("reads the cgroup v1 layout too: memory.oom_control and pids/pids.events", () => {
    const v1 = join(dir, "cgroup-v1");
    mkdirSync(join(v1, "memory"), { recursive: true });
    mkdirSync(join(v1, "pids"));
    writeFileSync(join(v1, "memory", "memory.oom_control"), "oom_kill_disable 0\nunder_oom 0\noom_kill 2\n");
    writeFileSync(join(v1, "pids", "pids.events"), "max 0\n");
    const r = spawnSync(process.execPath, ["-e", REPORT_READER, join(dir, "none.json"), "9", marker, v1, dir], {
      encoding: "utf8",
    });
    expect(r.stdout).toBe("relevo-started:none\nrelevo-limits:memory\nrelevo-report:missing\n");
  });

  it.each([
    ["no cgroup counter file", () => rmSync(join(cgroup, "pids.events"))],
    ["a counter file without its counter", () => writeFileSync(join(cgroup, "memory.events"), "oom 0\n")],
  ])("answers with no frame on %s: a limit it cannot read is never 'none'", (_, spoil) => {
    spoil();
    const r = read(join(dir, "ok.json"));
    events("low 0\nhigh 0\nmax 3\noom 0\noom_kill 0\n", "max 0\n");
    expect(r.status).not.toBe(0);
    expect(r.stdout).not.toMatch(/relevo-/);
  });

  it("answers with no frame when a tmpfs it checks is not there", () => {
    const r = read(join(dir, "ok.json"), 1024, [join(dir, "nowhere")]);
    expect(r.status).not.toBe(0);
    expect(r.stdout).not.toMatch(/relevo-/);
  });
});

describe("depsArgs", () => {
  it("starts a container with network, the install dir a bounded tmpfs, under the same limits", () => {
    const args = depsArgs(config, "relevo-deps-1", "/k/.tmp-1");
    expect(args).toContain("--detach");
    expect(args[args.indexOf(IMAGE) - 1]).toBe("--entrypoint=node");
    expect(valuesOf(args, "--network")).toEqual(["bridge"]);
    expect(valuesOf(args, "--cap-drop")).toEqual(["ALL"]);
    expect(valuesOf(args, "--user")).toEqual(["1000:1001"]);
    expect(valuesOf(args, "--tmpfs")).toEqual([
      "/tmp:rw,size=64m",
      "/deps:rw,size=2g,nr_inodes=200000,mode=1777",
    ]);
    // tmpfs is memory: the container gets its memory plus the install's tmpfs.
    expect(valuesOf(args, "--memory")).toEqual([`${(512 + 2048) * 1024 * 1024}b`]);
    expect(valuesOf(args, "--mount")).toEqual(["type=bind,src=/k/.tmp-1,dst=/out"]);
    expect(args.join(" ")).not.toContain("NODE_EXTRA_CA_CERTS");
  });

  it("installs as nobody in the tmpfs, and only cp writes the host dir, never following a link", () => {
    expect(depsSteps("relevo-deps-1")).toEqual([
      ["exec", "relevo-deps-1", "cp", "--", "/out/package.json", "/out/package-lock.json", "/deps"],
      ["exec", "--user", "65534:65534", "relevo-deps-1", "npm", "ci", "--ignore-scripts", "--no-audit", "--no-fund"],
      ["exec", "relevo-deps-1", "node", "-e", FULL_CHECK, "/deps"],
      ["exec", "relevo-deps-1", "cp", "-R", "-P", "--preserve=links", "--", "/deps/node_modules", "/out/node_modules"],
    ]);
  });

  it("mounts the configured CA read-only and points node at it", () => {
    const withCa = RunnerConfigSchema.parse({ ...config, depsCaFile: "/etc/ca.pem" });
    const args = depsArgs(withCa, "relevo-deps-1", "/k/.tmp-1");
    expect(valuesOf(args, "--mount")).toContain(
      "type=bind,src=/etc/ca.pem,dst=/relevo-ca.pem,readonly",
    );
    expect(valuesOf(args, "--env")).toContain("NODE_EXTRA_CA_CERTS=/relevo-ca.pem");
  });
});
