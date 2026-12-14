/**
 * The configuration of `relevo-runner` (RELE-57), from the environment
 * only, validated once at boot. No error repeats the secret.
 * - `RELEVO_RUNNER_SECRET` (required): what the desk sends as its bearer.
 * - `RELEVO_RUNNER_HOST` (0.0.0.0) and `RELEVO_RUNNER_PORT` (8788).
 * - The Docker runner's (`desk/runner/config.ts`): `RELEVO_RUNNER_IMAGE`,
 *   `RELEVO_RUNNER_CLONE_DIR`, `RELEVO_RUNNER_CACHE_DIR`,
 *   `RELEVO_RUNNER_WORK_DIR`, `RELEVO_RUNNER_USER` (required) and
 *   `RELEVO_RUNNER_DEPS_CA_FILE`; its limits keep their defaults. The `git`
 *   and `docker` clients get `PATH`, `HOME` and `DOCKER_HOST`, when set.
 */

import { setting } from "../http/config.js";
import {
  RunnerConfigSchema, type RunnerConfigInput,
} from "../desk/runner/config.js";
import { RUNNER_SECRET, SECRET_ERROR } from "../desk/runner/wire.js";

export const DEFAULT_RUNNER_PORT = 8788;
export const DEFAULT_RUNNER_HOST = "0.0.0.0";

export interface RunnerServiceConfig {
  secret: string;
  host: string;
  port: number;
  runner: RunnerConfigInput;
}

export type RunnerServiceResult =
  | { ok: true; config: RunnerServiceConfig }
  | { ok: false; error: string };

type Env = Record<string, string | undefined>;

const RUNNER_VARS = {
  image: "RELEVO_RUNNER_IMAGE",
  cloneDir: "RELEVO_RUNNER_CLONE_DIR",
  cacheDir: "RELEVO_RUNNER_CACHE_DIR",
  workDir: "RELEVO_RUNNER_WORK_DIR",
  user: "RELEVO_RUNNER_USER",
  depsCaFile: "RELEVO_RUNNER_DEPS_CA_FILE",
} as const;

function runnerInput(env: Env): RunnerConfigInput {
  const input: Record<string, unknown> = {};
  for (const [key, name] of Object.entries(RUNNER_VARS)) {
    const value = setting(env[name]);
    if (value !== undefined) input[key] = value;
  }
  const hostEnv: Record<string, string> = {};
  for (const name of ["PATH", "HOME", "DOCKER_HOST"] as const) {
    const value = setting(env[name]);
    if (value !== undefined) hostEnv[name] = value;
  }
  return { ...input, hostEnv } as RunnerConfigInput;
}

function runnerProblem(input: RunnerConfigInput): string | null {
  const parsed = RunnerConfigSchema.safeParse(input);
  if (parsed.success) return null;
  const names: Record<string, string> = RUNNER_VARS;
  return parsed.error.issues
    .map((i) => {
      const key = String(i.path[0] ?? "");
      return `${names[key] ?? key}: ${i.message}`;
    })
    .join("; ");
}

export function resolveRunnerServiceConfig(env: Env): RunnerServiceResult {
  const secret = setting(env.RELEVO_RUNNER_SECRET);
  // The error never echoes the value: it is a secret.
  if (secret === undefined || !RUNNER_SECRET.test(secret)) {
    return { ok: false, error: SECRET_ERROR };
  }
  const port = Number(setting(env.RELEVO_RUNNER_PORT) ?? DEFAULT_RUNNER_PORT);
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    return { ok: false, error: "RELEVO_RUNNER_PORT must be a port number" };
  }
  const host = setting(env.RELEVO_RUNNER_HOST) ?? DEFAULT_RUNNER_HOST;
  const runner = runnerInput(env);
  const problem = runnerProblem(runner);
  if (problem !== null) return { ok: false, error: problem };
  return { ok: true, config: { secret, host, port, runner } };
}
