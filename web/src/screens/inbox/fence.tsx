/**
 * The fence (brief RELE-37 §6.3): text a proposer or an agent wrote, as
 * plain text, on one sheet under a line that says who wrote it and that
 * nobody verified it. Never markup, never an active link.
 */

import type { ComponentChildren } from "preact";

import type { UnitView } from "../../api/units.js";
import { useI18n } from "../../i18n/context.js";

/** A proposer, or an agent that asked for a feature (RELE-71). */
type Author = UnitView["proposed_by"] | { handle: string; scope: string };

interface Props {
  by: Author;
  /** Only who, for a few lines outside the sheet. */
  compact?: boolean;
  children: ComponentChildren;
}

export function Fence({ by, compact, children }: Props) {
  const { t } = useI18n();
  const origin = "scope" in by ? by.scope : `${by.model} · ${by.harness}`;
  return (
    <div class={compact === true ? "fence fence--compact" : "fence"}
      role="group" aria-label={t("fence.label", { who: by.handle })}>
      <p class="fence__by" aria-hidden="true">
        <strong>{t("fence.by", { who: by.handle })}</strong>
        {compact !== true && <span>{origin}</span>}
      </p>
      {children}
    </div>
  );
}
