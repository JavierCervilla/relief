/**
 * Disputes (RELE-30): a repro of the adversary that J6 found red on the head but that does not
 * reject on its own waits for a person, who sustains or dismisses it. `GET /desk/v1/repros` lists
 * them with the runs J6 read, and `POST /desk/v1/repros/:id/decision` decides one. Who decides is
 * never in the body: it is the session's person. The adversary's `claim` and class are shown, never
 * read by the desk: a verdict comes from the runs and from a person, not from a model's label.
 */

import { z } from "zod";

import { KIB, RepoPathSchema, SubmissionIdSchema, Timestamp, UnitIdSchema, untrustedBlock } from "./primitives.js";
import { DecisionIdSchema, MAX_DECISION_NOTE, ReproClassSchema, ReproIdSchema, ReproSchema } from "./protocol.js";

/** The most disputes one page of `GET /desk/v1/repros` carries. */
export const MAX_DISPUTES_PAGE = 50;
/** Bytes of a run's failure excerpt the desk keeps: the head of what the run printed. */
export const MAX_RUN_FAILURE_BYTES = KIB;
/** A run's duration is kept up to an hour; a longer one is shown as an hour. */
export const MAX_RUN_DURATION_MS = 3_600_000;
/** 3 runs on the head and 3 on the base. */
export const MAX_REPRO_RUNS = 6;

/**
 * How one run read the repro: all its cases `failed` or `passed`, all `skipped`, some of each
 * (`mixed`), its cases not in the run (`not_run`), or its file did not load (`load_error`).
 */
export const ReproRunResultSchema = z.enum(["failed", "passed", "skipped", "mixed", "not_run", "load_error"]);

/**
 * One run of a disputed repro, as J6 read it from the `relevo-repro` report (store v8). The
 * duration is the sum of the repro's cases; the failure is the head of the first failed case's
 * output, untrusted text: hidden codepoints replaced, one that looks like a credential withheld.
 * Either is null when the report did not carry it.
 */
export const ReproRunRecordSchema = z
  .object({
    side: z.enum(["head", "base"]),
    result: ReproRunResultSchema,
    duration_ms: z.int().min(0).max(MAX_RUN_DURATION_MS).nullable(),
    failure: untrustedBlock(MAX_RUN_FAILURE_BYTES).nullable(),
  })
  .strict();

/**
 * A disputed repro. `claim` is the adversary's free text, untrusted; `runs` the head runs then the
 * base runs (empty for a dispute recorded before store v8); `disputed_at` when J6 found it disputed.
 */
export const DisputeSchema = z
  .object({
    repro_id: ReproIdSchema,
    unit_id: UnitIdSchema,
    submission_id: SubmissionIdSchema,
    path: RepoPathSchema,
    test_id: ReproSchema.shape.test_id,
    class: ReproClassSchema,
    claim: ReproSchema.shape.claim,
    runs: z.array(ReproRunRecordSchema).max(MAX_REPRO_RUNS),
    disputed_at: Timestamp.nullable(),
  })
  .strict();

/** `GET /desk/v1/repros?status=disputed`: oldest first; `next_cursor` reads the next page, null on the last. */
export const DisputePageSchema = z
  .object({
    disputes: z.array(DisputeSchema).max(MAX_DISPUTES_PAGE),
    next_cursor: z.string().min(1).max(200).nullable(),
  })
  .strict();

/** What a person decides on a dispute: `sustain` keeps the repro, `dismiss` takes it out. */
export const ReproVerdictSchema = z.enum(["sustain", "dismiss"]);

/** `POST /desk/v1/repros/:id/decision`. */
export const ReproDecisionRequestSchema = z
  .object({ decision: ReproVerdictSchema, note: untrustedBlock(MAX_DECISION_NOTE).optional() })
  .strict();

/** A dispute decided: the repro's new status and the `D-` of the decision. */
export const ReproDecidedResponseSchema = z
  .object({ repro_id: ReproIdSchema, status: z.enum(["kept", "dismissed"]), decision_id: DecisionIdSchema })
  .strict();
