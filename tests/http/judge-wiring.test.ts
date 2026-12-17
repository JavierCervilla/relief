/**
 * RELE-57: `relevo-desk` builds the judge and proposal intake with both
 * `RELEVO_GITHUB_TOKEN` and `RELEVO_RUNNER_URL`, starts as before with
 * neither, and does not start with one alone. No error repeats a secret.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { GithubChecks } from "../../src/desk/github/checks.js";
import { GithubForge } from "../../src/desk/github/forge.js";
import { ExecGitPort } from "../../src/desk/git-port.js";
import { HttpRunner } from "../../src/desk/runner/http-runner.js";
import { buildJudge, judgePorts, resolveJudgeWiring } from "../../src/http/judge-wiring.js";
import { SECRET } from "../runner-service/fixtures.js";

const TOKEN = "github_pat_0123456789abcdefghij_ABCDEFGHIJ";
const GITHUB = { token: TOKEN };
const DESK_CONFIG = resolve("desk.config.json");

let dir = "";
let env: Record<string, string>;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "desk-wiring-"));
  env = {
    RELEVO_RUNNER_URL: "http://relevo-runner:8788",
    RELEVO_RUNNER_SECRET: SECRET,
    RELEVO_CLONE_DIR: dir,
    RELEVO_DESK_CONFIG: DESK_CONFIG,
  };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function refusal(e: Record<string, string | undefined>, github: { token: string } | null = GITHUB): string {
  const resolved = resolveJudgeWiring(e, github);
  if (resolved.ok) throw new Error("expected a refusal");
  expect(resolved.error).not.toContain(SECRET);
  expect(resolved.error).not.toContain(TOKEN);
  return resolved.error;
}

describe("the three combinations", () => {
  it("neither variable: no judge and no intake, as today", () => {
    expect(resolveJudgeWiring({ RELEVO_CLONE_DIR: dir }, null)).toEqual({ ok: true, value: null });
    expect(judgePorts({ RELEVO_RUNNER_URL: "  " }, null)).toEqual({ ok: true, value: null });
  });

  it("the GitHub token alone does not start", () => {
    expect(refusal({ ...env, RELEVO_RUNNER_URL: undefined })).toMatch(/RELEVO_GITHUB_TOKEN and RELEVO_RUNNER_URL go together/);
  });

  it("the runner URL alone does not start", () => {
    expect(refusal(env, null)).toMatch(/go together/);
  });

  it("both: the GitHub adapters, the desk's clone, its config and the HTTP runner", () => {
    const ports = judgePorts(env, GITHUB);
    if (!ports.ok || ports.value === null) throw new Error("expected the ports");
    const { judge, intake } = ports.value;
    expect(judge.forge).toBeInstanceOf(GithubForge);
    // RELE-63: the same adapter merges; the tick uses it only with config.auto_merge on.
    expect(judge.merger).toBe(judge.forge);
    expect(judge.checks).toBeInstanceOf(GithubChecks);
    expect(judge.git).toBeInstanceOf(ExecGitPort);
    expect(intake.runner).toBeInstanceOf(HttpRunner);
    expect(intake.checks).toBe(judge.checks);
    expect(intake.git).toBe(judge.git);
    expect(judge.config.repo).toBe("javiercervilla/relief");
    expect(intake.config).toBe(judge.config);
  });
});

describe("with both, every other variable must hold", () => {
  it.each([
    ["no scheme", "relevo-runner:8788"],
    ["ftp", "ftp://relevo-runner"],
    ["credentials", "http://u:p@relevo-runner:8788"],
    ["a path", "http://relevo-runner:8788/api"],
    ["a query", "http://relevo-runner:8788/?x=1"],
    ["an empty query", "http://relevo-runner:8788?"],
    ["a fragment", "http://relevo-runner:8788#x"],
    ["http to a dotted name", "http://runner.internal:8788"],
    ["http to a public name", "http://runner.example.com"],
    ["http to an IP address", "http://10.0.1.5:8788"],
    ["http to an IPv6 address", "http://[fd00::5]:8788"],
    ["http to a dotted name with an underscore", "http://relief_runner.internal:8788"],
    ["http to a name that starts with an underscore", "http://_runner:8788"],
    ["http to a name that ends with an underscore", "http://runner_:8788"],
    ["http to a number that is an IP address", "http://2130706434:8788"],
  ])("a runner URL with %s does not start", (_what, url) => {
    expect(refusal({ ...env, RELEVO_RUNNER_URL: url })).toMatch(/^RELEVO_RUNNER_URL must be/);
  });

  it.each([
    "http://relevo-runner:8788", "http://localhost:8788", "http://127.0.0.1:8788", "http://[::1]:8788",
    // A Compose or Swarm service name with `_` (RELE-58): one label, kept as is by the URL parser.
    "http://relevo_runner:8788", "http://relief_relevo-runner:8788",
  ])(
    "plain http to %s, a host no public route reaches, starts", (url) => {
      const resolved = resolveJudgeWiring({ ...env, RELEVO_RUNNER_URL: url }, GITHUB);
      expect(resolved.ok && resolved.value?.runner.url).toBe(url);
    });

  it("an https URL with a trailing slash is its origin", () => {
    const resolved = resolveJudgeWiring({ ...env, RELEVO_RUNNER_URL: "https://runner.internal/" }, GITHUB);
    expect(resolved.ok && resolved.value?.runner.url).toBe("https://runner.internal");
  });

  it.each([["missing", undefined], ["short", "x".repeat(31)], ["with a space", `${SECRET} `]])(
    "a runner secret %s does not start", (_what, secret) => {
      expect(refusal({ ...env, RELEVO_RUNNER_SECRET: secret })).toMatch(/^RELEVO_RUNNER_SECRET must be/);
    });

  it.each(["RELEVO_CLONE_DIR", "RELEVO_DESK_CONFIG"])("%s missing or relative does not start", (name) => {
    expect(refusal({ ...env, [name]: undefined })).toBe(`${name} must be an absolute path`);
    expect(refusal({ ...env, [name]: "relative/x" })).toBe(`${name} must be an absolute path`);
  });

  it("a clone dir that is not a directory, or a config that does not parse, does not build", () => {
    const wiring = resolveJudgeWiring(env, GITHUB);
    if (!wiring.ok || wiring.value === null) throw new Error("expected wiring");
    const bad = join(dir, "desk.config.json");
    writeFileSync(bad, JSON.stringify({ repo: "a/b" }));
    expect(buildJudge({ ...wiring.value, cloneDir: join(dir, "nope") })).toEqual({
      ok: false, error: "RELEVO_CLONE_DIR must name the desk's clone of the repo",
    });
    expect(buildJudge({ ...wiring.value, deskConfigPath: bad })).toEqual({
      ok: false, error: "RELEVO_DESK_CONFIG must name a valid desk.config.json",
    });
    expect(buildJudge({ ...wiring.value, deskConfigPath: join(dir, "missing.json") }).ok).toBe(false);
  });
});

describe("relevo-desk refuses to start with one of the two", () => {
  const main = (extra: Record<string, string>) =>
    spawnSync(process.execPath, ["--import", "tsx", "src/http/main.ts"], {
      env: { PATH: process.env.PATH ?? "", RELEVO_DB: join(dir, "d.db"), RELEVO_PORT: "0", ...extra },
      encoding: "utf8",
      timeout: 20_000,
    });

  it.each([
    ["the GitHub token alone", { RELEVO_GITHUB_TOKEN: TOKEN }],
    ["the runner URL alone", { RELEVO_RUNNER_URL: "http://relevo-runner:8788", RELEVO_RUNNER_SECRET: SECRET }],
  ])("%s: exit 1 with the reason, and no secret in it", (_what, extra) => {
    const run = main(extra);
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/^relevo-desk: RELEVO_GITHUB_TOKEN and RELEVO_RUNNER_URL go together/m);
    expect(run.stderr).not.toContain(TOKEN);
    expect(run.stderr).not.toContain(SECRET);
  });
});
