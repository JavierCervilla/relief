/**
 * What opens from a list. On a wide screen it sits beside the list. On a
 * phone it is a screen of its own that slides in over the list, and goes
 * back the way it came: by its button or by dragging its left edge.
 */

import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

import { useLatest } from "../inbox/use-latest.js";
import { useDrag } from "../motion/use-drag.js";
import { Icon } from "../shell/icons.js";

interface Props {
  /** A screen of its own, over the rest. */
  pushed: boolean;
  /** Where «back» goes, by name. */
  back: string;
  /** «2 of 5», at the other end of the bar. */
  where?: string | undefined;
  onBack: () => void;
  children: ComponentChildren;
}

/** What a pushed screen covers takes no focus and no taps. */
function coverRest(): () => void {
  const under = [...document.querySelectorAll<HTMLElement>("[data-under]")];
  for (const el of under) el.inert = true;
  return () => {
    for (const el of under) el.inert = false;
  };
}

function usePush({ pushed, onBack }: Pick<Props, "pushed" | "onBack">) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useDrag(ref, "x", useLatest(onBack));
  // A screen the page opened on is there already: it does not slide in.
  const first = useRef(true);
  useLayoutEffect(() => {
    const moves = !first.current;
    first.current = false;
    if (!pushed) return;
    const opener = document.activeElement as HTMLElement | null;
    const uncover = coverRest();
    if (moves) drag.enter();
    ref.current?.focus({ preventScroll: true });
    return () => {
      drag.rest();
      uncover();
      opener?.focus({ preventScroll: true });
    };
  }, [pushed, drag]);
  return { ref, drag };
}

export function Layer({ pushed, back, where, onBack, children }: Props) {
  const { ref, drag } = usePush({ pushed, onBack });
  return (
    <div ref={ref} class={pushed ? "layer layer--pushed" : "layer"}
      tabIndex={pushed ? -1 : undefined}>
      {pushed && (
        <header class="push-bar">
          <button type="button" class="push-bar__back"
            onClick={() => drag.leave()}>
            <Icon name="back" size={22} />{back}
          </button>
          <span class="push-bar__where">{where}</span>
        </header>
      )}
      {children}
      {pushed && (
        <div class="push-edge" aria-hidden="true" {...drag.handlers} />
      )}
    </div>
  );
}
