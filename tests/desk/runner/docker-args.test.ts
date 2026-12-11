import { describe, expect, it } from "vitest";

import { RunnerConfigSchema } from "../../../src/desk/runner/config.js";
import {
  depsArgs,
  REPORT_FILE,
  runArgs,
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
const mounts = { checkout: "/w/r/checkout", modules: "/k/x/node_modules", report: "/w/r/report" };
const ARGV = ["npx", "vitest", "run", "tests/a.test.ts", "-t", "^a > b$"];

/** The value that follows `flag`, for every time it appears. */
const valuesOf = (args: string[], flag: string): string[] =>
  args.flatMap((a, i) => (a === flag ? [args[i + 1] ?? ""] : []));

describe("runArgs", () => {
  const args = runArgs(config, "relevo-run-1", mounts, ARGV);

  it("is a docker run with every hardening flag", () => {
    expect(args[0]).toBe("run");
    expect(args).toContain("--rm");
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

  it("mounts the checkout and the modules read-only, the report dir rw", () => {
    expect(valuesOf(args, "--mount")).toEqual([
      "type=bind,src=/w/r/checkout,dst=/work,readonly",
      "type=bind,src=/k/x/node_modules,dst=/work/node_modules,readonly",
      "type=bind,src=/w/r/report,dst=/report",
    ]);
    expect(valuesOf(args, "--workdir")).toEqual(["/work"]);
  });

  it("runs argv[0] as the entrypoint and the rest after the pinned image", () => {
    const at = args.indexOf(IMAGE);
    expect(args[at - 1]).toBe("--entrypoint=npx");
    expect(args.slice(at + 1)).toEqual([
      ...ARGV.slice(1),
      "--reporter=tap-flat",
      "--reporter=json",
      `--outputFile.json=${REPORT_FILE}`,
    ]);
    expect(args.filter((a) => a === IMAGE)).toHaveLength(1);
  });

  it("gives vite's cache dirs a tmpfs over the read-only modules", () => {
    const tmpfs = valuesOf(args, "--tmpfs").map((t) => t.split(":")[0]);
    expect(tmpfs).toEqual([
      "/tmp",
      "/work/node_modules/.vite",
      "/work/node_modules/.vite-temp",
      "/work/node_modules/.vitest-cache",
    ]);
  });
});

describe("depsArgs", () => {
  it("runs npm ci without scripts, with network, under the same limits", () => {
    const args = depsArgs(config, "relevo-deps-1", "/k/.tmp-1");
    const at = args.indexOf(IMAGE);
    expect(args[at - 1]).toBe("--entrypoint=npm");
    expect(args.slice(at + 1)).toEqual(["ci", "--ignore-scripts", "--no-audit", "--no-fund"]);
    expect(valuesOf(args, "--network")).toEqual(["bridge"]);
    expect(valuesOf(args, "--cap-drop")).toEqual(["ALL"]);
    expect(valuesOf(args, "--user")).toEqual(["1000:1001"]);
    expect(valuesOf(args, "--mount")).toEqual(["type=bind,src=/k/.tmp-1,dst=/deps"]);
    expect(args.join(" ")).not.toContain("NODE_EXTRA_CA_CERTS");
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
