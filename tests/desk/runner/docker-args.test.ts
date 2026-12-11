import { describe, expect, it } from "vitest";

import { RunnerConfigSchema } from "../../../src/desk/runner/config.js";
import {
  depsArgs,
  depsSteps,
  FULL_CHECK,
  REPORT_FILE,
  REPORT_READER,
  reportArgs,
  runArgs,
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

  it("mounts only the checkout and the modules, both read-only: no host dir is writable", () => {
    expect(valuesOf(args, "--mount")).toEqual([
      "type=bind,src=/w/r/checkout,dst=/work,readonly",
      "type=bind,src=/k/x/node_modules,dst=/work/node_modules,readonly",
    ]);
    expect(valuesOf(args, "--workdir")).toEqual(["/work"]);
  });

  it("only idles in the pinned image: the command comes with docker exec", () => {
    const at = args.indexOf(IMAGE);
    expect(args[at - 1]).toBe("--entrypoint=node");
    expect(args.slice(at + 1)).toEqual(["-e", "setInterval(() => {}, 2 ** 30)"]);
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
  it("runs argv in the named container, then the reporters", () => {
    expect(testArgs("relevo-run-1", ARGV)).toEqual([
      "exec", "relevo-run-1", ...ARGV,
      "--reporter=tap-flat",
      "--reporter=json",
      `--outputFile.json=${REPORT_FILE}`,
    ]);
  });

  it("reads the report with the no-follow reader, capped", () => {
    expect(reportArgs("relevo-run-1", 99)).toEqual([
      "exec", "relevo-run-1", "node", "-e", REPORT_READER, REPORT_FILE, "99",
    ]);
    expect(REPORT_READER).toContain("O_NOFOLLOW");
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
