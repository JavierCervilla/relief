/**
 * What an agent token sees of a unit (I9). The free text of earlier giveups (`tried`,
 * `suspected_cause`, `best_attempt_ref`) was written by other agents, and the fence that would let
 * it reach a model as data ships with the MCP tools (RELE-10). Until then the HTTP API sends it to
 * agents as null; it stays stored, and reader and human tokens see it whole.
 */

import type { Unit } from "../desk/unit.js";

export function unitForAgent(unit: Unit): Unit {
  const failed_attempts = unit.failed_attempts.map((attempt) => ({
    ...attempt,
    tried: null,
    suspected_cause: null,
    best_attempt_ref: null,
  }));
  return { ...unit, failed_attempts };
}
