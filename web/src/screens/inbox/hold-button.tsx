/**
 * «Hold to approve» (RELE-37, fourth pass): a press held for a second, by
 * pointer or by Enter/Space; letting go before that cancels.
 */

import { useRef } from "preact/hooks";

import { progressOf } from "../../inbox/hold.js";
import { holdKeys } from "../../inbox/hold-keys.js";
import { holdPointer, useHold } from "../../inbox/use-hold.js";
import { useProgress } from "../../inbox/use-progress.js";
import type { ControlProps } from "./control.js";

export function HoldButton(p: ControlProps) {
  const control = useHold(p.onConfirm, p.disabled);
  const at = progressOf(control.hold);
  const ref = useRef<HTMLButtonElement>(null);
  useProgress(ref, "hold", String(at), { at, report: p.onProgress });
  const holding = control.hold.kind === "holding";
  return (
    <button ref={ref} type="button" class="hold"
      aria-label={p.name} aria-disabled={p.disabled} data-holding={holding}
      {...holdPointer(control)} {...holdKeys(control)}>
      <span class="hold__text">{holding ? p.release : p.label}</span>
      <span class="hold__fill" aria-hidden="true">
        {holding ? p.release : p.label}
      </span>
    </button>
  );
}
