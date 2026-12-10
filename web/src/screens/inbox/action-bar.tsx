/**
 * The action bar under the open unit (brief RELE-37 §5.3): the fingerprint
 * of what would be signed, «Reject» and «Hold to approve». The ticks ink
 * while the hold is held, and stay inked while the decision is sent.
 */

import { useState } from "preact/hooks";

import type { UnitView } from "../../api/units.js";
import { useI18n } from "../../i18n/context.js";
import { TICKS } from "../../inbox/fingerprint.js";
import { DecideControl } from "./decide-control.js";
import { Fingerprint } from "./fingerprint.js";

interface Props {
  view: UnitView;
  hash: string;
  busy: boolean;
  disabled: boolean;
  onReject: () => void;
  onApprove: () => void;
}

export function ActionBar(p: Props) {
  const { t } = useI18n();
  const [progress, setProgress] = useState(0);
  const inked = p.busy ? TICKS : Math.floor(progress * TICKS);
  const off = p.disabled || p.busy;
  return (
    <div class="action-bar" role="region"
      aria-label={t("action.label", { id: p.view.id })}>
      <Fingerprint hash={p.hash} inked={inked} />
      <span class="action-bar__status">
        {p.busy ? t("action.sending") : ""}
      </span>
      <button type="button" class="btn btn--reject" disabled={off}
        onClick={p.onReject}>
        {t("action.reject")}
      </button>
      <span class="action-bar__decide">
        <DecideControl key={p.hash} verb="approve" id={p.view.id}
          disabled={off}
          onProgress={setProgress} onConfirm={p.onApprove} />
        <span class="action-bar__keys">{t("action.keys")}</span>
      </span>
    </div>
  );
}
