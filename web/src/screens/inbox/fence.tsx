/**
 * The fence (brief RELE-37 §6.3): text a proposer or an agent wrote, as
 * plain text, under a line that says who wrote it and that nobody
 * verified it. Never markup, never an active link.
 */

import type { ComponentChildren } from "preact";

import type { UnitView } from "../../api/units.js";
import { useI18n } from "../../i18n/context.js";

/** A proposer, or an agent that asked for a feature (RELE-71). */
type Author = UnitView["proposed_by"] | { handle: string; scope: string };

interface Props {
  by: Author;
  mono?: boolean;
  /** Only the handle in the origin line, for the narrow facts card. */
  compact?: boolean;
  children: ComponentChildren;
}

export function Fence({ by, mono, compact, children }: Props) {
  const { t } = useI18n();
  const full = "scope" in by ? `${by.handle} · ${by.scope}`
    : `${by.handle} · ${by.model} · ${by.harness}`;
  const who = compact === true ? by.handle : full;
  return (
    <div
      class={mono === true ? "fence fence--mono" : "fence"}
      role="group"
      aria-label={t("fence.label", { who: by.handle })}
    >
      <p class="fence__by" aria-hidden="true">{t("fence.by", { who })}</p>
      <div class="fence__body">{children}</div>
    </div>
  );
}
