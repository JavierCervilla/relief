/** The reject sheet's fields: one closed reason, and an optional note. */

import { MAX_DECISION_NOTE } from "../../../../src/desk/protocol.js";
import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";
import type { NoteProblem } from "../../inbox/note.js";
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
  /** What the desk would refuse in the note, said before sending (H3). */
  problem: NoteProblem | null;
  onInput: (note: string) => void;
}

const PROBLEM: Record<NoteProblem["kind"], MessageKey> = {
  hidden: "reject.noteHidden",
  credential: "reject.noteCredential",
  other: "reject.noteOther",
};

export function NoteField({ value, problem, onInput }: NoteProps) {
  const { t } = useI18n();
  const count = { n: value.length, max: MAX_DECISION_NOTE };
  const vars = problem?.kind === "hidden" ? problem : {};
  return (
    <label class="note">
      <span class="label">{t("reject.note")}</span>
      <textarea
        rows={3}
        maxLength={MAX_DECISION_NOTE}
        value={value}
        aria-invalid={problem !== null}
        aria-describedby="reject-note-count reject-note-problem"
        onInput={(e) => onInput(e.currentTarget.value)}
      />
      <span id="reject-note-count" class="note__count mono">
        {t("reject.count", count)}
      </span>
      <span id="reject-note-problem" class="note__problem" role="status">
        {problem === null ? "" : t(PROBLEM[problem.kind], vars)}
      </span>
    </label>
  );
}
