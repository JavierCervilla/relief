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
import { useSlide, type Track } from "../../inbox/use-slide.js";
import { Icon } from "../../shell/icons.js";
import type { ControlProps } from "./control.js";

/** The thumb and its margins in px (`.slide__thumb` in inbox-decide.css). */
const THUMB = 60;
const INSET = 4;

/** How far the thumb can go, and where it is on screen, even on its way. */
function measureOf(track: HTMLElement | null): Track {
  if (track === null) return { travel: 0, at: 0 };
  const thumb = track.querySelector("button")?.getBoundingClientRect().left;
  const left = track.getBoundingClientRect().left + INSET;
  return { travel: track.clientWidth - THUMB, at: (thumb ?? left) - left };
}

export function SlideControl(p: ControlProps) {
  const track = useRef<HTMLDivElement>(null);
  const measure = () => measureOf(track.current);
  const keys = useHold(p.onConfirm, p.disabled);
  const slide = useSlide(p.onConfirm, p.disabled, measure);
  const at = slide.progress ?? progressOf(keys.hold);
  const decides = slide.progress !== null && slideDecides(slide.progress);
  const text = decides ? p.confirm : p.release;
  const x = `${Math.round(at * measure().travel)}px`;
  useProgress(track, "slide", x, { at, report: p.onProgress });
  return (
    <div ref={track} class="slide" data-moving={at > 0}>
      <span class="slide__fill" aria-hidden="true" />
      <span class="slide__text" aria-hidden="true">
        {at > 0 ? text : p.label}
      </span>
      <button type="button" class="slide__thumb" aria-label={p.name}
        aria-disabled={p.disabled} onBlur={keys.stop}
        {...slide.handlers} {...holdKeys(keys)}>
        <Icon name={decides ? "done" : "arrow"} size={24} />
      </button>
    </div>
  );
}
