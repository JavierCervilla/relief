/**
 * The judge and the proposal intake of `relevo-desk` (RELE-57), from the
 * environment. They go together or not at all: `RELEVO_GITHUB_TOKEN` and
 * `RELEVO_RUNNER_URL` both set build them, neither leaves the desk as it
 * was (submit and propose answer 503), and one without the other does not
 * start. With both, the desk also needs `RELEVO_RUNNER_SECRET`,
 * `RELEVO_CLONE_DIR` (its own clone of the repo, what git reads) and
 * `RELEVO_DESK_CONFIG` (that repo's `desk.config.json`). No error repeats a
 * secret.
 */

import { statSync } from "node:fs";
import { isAbsolute } from "node:path";

import { loadDeskConfig, type DeskConfig } from "../desk/config.js";
import { ExecGitPort } from "../desk/git-port.js";
import { GithubApi } from "../desk/github/api.js";
import { GithubChecks } from "../desk/github/checks.js";
import { GithubForge } from "../desk/github/forge.js";
import type { IntakePorts } from "../desk/intake.js";
import type { JudgeDeps } from "../desk/judge/judge.js";
import { RunnerJudgeRuns, type KeptRuns } from "../desk/judge/runs.js";
import { IntakeRunner } from "../desk/runner/intake-runner.js";
import { RUNNER_SECRET, SECRET_ERROR } from "../desk/runner/wire.js";
import { setting } from "./config.js";

export interface JudgeWiring {
  github: { token: string };
  runner: { url: string; secret: string };
  cloneDir: string;
  deskConfigPath: string;
}

type Env = Record<string, string | undefined>;
type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const fail = (error: string): { ok: false; error: string } =>
  ({ ok: false, error });

const TOGETHER =
  "RELEVO_GITHUB_TOKEN and RELEVO_RUNNER_URL go together: set both to " +
  "build the judge and intake, or neither";
const URL_ERROR =
  "RELEVO_RUNNER_URL must be an https base URL, or http to a loopback or " +
  "single-label internal host, with no credentials, path, query or fragment";

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * Plain http carries the runner secret in clear, so it goes only where no
 * public route reaches: loopback, or a single-label name (`relevo-runner`)
 * that only the internal network's DNS resolves. A dotted name or an IP
 * literal needs https. The URL parser keeps `_` in a name and Docker
 * resolves it: a Swarm service is `<stack>_<service>` (RELE-58).
 */
function cleartextAllowed(hostname: string): boolean {
  return LOOPBACK.has(hostname) || /^[a-z0-9](?:[a-z0-9_-]*[a-z0-9])?$/.test(hostname);
}

/** The service's base URL: nothing in it but scheme, host and port. */
function runnerUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const plain = url.username === "" && url.password === "" &&
    url.pathname === "/" && url.search === "" && url.hash === "" &&
    !raw.includes("?") && !raw.includes("#");
  const secure = url.protocol === "https:" ||
    (url.protocol === "http:" && cleartextAllowed(url.hostname));
  return plain && secure ? url.origin : null;
}

function absolute(env: Env, name: string): Result<string> {
  const value = setting(env[name]);
  if (value === undefined || !isAbsolute(value)) {
    return fail(`${name} must be an absolute path`);
  }
  return { ok: true, value };
}

/**
 * The wiring the environment asks for: null with neither variable, an
 * error with one of them or a value that does not hold. `github` is the
 * token `resolveConfig` already validated.
 */
export function resolveJudgeWiring(
  env: Env,
  github: { token: string } | null,
): Result<JudgeWiring | null> {
  const raw = setting(env.RELEVO_RUNNER_URL);
  if (github === null && raw === undefined) return { ok: true, value: null };
  if (github === null || raw === undefined) return fail(TOGETHER);
  const url = runnerUrl(raw);
  if (url === null) return fail(URL_ERROR);
  const secret = setting(env.RELEVO_RUNNER_SECRET);
  if (secret === undefined || !RUNNER_SECRET.test(secret)) {
    return fail(SECRET_ERROR);
  }
  const cloneDir = absolute(env, "RELEVO_CLONE_DIR");
  if (!cloneDir.ok) return cloneDir;
  const deskConfigPath = absolute(env, "RELEVO_DESK_CONFIG");
  if (!deskConfigPath.ok) return deskConfigPath;
  return {
    ok: true,
    value: {
      github, runner: { url, secret },
      cloneDir: cloneDir.value, deskConfigPath: deskConfigPath.value,
    },
  };
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function deskConfig(path: string): DeskConfig | null {
  try {
    return loadDeskConfig(path);
  } catch {
    return null;
  }
}

/** The ports of both, or why they cannot be built (read at boot). */
export function buildJudge(
  wiring: JudgeWiring,
  fetchImpl: typeof fetch = fetch,
  kept?: KeptRuns,
): Result<{ judge: JudgeDeps; intake: IntakePorts }> {
  if (!isDirectory(wiring.cloneDir)) {
    return fail("RELEVO_CLONE_DIR must name the desk's clone of the repo");
  }
  const config = deskConfig(wiring.deskConfigPath);
  if (config === null) {
    return fail("RELEVO_DESK_CONFIG must name a valid desk.config.json");
  }
  const api = new GithubApi({ token: wiring.github.token, fetch: fetchImpl });
  const checks = new GithubChecks(api);
  const git = new ExecGitPort(wiring.cloneDir);
  // Intake's runs go first: it has 25 s, and the judge minutes.
  const runner = new IntakeRunner({ ...wiring.runner, fetch: fetchImpl });
  // One adapter for both: it reads pull requests, and merges them only when config.auto_merge is on.
  const forge = new GithubForge(api);
  return {
    ok: true,
    value: {
      judge: {
        config, git, forge, checks, merger: forge, mergeWatch: forge,
        runs: new RunnerJudgeRuns(runner.judge, config, kept),
      },
      intake: { config, git, runner, checks },
    },
  };
}

/** What `relevo-desk` adds to its server: both ports, none, or an error. */
export function judgePorts(
  env: Env,
  github: { token: string } | null,
  kept?: KeptRuns,
): Result<{ judge: JudgeDeps; intake: IntakePorts } | null> {
  const wiring = resolveJudgeWiring(env, github);
  if (!wiring.ok || wiring.value === null) return wiring as Result<null>;
  return buildJudge(wiring.value, fetch, kept);
}
