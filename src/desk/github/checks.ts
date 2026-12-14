/**
 * `ChecksPort` over GitHub's REST API (RELE-22). Conclusions come from the check runs of a commit
 * (or of a branch's latest commit), the latest run of each name; a run that has not completed is
 * null. The reports come from the artifact of the latest workflow run on the commit
 * (`relevo-judge-report` of `relevo-judge`, `relevo-repro-report` of `relevo-repro`, permission
 * `actions: read`): its zip is downloaded under a cap and only its `report.json` is read, as text the
 * desk parses as untrusted. No run, no artifact, an expired or oversized one is null; any call that
 * fails throws.
 */

import { z } from "zod";

import { MAX_REPORT_CHARS } from "../judge/report.js";
import type { ChecksPort } from "../ports.js";
import { GithubError, repoPath, type GithubApi } from "./api.js";
import { readZipEntry } from "./zip.js";

/** A UTF-8 character is at most 4 bytes: no report the desk could accept is cut. */
export const MAX_REPORT_BYTES = 4 * MAX_REPORT_CHARS;
/** The zip of a report artifact: never larger than what it holds plus its headers. */
export const MAX_ARTIFACT_BYTES = MAX_REPORT_BYTES + 64 * 1024;

const REPORT_FILE = "report.json";

/** A commit SHA or a branch name without `/` (the desk asks for `main`): nothing else goes in the path. */
const REF = /^(?![-.])[A-Za-z0-9._-]{1,100}$/;

const CheckRunsSchema = z.object({
  check_runs: z.array(z.object({ id: z.number(), name: z.string(), status: z.string(), conclusion: z.string().nullable() })),
});
const RunsSchema = z.object({
  workflow_runs: z.array(z.object({ id: z.number(), name: z.string().nullable(), head_sha: z.string() })),
});
const ArtifactsSchema = z.object({
  artifacts: z.array(z.object({ id: z.number(), name: z.string(), size_in_bytes: z.number(), expired: z.boolean() })),
});

function shaped<T>(schema: z.ZodType<T>, body: unknown, what: string): T {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new GithubError(`github: ${what}: an answer of an unexpected shape`);
  return parsed.data;
}

const newest = <T extends { id: number }>(items: readonly T[]): T | undefined =>
  items.reduce<T | undefined>((a, b) => (a === undefined || b.id > a.id ? b : a), undefined);

export class GithubChecks implements ChecksPort {
  constructor(private readonly api: GithubApi) {}

  async conclusions(repo: string, sha: string, names: readonly string[]): Promise<Record<string, string | null>> {
    if (!REF.test(sha)) throw new GithubError("github: check runs: not a commit or a branch name");
    const out: Record<string, string | null> = {};
    for (const name of names) out[name] = await this.#latest(repoPath(repo), sha, name);
    return out;
  }

  async #latest(repo: string, ref: string, name: string): Promise<string | null> {
    const query = new URLSearchParams({ check_name: name, filter: "latest", per_page: "100" });
    const res = await this.api.get(`${repo}/commits/${ref}/check-runs?${query.toString()}`);
    const { check_runs } = shaped(CheckRunsSchema, await this.api.json(res, "check runs"), "check runs");
    const run = newest(check_runs.filter((r) => r.name === name));
    return run?.status === "completed" ? run.conclusion : null;
  }

  judgeReport(repo: string, sha: string): Promise<string | null> {
    return this.#report(repo, sha, "relevo-judge", "relevo-judge-report");
  }

  reproReport(repo: string, sha: string): Promise<string | null> {
    return this.#report(repo, sha, "relevo-repro", "relevo-repro-report");
  }

  async #report(repo: string, sha: string, workflow: string, artifact: string): Promise<string | null> {
    if (!REF.test(sha)) throw new GithubError("github: workflow runs: not a commit");
    const base = repoPath(repo);
    const query = new URLSearchParams({ head_sha: sha, per_page: "100" });
    const runs = await this.api.json(await this.api.get(`${base}/actions/runs?${query.toString()}`), "workflow runs");
    const run = newest(shaped(RunsSchema, runs, "workflow runs").workflow_runs.filter((r) => r.name === workflow && r.head_sha === sha));
    if (run === undefined) return null;
    const named = new URLSearchParams({ name: artifact });
    const listed = await this.api.json(await this.api.get(`${base}/actions/runs/${run.id}/artifacts?${named.toString()}`), "artifacts");
    const found = newest(shaped(ArtifactsSchema, listed, "artifacts").artifacts.filter((a) => a.name === artifact && !a.expired));
    if (found === undefined || found.size_in_bytes > MAX_ARTIFACT_BYTES) return null;
    const zip = await this.api.download(`${base}/actions/artifacts/${found.id}/zip`, MAX_ARTIFACT_BYTES, "artifact");
    return zip === null ? null : readZipEntry(zip, REPORT_FILE, MAX_REPORT_BYTES);
  }
}
