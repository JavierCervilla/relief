/**
 * The `relevo-judge` workflow's safety rules (RELE-28), read from the YAML: it runs the agent's code,
 * so it must not get a write token, a secret or a credential left in `.git/config`, and nothing from
 * the pull request may be spliced into a shell line.
 */

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { parse } from "yaml";

const TEXT = readFileSync(".github/workflows/relevo-judge.yml", "utf8");
/** The YAML without its comments, which may name what it forbids. */
const CODE = TEXT.split("\n").filter((line) => !line.trimStart().startsWith("#")).join("\n");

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
const workflow = parse(TEXT) as { on: Record<string, unknown>; permissions: unknown; jobs: Record<string, Job> };
const jobs = Object.values(workflow.jobs);
const steps = jobs.flatMap((job) => job.steps);

describe("the relevo-judge workflow", () => {
  it("runs on pull_request only, never pull_request_target", () => {
    expect(Object.keys(workflow.on)).toEqual(["pull_request"]);
    expect(CODE).not.toContain("pull_request_target");
  });

  it("has a read-only token, no job-level override and no secret", () => {
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(jobs.every((job) => job.permissions === undefined)).toBe(true);
    expect(CODE).not.toMatch(/\bsecrets\b/);
  });

  it("is one job named relevo-judge, the check run J4 reads, with a timeout", () => {
    expect(jobs.map((job) => job.name)).toEqual(["relevo-judge"]);
    expect(jobs[0]?.["timeout-minutes"]).toBeGreaterThan(0);
  });

  it("pins every action by full sha", () => {
    const uses = steps.flatMap((step) => (step.uses === undefined ? [] : [step.uses]));
    expect(uses.length).toBeGreaterThan(0);
    expect(uses.every((ref) => /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/.test(ref))).toBe(true);
  });

  it("checks out the PR head without leaving the token in .git/config", () => {
    const checkout = steps.find((step) => step.uses?.startsWith("actions/checkout@"));
    expect(checkout?.with).toMatchObject({ "persist-credentials": false, "fetch-depth": 0 });
    expect(checkout?.with?.ref).toBe("${{ github.event.pull_request.head.sha }}");
  });

  it("puts no expression inside a run line; the PR shas reach the script by env", () => {
    expect(steps.every((step) => !(step.run ?? "").includes("${{"))).toBe(true);
    expect(steps.some((step) => step.run === "node .github/relevo/judge-run.mjs")).toBe(true);
  });

  it("uploads the report file as the relevo-judge-report artifact after the script, even when it failed", () => {
    const script = steps.findIndex((step) => step.run === "node .github/relevo/judge-run.mjs");
    const upload = steps.findIndex((step) => step.uses?.startsWith("actions/upload-artifact@"));
    expect(upload).toBeGreaterThan(script);
    const step = steps[upload];
    expect(step?.if).toMatch(/^\$\{\{ (!cancelled\(\)|always\(\)) \}\}$/);
    expect(step?.with).toEqual({
      name: "relevo-judge-report",
      path: steps[script]?.env?.REPORT_PATH,
      "if-no-files-found": "ignore",
      "retention-days": 30,
    });
    expect(steps[script]?.env?.REPORT_PATH).toMatch(/^\$\{\{ runner\.temp \}\}\//);
  });
});
