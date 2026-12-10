/**
 * Sends a decision on the open unit and applies the desk's answer
 * (`outcome.ts`). The body carries the hash the person read: the desk
 * checks it again, and a retry sends the same body to the same unit.
 */

import { useMemo, useRef, useState } from "preact/hooks";

import { decide, type UnitView } from "../api/units.js";
import type { RejectReason } from "./reasons.js";
import type { Change } from "./changed.js";
import { outcomeOf, type Outcome } from "./outcome.js";
import { changesSince } from "./stale.js";
import { useLatest } from "./use-latest.js";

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
  /** The unit the person has open now. */
  open: string | null;
  reread: () => Promise<UnitView | null>;
  /** `here`: the unit is still the open one, so the next one may open. */
  onLeave: (id: string, here: boolean) => void;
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

/** A decision as sent: a retry sends it again, unchanged. */
interface Sent {
  view: UnitView;
  choice: Choice;
  body: ReturnType<typeof bodyOf>;
}

interface Apply {
  now: { readonly current: DecisionArgs };
  setBusy: (busy: boolean) => void;
  setBand: (band: About<Outcome> | null) => void;
  setLive: (live: Outcome | null) => void;
  setBasis: (basis: UnitView) => void;
}

/** What only the open unit does (navigate, re-read) waits for it. */
async function apply(ctx: Apply, outcome: Outcome, view: UnitView) {
  const args = ctx.now.current;
  if (outcome.effect === "expire") return args.onExpired();
  if (outcome.tone === "done") ctx.setLive(outcome);
  else ctx.setBand({ id: view.id, value: outcome });
  const here = args.open === view.id;
  if (outcome.effect === "leave") return args.onLeave(view.id, here);
  if (outcome.effect !== "reread") return;
  ctx.setBasis(view);
  if (here) await args.reread();
}

/** What the desk last answered, and the version read before a stale one. */
function useAnswers() {
  const [band, setBand] = useState<About<Outcome> | null>(null);
  const [live, setLive] = useState<Outcome | null>(null);
  const [basis, setBasis] = useState<UnitView | null>(null);
  return { band, live, basis, set: { setBand, setLive, setBasis } };
}

async function exchange(ctx: Apply, sent: Sent): Promise<Outcome> {
  const { view, choice, body } = sent;
  const answer = await decide(fetch, view.id, body);
  ctx.setBusy(false);
  const noted = choice.kind === "reject" && choice.note.trim() !== "";
  const outcome = outcomeOf(choice.kind, view.id, answer, noted);
  await apply(ctx, outcome, view);
  return outcome;
}

export function useDecision(args: DecisionArgs) {
  const [busy, setBusy] = useState(false);
  const { band, live, basis, set } = useAnswers();
  const now = useLatest(args);
  const last = useRef<Sent | null>(null);
  const run = (sent: Sent): Promise<Outcome | null> => {
    if (busy) return Promise.resolve(null);
    last.current = sent;
    setBusy(true);
    set.setBand(null);
    set.setLive(null);
    return exchange({ now, setBusy, ...set }, sent);
  };
  const send = (choice: Choice) => {
    const view = args.view;
    const hash = view?.approval_hash;
    if (view === null || hash === undefined) return Promise.resolve(null);
    return run({ view, choice, body: bodyOf(choice, hash) });
  };
  const retry = () => void (last.current && run(last.current));
  const changes: About<Change[]> | null = useMemo(
    () => changesSince(basis, args.view), [basis, args.view]);
  return { busy, band, live, changes, send, retry };
}
