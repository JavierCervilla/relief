/**
 * `required_checks` names check runs exactly, and intake compares them by string
 * (`baseChecksProblem`) on a commit of `main`. A CI job renamed, a matrix shard added or dropped,
 * or a job that does not run on `main` would leave a name no check run there ever has, and every
 * proposal would come back `base_checks_red`: units silently unpublishable. This pins every entry
 * to a check one workflow of `.github/workflows/` produces on a push to `main` (see `ci-jobs.ts`).
 * A check run is named after its job whatever the file (RELE-78: the English gate and the living
 * canvas keep the workflows their installers own), and a name two workflows produce would leave
 * intake reading whichever ran last, so each required name comes from exactly one job.
 */

import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../src/desk/config.js";
import { parse } from "yaml";

import { ciChecks } from "./ci-jobs.js";

const BATTERY = "Gate · mutation battery (all shards)";
const SHARD_PREFIX = "Gate · la batería sabe ponerse roja (";
type Job = Record<string, unknown>;
const workflow = parse(readFileSync(".github/workflows/ci.yml", "utf8")) as { jobs: Record<string, Job> };
const jobNamed = (name: string): Job => Object.values(workflow.jobs).find((job) => job["name"] === name) ?? {};
const needsOf = (job: Job): unknown[] => [job["needs"] ?? []].flat();
const stepsOf = (job: Job): Job[] => (Array.isArray(job["steps"]) ? (job["steps"] as Job[]) : []);

const WORKFLOWS = ".github/workflows";
const workflowFiles = readdirSync(WORKFLOWS).filter((file) => /\.ya?ml$/.test(file));
const FRAMEWORK_GATES = [
  "Guardián · English gate",
  "Living canvas · the canvas matches the UI",
  "Guardián · config del agente (Unicode + scanner)",
];

describe("desk.config.json required_checks", () => {
  const checks = workflowFiles.flatMap((file) => ciChecks(readFileSync(`${WORKFLOWS}/${file}`, "utf8")));

  it.each(loadDeskConfig("desk.config.json").required_checks)("«%s» is a check a workflow produces on main", (name) => {
    const named = checks.filter((c) => c.name === name);
    expect(named.length, `jobs named «${name}» across ${WORKFLOWS}`).toBe(1);
    expect(named[0]?.refused ?? null, `«${name}» cannot be required`).toBeNull();
  });

  // J5 reads the unit's checks, frozen from this list. The battery is one check that needs the whole
  // shard matrix and the gate (RELE-61): a red or cancelled shard leaves it skipped, which J5 reads
  // as red, and adding or dropping a shard changes no name here or in a frozen unit.
  it("requires the battery's aggregate, which needs the gate and the whole shard matrix", () => {
    const required = loadDeskConfig("desk.config.json").required_checks;
    const battery = jobNamed(BATTERY);
    expect(required).toContain(BATTERY);
    expect(needsOf(battery)).toEqual(expect.arrayContaining(["gate", "mutations"]));
    expect(required.filter((name) => name.startsWith(SHARD_PREFIX))).toEqual([]);
  });

  // Each shard ran the suite unmutated before its mutants: 60 runs a PR, any of them able to flake the
  // verdict (RELE-23 H1). The shards skip it only because the aggregate needs the gate, whose
  // `npm test` runs every test the battery runs: a red suite still turns the battery red, once.
  it("the shards skip their baseline only behind a gate that runs the whole suite", () => {
    const shards = jobNamed(`${SHARD_PREFIX}${"${{ matrix.shard }}"}/15)`);
    const runs = stepsOf(shards).map((step) => step["run"]).filter((run) => typeof run === "string");
    expect(runs.filter((run) => run.includes("--shard="))).toEqual([expect.stringContaining("--no-baseline")]);
    expect(stepsOf(jobNamed("Gate · typecheck + lint + tests")).map((step) => step["run"])).toContain("npm test");
    expect(needsOf(jobNamed(BATTERY))).toContain("gate");
  });

  // Design §4/§7: the security ladder (secrets, SAST, dependency CVEs) is part of every unit's
  // acceptance. Without it J5 would accept a submission that leaks a secret while CI is red.
  it("requires the security ladder", () => {
    expect(loadDeskConfig("desk.config.json").required_checks).toContain(
      "Guardián · escalera de seguridad (secretos + SAST + deps)",
    );
  });

  // RELE-78 (migration epic RELE-51, stage 2a): the framework's deterministic gates are part of
  // every unit's acceptance, so the desk's judge asks for what cierre-guardian asked for. gate-lint
  // stays out: it only warns since T-591.
  it.each(FRAMEWORK_GATES)("requires the framework gate «%s»", (name) => {
    expect(loadDeskConfig("desk.config.json").required_checks).toContain(name);
  });
});
