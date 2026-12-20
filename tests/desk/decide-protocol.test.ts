/**
 * The bodies of a person's decisions (RELE-40) cap the note on the wire, whatever the store behind
 * them refuses: the cap is read here on the schemas themselves, so a store or handler that also
 * refuses a long note cannot hide a wire schema that lost it (mutation DD24).
 */

import { describe, expect, it } from "vitest";

import { PublishRequestSchema, RejectRequestSchema, WithdrawRequestSchema } from "../../src/desk/decide-protocol.js";
import { MAX_DECISION_NOTE } from "../../src/desk/protocol.js";

const HASH = "a".repeat(64);
const BODIES = {
  publish: (note: string) => PublishRequestSchema.safeParse({ approved_hash: HASH, note }).success,
  reject: (note: string) => RejectRequestSchema.safeParse({ approved_hash: HASH, reason: "too_big", note }).success,
  withdraw: (note: string) => WithdrawRequestSchema.safeParse({ reason: "obsolete", note }).success,
};

describe("a decision body's note on the wire", () => {
  for (const [verb, valid] of Object.entries(BODIES)) {
    it(`${verb}: takes a note of the cap and refuses one past it`, () => {
      expect(valid("x".repeat(MAX_DECISION_NOTE))).toBe(true);
      expect(valid("x".repeat(MAX_DECISION_NOTE + 1))).toBe(false);
    });
  }
});
