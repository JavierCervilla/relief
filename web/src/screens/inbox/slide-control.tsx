/**
 * «Slide to approve», on touch and narrow screens (RELE-37, fourth pass):
 * the thumb travels the track to decide. On a keyboard the thumb holds,
 * as «Hold to approve» does.
 */

import { useRef } from "preact/hooks";

import { progressOf } from "../../inbox/hold.js";
import { holdKeys } from "../../inbox/hold-keys.js";
import { useHold } from "../../inbox/use-hold.js";
import { useProgress } from "../../inbox/use-progress.js";
import { slideDecides } from "../../inbox/slide.js";
import { useSlide } from "../../inbox/use-slide.js";
import type { ControlProps } from "./control.js";

/** The thumb's width in px (`.slide__thumb` in inbox.css). */
const THUMB = 48;

export function SlideControl(p: ControlProps) {
  const track = useRef<HTMLDivElement>(null);
  const travel = () => (track.current?.clientWidth ?? THUMB) - THUMB;
  const keys = useHold(p.onConfirm, p.disabled);
  const slide = useSlide(p.onConfirm, p.disabled, travel);
  const at = slide.progress ?? progressOf(keys.hold);
  const decides = slide.progress !== null && slideDecides(slide.progress);
  const text = decides ? p.confirm : p.release;
  const x = `${Math.round(at * travel())}px`;
  useProgress(track, "slide", x, { at, report: p.onProgress });
  return (
    <div ref={track} class={`slide slide--${p.tone}`} data-moving={at > 0}>
      <span class="slide__text" aria-hidden="true">
        {at > 0 ? text : p.label}
      </span>
      <button type="button" class="slide__thumb" aria-label={p.name}
        aria-disabled={p.disabled} onBlur={keys.stop}
        {...slide.handlers} {...holdKeys(keys)}>
        <span aria-hidden="true">→</span>
      </button>
    </div>
  );
}
