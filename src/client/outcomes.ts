/** The outcomes of `relevo-client`: the desk's own fields only, never text someone wrote (RELE-19). */

import type { DeskAnswer, NoAnswer } from "../mcp/desk-client.js";

/** The part of `DeskClient` the loop uses, so a test can stand in for it. */
export interface Desk {
  join(): Promise<DeskAnswer | NoAnswer>;
  call(method: "GET" | "POST", path: string, body?: unknown, extra?: Record<string, string>): Promise<DeskAnswer | NoAnswer>;
}

/** What one beat said, by the desk's clock. */
export interface BeatState {
  expires_at: string;
  remaining_s: number;
  beat_every_s: number;
}

interface LeaseFields {
  lease_id: string;
  unit_id: string;
  max_until: string;
  beat_every_s: number;
}

export type Outcome =
  | ({ outcome: "leased"; remaining_s: number } & LeaseFields)
  | ({ outcome: "already_yours" } & LeaseFields)
  | { outcome: "gone"; reason: string }
  | { outcome: "out_of_time"; lease_id: string; remaining_s: number }
  | { outcome: "submitted"; submission_id: string }
  | { outcome: "stopped" }
  | { outcome: "gave_up"; waited_s: number }
  | { outcome: "join_outdated" }
  | { outcome: "refused"; status: number; error: string }
  | { outcome: "invalid_answer"; status: number }
  | { outcome: "unreachable" };
