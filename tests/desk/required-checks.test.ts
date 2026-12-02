/**
 * `required_checks` names check runs exactly, and intake compares them by string
 * (`baseChecksProblem`) on a commit of `main`. A CI job renamed, a matrix shard added or dropped,
 * or a job that does not run on `main` would leave a name no check run there ever has, and every
 * proposal would come back `base_checks_red`: units silently unpublishable. This pins every entry
 * to a check `.github/workflows/ci.yml` produces on a push to `main` (see `ci-jobs.ts`).
 */

import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { loadDeskConfig } from "../../src/desk/config.js";
import { ciChecks } from "./ci-jobs.js";

describe("desk.config.json required_checks", () => {
  const checks = ciChecks(readFileSync(".github/workflows/ci.yml", "utf8"));

  it.each(loadDeskConfig("desk.config.json").required_checks)("«%s» is a check ci.yml produces on main", (name) => {
    const check = checks.find((c) => c.name === name);
    expect(check, `no job in ci.yml is named «${name}»`).toBeDefined();
    expect(check?.refused ?? null, `«${name}» cannot be required`).toBeNull();
  });

  // Every shard of the mutation battery is required: J5 reads the unit's checks, frozen from this
  // list, so a shard left out would let a submission pass while its mutants survive there.
  it("requires every shard of the mutation battery", () => {
    const shards = checks.map((c) => c.name).filter((name) => name.startsWith("Gate · la batería sabe ponerse roja ("));
    expect(shards.length).toBeGreaterThan(1);
    expect(loadDeskConfig("desk.config.json").required_checks).toEqual(expect.arrayContaining(shards));
  });

  // Design §4/§7: the security ladder (secrets, SAST, dependency CVEs) is part of every unit's
  // acceptance. Without it J5 would accept a submission that leaks a secret while CI is red.
  it("requires the security ladder", () => {
    expect(loadDeskConfig("desk.config.json").required_checks).toContain(
      "Guardián · escalera de seguridad (secretos + SAST + deps)",
    );
  });
});
