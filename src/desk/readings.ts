/**
 * What people read (RELE-39): the unit list, the inbox, a unit's submissions and the unit with the
 * hash a person would approve today. Readers and people only: an agent never sees a `proposed`
 * unit (I1), and none of these routes answers an agent.
 */

import { z } from "zod";

import {
  HandleSchema,
  PullRequestUrlSchema,
  RepoSchema,
  Sha256Hex,
  SubmissionIdSchema,
  Timestamp,
  UnitIdSchema,
} from "./primitives.js";
import { ReproClassSchema, ReproIdSchema, ReproSchema, SubmissionResponseSchema } from "./protocol.js";
import { KindSchema, LevelSchema, SpecSchema, UnitSchema, UnitStateSchema } from "./unit.js";

/** The most units one page of `GET /desk/v1/units` carries. */
export const MAX_UNITS_PAGE = 50;
/** How many of each inbox queue `GET /desk/v1/inbox` lists: the ones that waited longest. */
export const INBOX_OLDEST = 5;
/** The most submissions `GET /desk/v1/units/:id/submissions` lists, newest first. */
export const MAX_UNIT_SUBMISSIONS = 100;

/**
 * A unit in a list. `summary` is the spec's one line; `proposed_at` is when it entered the desk and
 * `state_since` when it reached `state` (store v7: units older than v7 carry the upgrade's instant).
 */
export const UnitSummarySchema = z
  .object({
    id: UnitIdSchema,
    summary: SpecSchema.shape.summary,
    repo: RepoSchema,
    level: LevelSchema,
    kind: KindSchema,
    state: UnitStateSchema,
    proposed_at: Timestamp,
    state_since: Timestamp,
  })
  .strict();

/** `GET /desk/v1/units`: newest `state_since` first; `next_cursor` reads the next page, null on the last. */
export const UnitPageSchema = z
  .object({
    units: z.array(UnitSummarySchema).max(MAX_UNITS_PAGE),
    next_cursor: z.string().min(1).max(200).nullable(),
  })
  .strict();

/**
 * A disputed repro, waiting for a person to sustain or dismiss it (RELE-30). `claim` is the
 * adversary's free text, untrusted: shown, never read by the desk.
 */
export const DisputeSummarySchema = z
  .object({
    repro_id: ReproIdSchema,
    unit_id: UnitIdSchema,
    submission_id: SubmissionIdSchema,
    test_id: ReproSchema.shape.test_id,
    class: ReproClassSchema,
    claim: ReproSchema.shape.claim,
    /** When J6 found it disputed; null only if the store never recorded it. */
    disputed_at: Timestamp.nullable(),
  })
  .strict();

const queue = <T extends z.ZodType>(item: T) =>
  z.object({ count: z.int().min(0), oldest: z.array(item).max(INBOX_OLDEST) }).strict();

/**
 * `GET /desk/v1/inbox`: each queue's size and its oldest entries, longest waiting first. `proposed`
 * waits for approval, `needs_review` for a person after two FAULTs, `disputes` are disputed repros,
 * and `in_progress` holds the `leased` and `submitted` units.
 */
export const InboxSchema = z
  .object({
    proposed: queue(UnitSummarySchema),
    needs_review: queue(UnitSummarySchema),
    disputes: queue(DisputeSummarySchema),
    in_progress: queue(UnitSummarySchema),
  })
  .strict();

/** One submission of a unit, as its sender reads it, plus who sent it, where and when. */
export const UnitSubmissionSchema = SubmissionResponseSchema.safeExtend({
  id: SubmissionIdSchema,
  handle: HandleSchema,
  pr_url: PullRequestUrlSchema,
  submitted_at: Timestamp,
});

/** `GET /desk/v1/units/:id/submissions`: newest first; `more` says older ones were left out. */
export const UnitSubmissionsSchema = z
  .object({
    unit_id: UnitIdSchema,
    submissions: z.array(UnitSubmissionSchema).max(MAX_UNIT_SUBMISSIONS),
    more: z.boolean(),
  })
  .strict();

/**
 * `GET /desk/v1/units/:id`. A reader or a person also gets `approval_hash`, the hash a publish would
 * have to carry today (`approval-hash.ts`): a client that sends it back learns of a change as a
 * mismatch. An agent never gets it.
 */
export const UnitViewSchema = UnitSchema.safeExtend({ approval_hash: Sha256Hex.optional() });
