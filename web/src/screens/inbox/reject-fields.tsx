/** The reject sheet's fields: one closed reason, and an optional note. */

import { MAX_DECISION_NOTE } from "../../../../src/desk/protocol.js";
import { useI18n } from "../../i18n/context.js";
import {
  REJECT_REASONS,
  reasonKey,
  type RejectReason,
} from "../../inbox/reasons.js";

interface ReasonProps {
  value: RejectReason | null;
  onChange: (reason: RejectReason) => void;
}

export function ReasonList({ value, onChange }: ReasonProps) {
  const { t } = useI18n();
  return (
    <fieldset class="reasons">
      <legend class="label">{t("reject.reasons")}</legend>
      {REJECT_REASONS.map((reason, i) => (
        <label key={reason} class="reason">
          <input
            type="radio"
            name="reject-reason"
            value={reason}
            checked={value === reason}
            onChange={() => onChange(reason)}
            data-autofocus={i === 0 ? "" : undefined}
          />
          <span class="reason__gloss">{t(reasonKey(reason))}</span>
          <code class="reason__code mono">{reason}</code>
        </label>
      ))}
    </fieldset>
  );
}

interface NoteProps {
  value: string;
  onInput: (note: string) => void;
}

export function NoteField({ value, onInput }: NoteProps) {
  const { t } = useI18n();
  const count = { n: value.length, max: MAX_DECISION_NOTE };
  return (
    <label class="note">
      <span class="label">{t("reject.note")}</span>
      <textarea
        rows={3}
        maxLength={MAX_DECISION_NOTE}
        value={value}
        aria-describedby="reject-note-count"
        onInput={(e) => onInput(e.currentTarget.value)}
      />
      <span id="reject-note-count" class="note__count mono">
        {t("reject.count", count)}
      </span>
    </label>
  );
}
