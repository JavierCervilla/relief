/**
 * The exact shape of `GET /desk/v1/units/:id/repros` (`src/http/kept-repros.ts`), checked before
 * `desk_unit` passes the desk's text on (I9). The text is taken apart and written again from its
 * parts: only what comes out byte for byte the same is the desk's answer, so nothing but the desk's
 * own lines lies outside the fences.
 */

import { beginMarker, endMarker, wrapUntrusted } from "../desk/fence.js";

const HEAD_RE = /^Repros kept on (U-[a-z0-9-]+): (\d+)\./;
const NONCE_RE = /----- BEGIN UNTRUSTED CONTENT ([0-9a-f]{12}) -----/;
/** The desk's facts line of one repro; its number is written again, never read. */
const FACTS = "repro \\d+ of \\d+: (branch relevo/repros/S-[0-9A-Za-z]+, blob [0-9a-f]{40})";

/**
 * Whether `text` is the kept repros of `unitId` as the desk writes them. An adversary's text cannot
 * carry the response's nonce (`wrapUntrusted` replaces it), so a marker it quotes stays inside.
 */
export function isFencedReprosText(text: string, unitId: string): boolean {
  const head = HEAD_RE.exec(text);
  if (head === null || head[1] !== unitId) return false;
  const nonce = NONCE_RE.exec(text)?.[1];
  if (nonce === undefined) return text === `Repros kept on ${unitId}: 0.\n`;
  const block = new RegExp(`\\n\\n${FACTS}\\n[^]*?${beginMarker(nonce)}\\n([^]*?)\\n${endMarker(nonce)}`, "g");
  const found = [...text.matchAll(block)];
  const blocks = found.map(
    ([, facts = "", content = ""], i) => `repro ${i + 1} of ${found.length}: ${facts}\n${wrapUntrusted(content, nonce)}`,
  );
  return text === `${[`Repros kept on ${unitId}: ${found.length}.`, ...blocks].join("\n\n")}\n`;
}
