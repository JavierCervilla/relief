/**
 * A sheet that asks for one thing (brief RELE-37 §5.5). On a phone it
 * rises from the bottom and can be dragged back down; on a wide screen it
 * opens by the bar that called it. It keeps the focus; Esc closes it.
 */

import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef } from "preact/hooks";

import { useI18n } from "../i18n/context.js";
import { useLatest } from "../inbox/use-latest.js";
import { useNarrow } from "../inbox/use-media.js";
import { useTrap } from "../inbox/use-trap.js";
import { useDrag } from "../motion/use-drag.js";
import { Icon } from "../shell/icons.js";

interface Props {
  /** The dialog's name; the title on screen when there is none. */
  label?: string;
  title: string;
  onClose: () => void;
  children: ComponentChildren;
}

function useSheet(onClose: () => void) {
  const root = useRef<HTMLDivElement>(null);
  const narrow = useNarrow();
  const drag = useDrag(root, "y", useLatest(onClose));
  const close = narrow ? () => drag.leave() : onClose;
  useTrap(root, close);
  useLayoutEffect(() => {
    if (narrow) drag.enter();
    return drag.rest;
  }, [narrow, drag]);
  return { root, close, grip: narrow ? drag.handlers : {} };
}

export function Sheet({ label, title, onClose, children }: Props) {
  const { t } = useI18n();
  const { root, close, grip } = useSheet(onClose);
  return (
    <>
      <div class="scrim" onClick={close} />
      <div ref={root} class="sheet" role="dialog" aria-modal="true"
        aria-label={label ?? title}>
        <header class="sheet__head" {...grip}>
          <h2 class="sheet__title">{title}</h2>
          <button type="button" class="icon-btn" onClick={close}
            aria-label={t("reject.close")}>
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </>
  );
}
