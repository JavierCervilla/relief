import type { HoldControl } from "./use-hold.js";

const HOLD_KEYS = new Set(["Enter", " "]);

/** Holding Enter or Space holds; a key's auto-repeat is not a new press. */
export function holdKeys(control: Pick<HoldControl, "start" | "stop">) {
  return {
    onKeyDown: (e: KeyboardEvent) => {
      if (!HOLD_KEYS.has(e.key)) return;
      e.preventDefault();
      if (!e.repeat) control.start();
    },
    onKeyUp: (e: KeyboardEvent) => {
      if (HOLD_KEYS.has(e.key)) control.stop();
    },
  };
}
