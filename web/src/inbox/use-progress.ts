import type { RefObject } from "preact";
import { useEffect } from "preact/hooks";

import { useLatest } from "./use-latest.js";

/**
 * Tells the caller how far a hold or slide is, and sets `--{prop}` on
 * `ref` for the CSS. Set through the CSSOM, which the CSP allows (a
 * `style` attribute in markup it does not).
 */
export function useProgress(
  ref: RefObject<HTMLElement | null>,
  prop: string,
  value: string,
  progress: { at: number; report: (at: number) => void },
) {
  const report = useLatest(progress.report);
  useEffect(() => {
    ref.current?.style.setProperty(`--${prop}`, value);
    report.current(progress.at);
  }, [ref, prop, value, progress.at, report]);
}
