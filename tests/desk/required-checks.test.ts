/**
 * `required_checks` names check runs exactly, and intake compares them by string
 * (`baseChecksProblem`). A CI job renamed, or a matrix shard added or dropped, would leave a name
 * no check run ever has, and every proposal would come back `base_checks_red`: units silently
 * unpublishable. This pins every entry to a job name that `.github/workflows/ci.yml` produces.
 */

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../src/desk/config.js";

interface Job {
  name: string;
  matrix: Map<string, string[]>;
}

const JOB_KEY = /^ {2}[\w-]+:\s*$/;
const JOB_NAME = /^ {4}name:\s*(.+?)\s*$/;
const MATRIX_LIST = /^ {8}([\w-]+):\s*\[(.*)\]\s*$/;
const PLACEHOLDER = /\$\{\{\s*matrix\.([\w-]+)\s*\}\}/;

/** The jobs under `jobs:`, with their `name:` and their inline-list matrix axes. */
function readJobs(yaml: string): Job[] {
  const lines = yaml.split("\n");
  const jobs: Job[] = [];
  let current: Job | undefined;
  for (const line of lines.slice(lines.indexOf("jobs:") + 1)) {
    if (JOB_KEY.test(line)) jobs.push((current = { name: "", matrix: new Map() }));
    const name = JOB_NAME.exec(line);
    if (current && name?.[1] !== undefined) current.name = name[1].replace(/^["']|["']$/g, "");
    const axis = MATRIX_LIST.exec(line);
    if (current && axis?.[1] !== undefined && axis[2] !== undefined) {
      current.matrix.set(axis[1], axis[2].split(",").map((v) => v.trim().replace(/^["']|["']$/g, "")));
    }
  }
  return jobs;
}

/** A job's name with every `${{ matrix.X }}` expanded, one name per combination. */
function expand(name: string, matrix: Map<string, string[]>): string[] {
  const hit = PLACEHOLDER.exec(name);
  if (hit?.[1] === undefined) return [name];
  const values = matrix.get(hit[1]);
  if (values === undefined) throw new Error(`job name uses matrix.${hit[1]}, which has no inline list`);
  return values.flatMap((value) => expand(name.replace(hit[0], value), matrix));
}

describe("desk.config.json required_checks", () => {
  const ciNames = readJobs(readFileSync(".github/workflows/ci.yml", "utf8")).flatMap((job) =>
    expand(job.name, job.matrix),
  );

  it.each(loadDeskConfig("desk.config.json").required_checks)("«%s» is a job name ci.yml produces", (check) => {
    expect(ciNames).toContain(check);
  });

  // Design §4/§7: the security ladder (secrets, SAST, dependency CVEs) is part of every unit's
  // acceptance. Without it J5 would accept a submission that leaks a secret while CI is red.
  it("requires the security ladder", () => {
    expect(loadDeskConfig("desk.config.json").required_checks).toContain(
      "Guardián · escalera de seguridad (secretos + SAST + deps)",
    );
  });
});
