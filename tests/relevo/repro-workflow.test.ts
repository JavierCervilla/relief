/**
 * The `relevo-repro` workflow's safety rules (RELE-29), read from the YAML: it runs the agent's code
 * and the adversary's, so it must not get a write token, a secret or a credential left in
 * `.git/config`, and nothing pushed may be spliced into a shell line.
 */

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { DEADLINE_MS } from "../../.github/relevo/repro-run.mjs";

interface Step {
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}
interface Job {
  name: string;
  permissions?: unknown;
  "timeout-minutes": number;
  steps: Step[];
}
interface Workflow {
  on: Record<string, { branches?: string[] } | null>;
  permissions: unknown;
  jobs: Record<string, Job>;
}

const read = (name: string) => readFileSync(`.github/workflows/${name}`, "utf8");
const TEXT = read("relevo-repro.yml");
/** The YAML without its comments, which may name what it forbids. */
const CODE = TEXT.split("\n").filter((line) => !line.trimStart().startsWith("#")).join("\n");
const workflow = parse(TEXT) as Workflow;
const jobs = Object.values(workflow.jobs);
const steps = jobs.flatMap((job) => job.steps);
const usesOf = (w: Workflow) => Object.values(w.jobs).flatMap((job) => job.steps.flatMap((s) => (s.uses === undefined ? [] : [s.uses])));
const SCRIPT_RUN = "node .github/relevo/repro-run.mjs";

describe("the relevo-repro workflow", () => {
  it("runs on pushes to relevo/repros/** only", () => {
    expect(workflow.on).toEqual({ push: { branches: ["relevo/repros/**"] } });
  });

  it("ci.yml does not run on those branches: pushes to main, pull requests and a dispatch on main only", () => {
    const ci = parse(read("ci.yml")) as Workflow;
    expect(ci.on.push).toEqual({ branches: ["main"] });
    expect(Object.keys(ci.on).sort()).toEqual(["pull_request", "push", "workflow_dispatch"]);
    // The dispatch is the changelog fold's, always with `--ref main`: no push to a repro branch starts it.
    expect(read("changelog-fold.yml")).toMatch(/gh workflow run "\$workflow" --ref main/);
  });

  it("has a read-only token, no job-level override and no secret", () => {
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(jobs.every((job) => job.permissions === undefined)).toBe(true);
    expect(CODE).not.toMatch(/\bsecrets\b/);
  });

  it("is one job named as the check run J6 reads, with a timeout inside the 60 % rule", () => {
    expect(jobs.map((job) => job.name)).toEqual(["relevo-repro"]);
    // The script's deadline plus about a minute of install, at most 60 % of the job's limit.
    expect(DEADLINE_MS / 60_000 + 1).toBeLessThanOrEqual(0.6 * (jobs[0]?.["timeout-minutes"] ?? 0));
  });

  it("pins the same actions by the same full shas as relevo-judge.yml", () => {
    const uses = usesOf(workflow);
    expect(uses.every((ref) => /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/.test(ref))).toBe(true);
    expect(uses).toEqual(usesOf(parse(read("relevo-judge.yml")) as Workflow));
  });

  it("checks out the pushed commit with full history, without leaving the token in .git/config", () => {
    const checkout = steps.find((step) => step.uses?.startsWith("actions/checkout@"));
    expect(checkout?.with).toEqual({ ref: "${{ github.sha }}", "fetch-depth": 0, "persist-credentials": false });
  });

  it("puts no expression inside a run line; the commit and the base branch reach the script by env", () => {
    expect(steps.every((step) => !(step.run ?? "").includes("${{"))).toBe(true);
    const script = steps.find((step) => step.run === SCRIPT_RUN);
    // RELE-62: the repo's default branch, not a fixed `main`: a desk's repo may have neither main nor staging.
    expect(script?.env).toMatchObject({ REPRO_COMMIT: "${{ github.sha }}", MAIN_REF: "origin/${{ github.event.repository.default_branch }}" });
  });

  it("uploads the report file as the relevo-repro-report artifact after the script, even when it failed", () => {
    const script = steps.findIndex((step) => step.run === SCRIPT_RUN);
    const upload = steps.findIndex((step) => step.uses?.startsWith("actions/upload-artifact@"));
    expect(upload).toBeGreaterThan(script);
    const step = steps[upload];
    expect(step?.if).toMatch(/^\$\{\{ (!cancelled\(\)|always\(\)) \}\}$/);
    expect(step?.with).toEqual({
      name: "relevo-repro-report",
      path: steps[script]?.env?.REPORT_PATH,
      "if-no-files-found": "ignore",
      "retention-days": 30,
    });
    expect(steps[script]?.env?.REPORT_PATH).toMatch(/^\$\{\{ runner\.temp \}\}\//);
  });
});
