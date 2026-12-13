/**
 * Stops a container by the name the runner gave it and removes it; one
 * docker no longer has is removed. A removal that fails is tried once more,
 * then returned: the caller reports it.
 */

import type { ExecPort, ExecResult } from "./exec.js";

const KILL_TIMEOUT_MS = 30_000;
const GONE = /No such container/;

/** null when the container is gone, else why docker could not remove it. */
export async function killContainer(
  exec: ExecPort,
  env: Record<string, string>,
  name: string,
): Promise<string | null> {
  const options = { env, timeoutMs: KILL_TIMEOUT_MS, maxOutputBytes: 4096 };
  await exec.exec("docker", ["kill", name], options);
  // No `--rm`: removed here, with its tmpfs, whether it ran or not.
  const remove = () => exec.exec("docker", ["rm", "--force", name], options);
  const first = removalFault(await remove());
  if (first === null) return null;
  return removalFault(await remove());
}

function removalFault(r: ExecResult): string | null {
  if (r.exitCode === 0 && !r.timedOut) return null;
  if (!r.timedOut && GONE.test(r.output)) return null;
  if (r.timedOut) return `docker rm timed out after ${KILL_TIMEOUT_MS} ms`;
  const error = r.error === null ? "" : `: ${r.error}`;
  return `docker rm exited ${String(r.exitCode)}${error}: ${r.output.trim()}`;
}
