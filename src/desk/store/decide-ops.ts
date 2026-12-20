/**
 * A person's three decisions on a unit (RELE-40): publish, reject and withdraw. Each writes its
 * decision and moves the unit in the caller's transaction, so neither is left without the other; a
 * refusal writes nothing. `units.state_since` follows from the connection's trigger (RELE-39).
 */

import type { DatabaseSync } from "node:sqlite";

import { z } from "zod";

import { approvalHash } from "../approval-hash.js";
import { DecisionSchema, RejectReasonSchema, WithdrawReasonSchema } from "../protocol.js";
import type { Unit } from "../unit.js";
import { insertDecision } from "./decision-ops.js";
import { StoredNoteSchema } from "./decision-note.js";
import type { DecideResult, DecisionInput } from "./desk-store.js";
import { readUnit } from "./lease-rows.js";
import { publishUnit } from "./publish-ops.js";

const who = { by: DecisionSchema.shape.by, sub: DecisionSchema.shape.sub, note: StoredNoteSchema.optional() };
const hash = DecisionSchema.shape.approved_hash.unwrap();

/** A decision as the record will carry it: the contract's fields, and each kind its own reason. */
export const DecisionInputSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("publish"), ...who, approved_hash: hash }).strict(),
  z.object({ kind: z.literal("reject"), ...who, approved_hash: hash, reason: RejectReasonSchema }).strict(),
  z.object({ kind: z.literal("withdraw"), ...who, reason: WithdrawReasonSchema }).strict(),
]);

/** A checked decision, with its handle in lower case and the id it will be written under. */
export type CheckedDecision = DecisionInput & { id: string; note: string | null };

/** The states a unit circulates in: what `withdraw` takes out. `accepted` and `merged` are done. */
const CIRCULATING: ReadonlySet<Unit["state"]> = new Set(["approved", "open", "leased", "submitted", "needs_review"]);

/** Takes the unit out for good and ends its live lease as `withdrawn`. False if the id is unknown. */
export function withdrawRows(db: DatabaseSync, unitId: string, now: number): boolean {
  const changed = db
    .prepare("UPDATE units SET state = 'withdrawn', body = json_set(body, '$.state', 'withdrawn') WHERE id = ?")
    .run(unitId).changes;
  db.prepare("UPDATE leases SET status = 'withdrawn', ended_at = ? WHERE unit_id = ? AND status = 'live'").run(now, unitId);
  return changed > 0;
}

/** The unit's latest decision, or null. */
function lastDecisionId(db: DatabaseSync, unitId: string): string | null {
  const row = db
    .prepare("SELECT id FROM decisions WHERE unit_id = ? ORDER BY at DESC, id DESC LIMIT 1")
    .get(unitId) as { id: string } | undefined;
  return row?.id ?? null;
}

/**
 * Why a unit's state does not admit `kind`. A person already decided it when a decision of theirs is
 * on record and took it out of that state: any decision for `publish` and `reject` (they need it
 * `proposed`), and a `withdrawn` unit for `withdraw` (an `accepted` one was moved by the judge).
 */
function refusal(db: DatabaseSync, unit: Unit, kind: DecisionInput["kind"]): DecideResult {
  const last = lastDecisionId(db, unit.id);
  const decided = last !== null && (kind !== "withdraw" || unit.state === "withdrawn");
  return decided ? { error: "already_decided", decision_id: last } : { error: "wrong_state", state: unit.state };
}

function record(db: DatabaseSync, unitId: string, d: CheckedDecision, now: number): void {
  const reason = d.kind === "publish" ? null : d.reason;
  const approved_hash = d.kind === "withdraw" ? null : d.approved_hash;
  const { id, kind, by, sub, note } = d;
  // Never before the unit's latest decision: the id is random, so a tie on `at` would read in either order.
  const prev = db.prepare("SELECT MAX(at) AS at FROM decisions WHERE unit_id = ?").get(unitId) as { at: number | null };
  const at = Math.max(now, (prev.at ?? -1) + 1);
  insertDecision(db, { id, kind, unit_id: unitId, repro_id: null, by, sub, note, reason, approved_hash, at });
}

function publish(db: DatabaseSync, unit: Unit, d: CheckedDecision & { kind: "publish" }, now: number): DecideResult {
  const result = publishUnit(db, unit.id, d, now);
  if ("published" in result) return { decided: true, decision_id: d.id, state: result.state };
  if (result.error === "hash_mismatch") return { error: "stale_hash", approval_hash: approvalHash(unit) };
  return refusal(db, unit, d.kind);
}

/** Runs `d` on the unit, in the caller's transaction. */
export function decideOp(db: DatabaseSync, unitId: string, d: CheckedDecision, now: number): DecideResult {
  const unit = readUnit(db, unitId);
  if (unit === null) return { error: "not_found" };
  if (d.kind === "publish") return publish(db, unit, d, now);
  const admits = d.kind === "reject" ? unit.state === "proposed" : CIRCULATING.has(unit.state);
  if (!admits) return refusal(db, unit, d.kind);
  if (d.kind === "reject" && d.approved_hash !== approvalHash(unit)) {
    return { error: "stale_hash", approval_hash: approvalHash(unit) };
  }
  record(db, unitId, d, now);
  withdrawRows(db, unitId, now);
  return { decided: true, decision_id: d.id, state: "withdrawn" };
}
