/**
 * One container per phase, always removed: started detached, used through
 * `docker exec`, then killed and removed whatever happened (a timeout, a
 * fault, a throw), so its tmpfs goes with it. A container docker would not
 * remove is told in `retained`, never in the phase's result: it is the
 * runner's to report, not part of anyone's verdict.
 */

import type { ExecPort } from "./exec.js";
import { killContainer } from "./kill.js";

export interface DockerContext {
  exec: ExecPort;
  dockerEnv: Record<string, string>;
  /** The containers of this run docker did not remove, and why. */
  retained: string[];
}

export interface ContainerSpec<T> {
  name: string;
  /** The `docker run --detach` argv; it names the container `name`. */
  args: string[];
  timeoutMs: number;
  use: () => Promise<T>;
  /** What the phase returns when the container did not start. */
  fault: (why: string) => T;
}

const START_OUTPUT_BYTES = 64 * 1024;

export async function inContainer<T>(
  ctx: DockerContext,
  spec: ContainerSpec<T>,
): Promise<T> {
  try {
    const r = await ctx.exec.exec("docker", spec.args, {
      env: ctx.dockerEnv,
      timeoutMs: spec.timeoutMs,
      maxOutputBytes: START_OUTPUT_BYTES,
    });
    if (r.exitCode !== 0 || r.timedOut) {
      const why = r.timedOut ? "timed out" : `exit ${String(r.exitCode)}`;
      const error = r.error === null ? "" : `: ${r.error}`;
      return spec.fault(`docker could not start it (${why})${error}\n` +
        r.output);
    }
    return await spec.use();
  } finally {
    const why = await killContainer(ctx.exec, ctx.dockerEnv, spec.name)
      .catch((error: unknown) => String(error));
    if (why !== null) {
      ctx.retained.push(`container ${spec.name} was not removed: ${why}`);
    }
  }
}
