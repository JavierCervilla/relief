/**
 * A sheet keeps the focus (brief RELE-37 §11): it takes it when it opens,
 * Tab cycles inside it, Esc closes it, and the focus goes back to what
 * opened it.
 */

import type { RefObject } from "preact";
import { useLayoutEffect } from "preact/hooks";

import { useLatest } from "./use-latest.js";

const FOCUSABLE =
  "button:not([disabled]), [href], input:not([disabled]), textarea, " +
  "[tabindex]:not([tabindex='-1'])";

function cycle(e: KeyboardEvent, root: HTMLElement) {
  const all = [...root.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const first = all[0];
  const last = all[all.length - 1];
  if (first === undefined || last === undefined) return;
  const at = document.activeElement;
  const leaving = e.shiftKey ? at === first : at === last;
  if (!leaving && root.contains(at)) return;
  e.preventDefault();
  (e.shiftKey ? last : first).focus();
}

export function useTrap(
  root: RefObject<HTMLElement | null>,
  onClose: () => void,
) {
  const close = useLatest(onClose);
  // Layout effect: the focus moves in before a key can reach the page.
  useLayoutEffect(() => {
    const el = root.current;
    if (el === null) return;
    const opener = document.activeElement as HTMLElement | null;
    el.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
      if (e.key === "Tab") cycle(e, el);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      opener?.focus();
    };
  }, [root, close]);
}
