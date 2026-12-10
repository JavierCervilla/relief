/**
 * Sends a decision on the open unit and applies the desk's answer
 * (`outcome.ts`). The body carries the hash the person read: the desk
 * checks it again, and a retry of the same body is safe.
 */

import { useRef, useState } from "preact/hooks";

import { decide, type UnitView } from "../api/units.js";
import type { RejectReason } from "./reasons.js";
import { changedFields, type Change } from "./changed.js";
import { outcomeOf, type Outcome } from "./outcome.js";

export type Choice =
  | { kind: "publish" }
  | { kind: "reject"; reason: RejectReason; note: string };

/** An outcome or the changes, about the unit `id`. */
export interface About<T> {
  id: string;
  value: T;
}

export interface DecisionArgs {
  view: UnitView | null;
  reread: () => Promise<UnitView | null>;
  onLeave: (id: string) => void;
  onExpired: () => void;
}

function bodyOf(choice: Choice, hash: string) {
  if (choice.kind === "publish") {
    return { kind: "publish", approved_hash: hash } as const;
  }
  const note = choice.note.trim() === "" ? {} : { note: choice.note };
  const reason = choice.reason;
  return { kind: "reject", approved_hash: hash, reason, ...note } as const;
}

interface Apply {
  args: DecisionArgs;
  setBand: (band: About<Outcome> | null) => void;
  setLive: (live: Outcome | null) => void;
  setChanges: (changes: About<Change[]>) => void;
}

async function apply(ctx: Apply, outcome: Outcome, view: UnitView) {
  if (outcome.effect === "expire") return ctx.args.onExpired();
  if (outcome.tone === "done") ctx.setLive(outcome);
  else ctx.setBand({ id: view.id, value: outcome });
  if (outcome.effect === "leave") return ctx.args.onLeave(view.id);
  if (outcome.effect !== "reread") return;
  const fresh = await ctx.args.reread();
  if (fresh === null) return;
  ctx.setChanges({ id: view.id, value: changedFields(view, fresh) });
}

export function useDecision(args: DecisionArgs) {
  const [busy, setBusy] = useState(false);
  const [band, setBand] = useState<About<Outcome> | null>(null);
  const [live, setLive] = useState<Outcome | null>(null);
  const [changes, setChanges] = useState<About<Change[]> | null>(null);
  const last = useRef<Choice | null>(null);
  const send = async (choice: Choice): Promise<Outcome | null> => {
    const view = args.view;
    const hash = view?.approval_hash;
    if (view === null || hash === undefined || busy) return null;
    last.current = choice;
    setBusy(true);
    setBand(null);
    setLive(null);
    const answer = await decide(fetch, view.id, bodyOf(choice, hash));
    setBusy(false);
    const ctx = { args, setBand, setLive, setChanges };
    const noted = choice.kind === "reject" && choice.note.trim() !== "";
    const outcome = outcomeOf(choice.kind, view.id, answer, noted);
    await apply(ctx, outcome, view);
    return outcome;
  };
  const retry = () => void (last.current && send(last.current));
  return { busy, band, live, changes, send, retry };
}
