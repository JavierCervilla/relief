/**
 * The shape of `GET /desk/v1/units/:id/repros` (`src/http/kept-repros.ts`), checked before `desk_unit`
 * passes it on (I9): the text is written again from its parts, and only when both are the same byte for
 * byte is it the desk's, with nothing but the desk's own lines outside the fences.
 */

import { beginMarker, endMarker, wrapUntrusted } from "../desk/fence.js";

const NONCE_RE = /----- BEGIN UNTRUSTED CONTENT ([0-9a-f]{12}) -----/;
const FACTS = "repro \\d+ of \\d+: (branch relevo/repros/S-[0-9A-Za-z]+, blob [0-9a-f]{40})";

export function isFencedReprosText(text: string, unitId: string): boolean {
  const nonce = NONCE_RE.exec(text)?.[1] ?? "";
  const block = new RegExp(`\\n\\n${FACTS}\\n[^]*?${beginMarker(nonce)}\\n([^]*?)\\n${endMarker(nonce)}`, "g");
  const found = [...text.matchAll(block)];
  const blocks = found.map(([, facts = "", content = ""], i) => `repro ${i + 1} of ${found.length}: ${facts}\n${wrapUntrusted(content, nonce)}`);
  return text === `${[`Repros kept on ${unitId}: ${found.length}.`, ...blocks].join("\n\n")}\n`;
}
