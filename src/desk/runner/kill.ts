/** Stops a container by the name the runner gave it; one gone is fine. */

import type { ExecPort } from "./exec.js";

const KILL_TIMEOUT_MS = 30_000;

export async function killContainer(
  exec: ExecPort,
  env: Record<string, string>,
  name: string,
): Promise<void> {
  const options = { env, timeoutMs: KILL_TIMEOUT_MS, maxOutputBytes: 4096 };
  await exec.exec("docker", ["kill", name], options);
  // A container killed before it started is not removed by `--rm`.
  await exec.exec("docker", ["rm", "--force", name], options);
}
