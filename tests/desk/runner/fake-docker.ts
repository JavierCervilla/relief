/**
 * An ExecPort for the runner's unit tests: `git` runs for real, `docker` is scripted. A deps run
 * leaves a `node_modules` in its mounted dir; a test run calls `onRun` with its report dir.
 */

import { mkdirSync } from "node:fs";
import { join } from "node:path";

import {
  SpawnExecPort,
  type ExecOptions,
  type ExecPort,
  type ExecResult,
} from "../../../src/desk/runner/exec.js";

export const OK: ExecResult = {
  exitCode: 0,
  output: "",
  truncated: false,
  timedOut: false,
  error: null,
};

export interface Call {
  file: string;
  args: string[];
}

/** The host side of the bind mount whose target is `dst`. */
export function mountSource(args: readonly string[], dst: string): string | null {
  const spec = args.find((a) => a.startsWith("type=bind,") && a.includes(`,dst=${dst}`));
  return spec?.match(/src=([^,]+)/)?.[1] ?? null;
}

export class FakeDocker implements ExecPort {
  readonly calls: Call[] = [];
  readonly #real = new SpawnExecPort();
  onRun: (reportDir: string, args: string[]) => Promise<ExecResult> | ExecResult = () => OK;
  onDeps: (dir: string) => ExecResult = (dir) => {
    mkdirSync(join(dir, "node_modules", "vitest"), { recursive: true });
    return OK;
  };

  async exec(file: string, args: readonly string[], options: ExecOptions): Promise<ExecResult> {
    this.calls.push({ file, args: [...args] });
    if (file === "git") return this.#real.exec(file, args, options);
    if (args[0] !== "run") return OK;
    if (args.includes("--entrypoint=npm")) return this.onDeps(mountSource(args, "/deps") ?? "");
    return this.onRun(mountSource(args, "/report") ?? "", [...args]);
  }

  docker(kind: "deps" | "run" | "other"): Call[] {
    return this.calls.filter((c) => {
      if (c.file !== "docker") return false;
      if (c.args[0] !== "run") return kind === "other";
      return c.args.includes("--entrypoint=npm") ? kind === "deps" : kind === "run";
    });
  }
}
