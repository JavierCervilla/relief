/**
 * The fingerprint (brief RELE-37 §6.1): 32 ticks of the approval hash,
 * subtle until signed, then in ink (`inked` ticks, left to right). The
 * ticks are hidden from screen readers; the text says the same.
 */

import { useI18n } from "../../i18n/context.js";
import {
  fingerprintLabel,
  fingerprintLevels,
} from "../../inbox/fingerprint.js";
import { CopyButton } from "./copy.js";

interface Props {
  hash: string;
  /** How many ticks are signed, 0..32. */
  inked: number;
  tone?: "ink" | "red";
  large?: boolean;
}

export function Fingerprint({ hash, inked, tone = "ink", large }: Props) {
  const { t } = useI18n();
  const label = fingerprintLabel(hash);
  const size = large === true ? " fp--large" : "";
  return (
    <span class={`fp fp--${tone}${size}`}>
      <span class="fp__ticks" aria-hidden="true">
        {fingerprintLevels(hash).map((level, i) => (
          <span
            key={i}
            class={`fp__tick fp__tick--${level}${i < inked ? " is-inked" : ""}`}
          />
        ))}
      </span>
      <span class="visually-hidden">{t("fp.label", { label })}</span>
      <span class="fp__text mono" aria-hidden="true">{label}</span>
      <CopyButton value={hash} name={t("fp.copy")} />
    </span>
  );
}
