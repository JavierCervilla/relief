/** Builders for J6 (RELE-13): `relevo.repro-report/v1` texts and submissions waiting for J6. */

import { REPRO_REPORT_SCHEMA } from "../../../src/desk/judge/repro-report.js";
import type { GitPort } from "../../../src/desk/ports.js";
import type { KeptRepro, PendingAdversarial, StoredRepro } from "../../../src/desk/store/desk-store.js";
import { unitFixture } from "../store/helpers.js";
import { PR_URL } from "./scenarios.js";

export const HEAD = "a".repeat(40);
export const REPRO_COMMIT = "d".repeat(40);
export const BASE = "e".repeat(40);
export const REPRO = "tests/desk/lease.adversarial.test.ts";
export const REPRO_ID = "a beat after max_until > revives the lease";

type Status = "passed" | "failed" | "skipped";
/** One repro in the report: its 3 head statuses and 3 base statuses; null leaves the case out of that run. */
export interface ReproRuns {
  path?: string;
  test_id?: string;
  head: Array<Status | null>;
  base: Array<Status | null>;
}

function caseOf(path: string, testId: string, status: Status) {
  const titles = testId.split(" > ");
  return { file: path, ancestorTitles: titles.slice(0, -1), title: titles.at(-1) ?? "", status };
}

/** In the runs listed in `loadError`, the first repro's file fails to load: it has no cases there. */
function runs(repros: readonly ReproRuns[], side: "head" | "base", loadError: readonly number[]) {
  return [0, 1, 2].map((i) => {
    const unloaded = loadError.includes(i) ? [repros[0]?.path ?? REPRO] : [];
    return {
      load_errors: unloaded,
      cases: repros.flatMap((r) => {
        const status = r[side][i] ?? null;
        const path = r.path ?? REPRO;
        return status === null || unloaded.includes(path) ? [] : [caseOf(path, r.test_id ?? REPRO_ID, status)];
      }),
    };
  });
}

export interface ReportOptions {
  commit?: string;
  base?: string;
  /** Indexes of the head runs where the first repro's file failed to load. */
  headLoadError?: number[];
  /** The same on the base. */
  baseLoadError?: number[];
}

export function reproReportOf(repros: readonly ReproRuns[], options: ReportOptions = {}): string {
  return JSON.stringify({
    schema: REPRO_REPORT_SCHEMA,
    repro_commit: options.commit ?? REPRO_COMMIT,
    base_sha: options.base ?? BASE,
    head_runs: runs(repros, "head", options.headLoadError ?? []),
    base_runs: runs(repros, "base", options.baseLoadError ?? []),
  });
}

export const RED3: Status[] = ["failed", "failed", "failed"];
export const GREEN3: Status[] = ["passed", "passed", "passed"];

export const stored = (n: number, extra: Partial<StoredRepro> = {}): StoredRepro => ({
  id: `R-${String(n).padStart(8, "0")}`,
  path: n === 1 ? REPRO : `tests/desk/repro-${n}.test.ts`,
  test_id: REPRO_ID,
  class: "regression",
  status: "pending",
  ...extra,
});

export const kept = (path: string, extra: Partial<KeptRepro> = {}): KeptRepro => ({
  id: "R-kept0001",
  path,
  test_id: REPRO_ID,
  blob_id: "f".repeat(40),
  submission_id: "S-older0001",
  ...extra,
});

/** A submission waiting for J6 with `repros` delivered on REPRO_COMMIT (none delivered when null). */
export function waitingFor(repros: StoredRepro[] | null, ratchet: KeptRepro[] = []): PendingAdversarial {
  const delivery = repros === null ? null : { adversary: "eve", repro_commit: REPRO_COMMIT, repros };
  return { id: "S-0123456789", handle: "alice", pr_url: PR_URL, head_sha: HEAD, unit: unitFixture(1), j6Since: 0, delivery, kept: ratchet };
}

/**
 * The history J6 asks about by default: the unit's base_sha, then BASE (main's side, where the
 * repros ran as base), then HEAD; unit_commit is not under BASE. Any pair not listed is "no".
 */
export const MAIN_SIDE: ReadonlyArray<readonly [string, string]> = [
  [unitFixture(1).base_sha, BASE],
  [BASE, HEAD],
];

/**
 * A git that knows only which commits are ancestors of which (`pairs`, ancestor first), and whose
 * merge base of anything with the default branch is `base` (BASE, main's side, by default).
 */
export function ancestryGit(pairs: ReadonlyArray<readonly [string, string]> = MAIN_SIDE, base: string | null = BASE): GitPort {
  const no = async (): Promise<never> => {
    throw new Error("J6 only asks for ancestry and the merge base");
  };
  const isAncestor = async (a: string, d: string) => pairs.some(([x, y]) => x === a && y === d);
  return { parents: no, changes: no, blobId: no, isAncestor, mergeBase: async () => base };
}
