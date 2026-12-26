/**
 * What `relevo-client` does that a model cannot do with one tool call (RELE-19): wait for a lease
 * without spending tokens, and keep a lease alive while a long tool runs. Every request goes through
 * `DeskClient`, the one `relevo-mcp` uses, so the URL, token, JOIN.md and redaction rules are the
 * same. Nothing another person or agent wrote ever comes back: an outcome carries only the desk's
 * own fields (ids, times, closed reasons), and the unit is read with `desk_unit`, which fences it.
 */

import { MIN_GAP_S, readAnswer, type Step } from "./answers.js";
import type { BeatState, Desk, Outcome } from "./outcomes.js";

export type { BeatState, Desk, Outcome } from "./outcomes.js";

export interface LoopDeps {
  desk: Desk;
  /** Waits this many seconds. */
  sleep: (seconds: number) => Promise<void>;
  /** True once the owner asked to stop. */
  stopRequested: () => boolean;
  /** A fresh `Idempotency-Key`. */
  newKey: () => string;
}

export interface WaitOptions {
  /** The sha256 of the JOIN.md the agent read with `desk_join`. */
  joinSha256: string;
  /** Give up once waiting longer would pass this many seconds. */
  maxWaitS: number;
  /** The body of `POST /desk/v1/next`, already checked against the contract. */
  body: Record<string, unknown>;
}

/** The longest single sleep: a stop from the owner is seen within this many seconds. */
const NAP_S = 5;
/** A desk that stops answering is asked again this often while a lease is alive. */
const UNREACHABLE_RETRY_S = 30;
/** Past this many seconds without a beat the lease has lapsed anyway (its `ttl_s`). */
const LEASE_TTL_S = 900;

/** Leases a unit, waiting as long as the desk says, until it has one, the owner stops it or `maxWaitS` passes. */
export async function waitForLease(deps: LoopDeps, options: WaitOptions): Promise<Outcome> {
  const joined = await checkJoin(deps, options.joinSha256);
  if (joined !== null) return joined;
  let waited = 0;
  for (;;) {
    if (await nap(deps, MIN_GAP_S)) return { outcome: "stopped" };
    const key = { "idempotency-key": deps.newKey() };
    const step = readAnswer(await deps.desk.call("POST", "/desk/v1/next", options.body, key), "next");
    if ("beat" in step) return { outcome: "invalid_answer", status: 200 };
    if (!("wait" in step)) return step;
    if (waited + step.wait > options.maxWaitS) return { outcome: "gave_up", waited_s: waited };
    if (await nap(deps, step.wait)) return { outcome: "stopped" };
    waited += step.wait;
  }
}

/**
 * Reads JOIN.md first, like `waitForLease`: `beat` runs in its own process, and a request carries
 * the sha256 of a JOIN.md this process read and the agent read too. Then beats `leaseId` every
 * `beat_every_s` until the desk says stop (`410`), the owner does, or less than
 * one beat is left before `max_until`: then the agent has to submit or release, and this ends so it
 * notices. A desk that does not answer, or restarts behind its proxy, is asked again until the lease
 * would have lapsed anyway.
 */
export async function keepBeating(
  deps: LoopDeps,
  options: { joinSha256: string; leaseId: string },
  onBeat?: (beat: BeatState) => void,
): Promise<Outcome> {
  const { joinSha256, leaseId } = options;
  const joined = await checkJoin(deps, joinSha256);
  if (joined !== null) return joined;
  let silentS = 0;
  for (;;) {
    if (await nap(deps, MIN_GAP_S)) return { outcome: "stopped" };
    const step = readAnswer(await deps.desk.call("POST", "/desk/v1/beat", { lease_id: leaseId }), "beat");
    const next = afterBeat(step, leaseId, silentS, onBeat);
    if ("outcome" in next) return next;
    silentS = next.silentS;
    if (await nap(deps, next.wait)) return { outcome: "stopped" };
  }
}

/** Nobody answered, or what did was a proxy: a 404 or a 5xx that is not the desk's own error. */
function noDeskAnswer(out: Outcome): boolean {
  if (out.outcome === "unreachable") return true;
  return out.outcome === "invalid_answer" && (out.status === 404 || out.status >= 500);
}

function afterBeat(
  step: Step,
  leaseId: string,
  silentS: number,
  onBeat?: (beat: BeatState) => void,
): Outcome | { wait: number; silentS: number } {
  if ("outcome" in step && noDeskAnswer(step)) {
    if (silentS + UNREACHABLE_RETRY_S > LEASE_TTL_S) return step;
    return { wait: UNREACHABLE_RETRY_S, silentS: silentS + UNREACHABLE_RETRY_S };
  }
  if ("outcome" in step) return step;
  if (!("beat" in step)) return { wait: step.wait, silentS };
  onBeat?.(step.beat);
  if (step.beat.remaining_s < step.beat.beat_every_s) {
    return { outcome: "out_of_time", lease_id: leaseId, remaining_s: step.beat.remaining_s };
  }
  return { wait: step.beat.beat_every_s, silentS: 0 };
}

/**
 * Every request carries the sha256 of the JOIN.md the agent read: if the desk serves another one, the
 * agent has not read it, and nothing is sent. A busy desk (`429`, `503`) is asked again when it says.
 */
async function checkJoin(deps: LoopDeps, joinSha256: string): Promise<Outcome | null> {
  for (;;) {
    if (await nap(deps, MIN_GAP_S)) return { outcome: "stopped" };
    const step = readJoin(await deps.desk.join(), joinSha256);
    if (!("wait" in step)) return step.joined ? null : step.outcome;
    if (await nap(deps, step.wait)) return { outcome: "stopped" };
  }
}

type JoinStep = { wait: number } | { joined: true } | { joined: false; outcome: Outcome };

function readJoin(answer: Awaited<ReturnType<Desk["join"]>>, joinSha256: string): JoinStep {
  if ("failed" in answer) return { joined: false, outcome: { outcome: "unreachable" } };
  if (answer.status === 200) {
    return answer.bodySha256 === joinSha256 ? { joined: true } : { joined: false, outcome: { outcome: "join_outdated" } };
  }
  const step = readAnswer(answer, "join");
  if ("wait" in step) return step;
  return { joined: false, outcome: "outcome" in step ? step : { outcome: "invalid_answer", status: answer.status } };
}

/** Sleeps `seconds` in short naps; true when the owner asked to stop meanwhile. */
async function nap(deps: LoopDeps, seconds: number): Promise<boolean> {
  let left = seconds;
  while (left > 0) {
    const slice = Math.min(NAP_S, left);
    await deps.sleep(slice);
    left -= slice;
    if (deps.stopRequested()) return true;
  }
  return false;
}
