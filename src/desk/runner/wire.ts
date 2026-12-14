/**
 * What travels between the desk's `HttpRunner` and the `relevo-runner`
 * service (RELE-57): a `RunRequest` without its signal, and the `RunResult`.
 * Both sides validate with these schemas, strict, and cap the bytes: the
 * request under the desk's body cap, the answer under MAX_RESULT_BYTES.
 */

import { z } from "zod";

import type { RunResult } from "../ports.js";
import { CommandIdSchema, RepoSchema, Sha1Hex } from "../primitives.js";

export const RUN_PATH = "/run";
export const HEALTH_PATH = "/health";

/**
 * RELEVO_RUNNER_SECRET, on both sides: printable ASCII without spaces, 32
 * to 512 characters. A pasted newline fails at boot; a short one is no
 * secret.
 */
export const RUNNER_SECRET = /^[\x21-\x7e]{32,512}$/;
export const SECRET_ERROR =
  "RELEVO_RUNNER_SECRET must be 32 to 512 printable characters, no spaces";

/**
 * The most a run's answer may weigh on the wire. A run's output is capped
 * by the runner's `maxOutputBytes` (1 MiB by default); JSON escapes a
 * control byte as six, and the cases come on top.
 */
export const MAX_RESULT_BYTES = 16 * 1024 * 1024;

/** One argv entry: a template's (200) with a path and a test id filled in. */
const Arg = z.string().max(1024);

export const RunRequestWireSchema = z
  .object({
    repo: RepoSchema,
    commit: Sha1Hex,
    command: CommandIdSchema,
    argv: z.array(Arg).min(1).max(30),
  })
  .strict();

export type RunRequestWire = z.infer<typeof RunRequestWireSchema>;

const CaseSchema = z
  .object({
    file: z.string(),
    ancestorTitles: z.array(z.string()),
    title: z.string(),
    status: z.enum(["passed", "failed", "skipped"]),
  })
  .strict();

export const RunResultSchema = z
  .object({
    exitCode: z.int().nullable(),
    output: z.string(),
    root: z.string().optional(),
    loadError: z.boolean(),
    cases: z.array(CaseSchema),
    retained: z.array(z.string()).optional(),
  })
  .strict();

/** The parsed answer as a RunResult: an absent optional stays absent. */
export function toRunResult(wire: z.infer<typeof RunResultSchema>): RunResult {
  const { root, retained, ...rest } = wire;
  return {
    ...rest,
    ...(root === undefined ? {} : { root }),
    ...(retained === undefined ? {} : { retained }),
  };
}
