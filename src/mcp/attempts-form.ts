/**
 * The exact shape of `GET /desk/v1/units/:id/attempts` (`src/http/attempts.ts`), checked before
 * `desk_unit` passes the desk's text on (I9). The desk writes a head line, then per attempt a blank
 * line, one line of desk facts and the agent's text inside `wrapUntrusted`, and a final newline. Any
 * byte outside that shape is refused, so nothing but the desk's own lines lies outside the fences.
 */

import { beginMarker, wrapUntrusted } from "../desk/fence.js";
import { HandleSchema, LeaseIdSchema, Timestamp } from "../desk/primitives.js";
import { AttemptEndSchema, MAX_FAILED_ATTEMPTS } from "../desk/unit.js";

const HEAD_RE = /^Earlier attempts on (U-[a-z0-9-]+): (\d+)\./;
const NONCE_RE = /----- BEGIN UNTRUSTED CONTENT ([0-9a-f]{12}) -----/;
const FACTS_RE = /^attempt (\d+) of (\d+): lease (\S+), handle (\S+), reason (\S+), at (\S+)$/;

/** Whether one line is the desk's facts line of attempt `i` of `n`, every field as the contract has it. */
function isFactsLine(line: string, i: number, n: number): boolean {
  const m = FACTS_RE.exec(line);
  if (m === null || m[1] !== String(i) || m[2] !== String(n)) return false;
  return (
    LeaseIdSchema.safeParse(m[3]).success &&
    HandleSchema.safeParse(m[4]).success &&
    AttemptEndSchema.safeParse(m[5]).success &&
    Timestamp.safeParse(m[6]).success
  );
}

/**
 * The fence around one attempt's text, split where that text goes: what precedes it (the warning and
 * the begin marker) and what follows it (the end marker and the epilogue).
 */
function shell(nonce: string): { before: string; after: string } {
  const empty = wrapUntrusted("", nonce);
  const begin = beginMarker(nonce);
  const cut = empty.indexOf(begin) + begin.length + 1;
  return { before: empty.slice(0, cut), after: empty.slice(cut) };
}

/**
 * Whether `text` is, byte for byte, the attempts answer for `unitId`: the head line counting N
 * attempts (0 to the unit's cap), then N blocks of blank line, facts line `attempt i of N` and
 * fence, all fences with one nonce (the first begin marker's), and a final newline. An agent's text
 * cannot carry that nonce (`wrapUntrusted` neutralises it), so a marker it quotes stays inside.
 */
export function isFencedAttemptsText(text: string, unitId: string): boolean {
  const head = HEAD_RE.exec(text);
  const n = Number(head?.[2]);
  if (head === null || head[1] !== unitId || n > MAX_FAILED_ATTEMPTS) return false;
  if (n === 0) return text === `${head[0]}\n`;
  const nonce = NONCE_RE.exec(text)?.[1];
  if (nonce === undefined) return false;
  const { before, after } = shell(nonce);
  let at = head[0].length;
  for (let i = 1; i <= n; i++) {
    const lineEnd = text.indexOf("\n", at + 2);
    if (!text.startsWith("\n\n", at) || lineEnd < 0 || !isFactsLine(text.slice(at + 2, lineEnd), i, n)) return false;
    if (!text.startsWith(before, lineEnd + 1)) return false;
    const start = lineEnd + 1 + before.length;
    const end = text.indexOf(after, start);
    if (end < 0 || text.slice(start, end).includes(nonce)) return false;
    at = end + after.length;
  }
  return text.slice(at) === "\n";
}
