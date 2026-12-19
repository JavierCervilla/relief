/** The mark sheet's fields (RELE-71): accepted or dismissed, and why. */

import type { Mark } from "../../api/feature-requests.js";
import { MAX_FEATURE_REASON } from "../../../../src/desk/feature-request-protocol.js";
import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";

const MARKS: readonly Mark[] = ["accepted", "dismissed"];

interface ChoiceProps {
  value: Mark;
  onChange: (state: Mark) => void;
}

export function MarkChoice({ value, onChange }: ChoiceProps) {
  const { t } = useI18n();
  return (
    <fieldset class="reasons">
      <legend class="label">{t("requests.decision")}</legend>
      {MARKS.map((state) => {
        const gloss: MessageKey = `requests.choice.${state}`;
        return (
          <label key={state} class="reason">
            <input type="radio" name="request-mark" value={state}
              checked={value === state} onChange={() => onChange(state)} />
            <span class="reason__gloss">{t(gloss)}</span>
            <code class="reason__code mono">{state}</code>
          </label>
        );
      })}
    </fieldset>
  );
}

interface ReasonProps {
  value: string;
  /** The desk would refuse it as written: said before sending. */
  invalid: boolean;
  onInput: (reason: string) => void;
}

export function ReasonField({ value, invalid, onInput }: ReasonProps) {
  const { t } = useI18n();
  const count = { n: value.length, max: MAX_FEATURE_REASON };
  return (
    <label class="note">
      <span class="label">{t("requests.reason")}</span>
      <textarea rows={3} maxLength={MAX_FEATURE_REASON} value={value} required
        aria-invalid={invalid} data-autofocus=""
        aria-describedby="mark-reason-count mark-reason-problem"
        onInput={(e) => onInput(e.currentTarget.value)} />
      <span id="mark-reason-count" class="note__count mono">
        {t("reject.count", count)}
      </span>
      <span id="mark-reason-problem" class="note__problem" role="status">
        {invalid ? t("requests.reasonInvalid") : ""}
      </span>
    </label>
  );
}
