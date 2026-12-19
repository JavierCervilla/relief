/**
 * What travels between the desk's `HttpRunner` and the `relevo-runner`
 * service (RELE-57): a `RunRequest` without its signal, and the `RunResult`.
 * Both sides validate with these schemas, strict, and cap the bytes: the
 * request under MAX_RUN_BODY_BYTES, the answer under MAX_RESULT_BYTES.
 */

import { z } from "zod";

import { MAX_OVERLAY_PATHS, type RunResult } from "../ports.js";
import {
  MAX_TEMPLATE_ARG, MAX_TEMPLATE_ARGS, PATH_PLACEHOLDER, TEST_ID_PLACEHOLDER,
} from "../config.js";
import {
  CommandIdSchema, KIB, MAX_REPO_PATH, RepoPathSchema, RepoSchema, Sha1Hex,
} from "../primitives.js";
import { MAX_TEST_ID } from "../unit.js";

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

/**
 * The longest entry one placeholder can make of a template entry: the entry
 * all copies of it, each filled with the longest value, plus the leftover
 * characters.
 */
function filled(placeholder: string, value: number): number {
  const copies = Math.floor(MAX_TEMPLATE_ARG / placeholder.length);
  return copies * value + (MAX_TEMPLATE_ARG % placeholder.length);
}

/**
 * The longest argv entry `resolveCommand` can produce from a valid desk
 * config: `<test_id>` receives the id anchored (`^…$`) with every character
 * possibly regex-escaped. Mixing both placeholders in one entry yields less
 * than the worse of the two alone.
 */
export const MAX_WIRE_ARG = Math.max(
  filled(PATH_PLACEHOLDER, MAX_REPO_PATH),
  filled(TEST_ID_PLACEHOLDER, 2 * MAX_TEST_ID + 2),
);

/** An overlay at its longest on the wire: every path at its longest, escaped. */
const MAX_OVERLAY_BYTES = MAX_OVERLAY_PATHS * (MAX_REPO_PATH * 6 + 3) + KIB;

/**
 * The runner service's body cap: every entry at its longest, each UTF-16
 * unit as a six-byte JSON escape at worst, the overlay at its longest, plus
 * the other fields.
 */
export const MAX_RUN_BODY_BYTES =
  MAX_TEMPLATE_ARGS * MAX_WIRE_ARG * 6 + MAX_OVERLAY_BYTES + 4 * KIB;

/** RunRequest.overlay (RELE-53): the files J6 copies onto the base. */
export const RunOverlaySchema = z
  .object({
    commit: Sha1Hex,
    paths: z.array(RepoPathSchema).min(1).max(MAX_OVERLAY_PATHS),
  })
  .strict();

export const RunRequestWireSchema = z
  .object({
    repo: RepoSchema,
    commit: Sha1Hex,
    command: CommandIdSchema,
    argv: z.array(z.string().max(MAX_WIRE_ARG)).min(1).max(MAX_TEMPLATE_ARGS),
    overlay: RunOverlaySchema.optional(),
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
