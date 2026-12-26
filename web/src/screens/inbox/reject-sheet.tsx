/**
 * «Reject» (brief RELE-37 §5.5): a sheet with a reason the proposer can
 * use, a note, and one button. It stays open until the desk answers, and
 * says a refusal inside it (RELE-44, H3). A new version of the unit gives a
 * new button, so a press that started on the old one rejects nothing.
 */

import type { UnitView } from "../../api/units.js";
import { useI18n } from "../../i18n/context.js";
import { noteProblem } from "../../inbox/note.js";
import type { Outcome } from "../../inbox/outcome.js";
import type { Draft } from "../../inbox/use-reject.js";
import { Sheet } from "../sheet.js";
import { Band } from "./band.js";
import { NoteField, ReasonList } from "./reject-fields.js";

interface Props {
  view: UnitView;
  hash: string;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  /** Sending, or reading the unit again: nothing to press yet. */
  busy: boolean;
  error: Outcome | null;
  onClose: () => void;
  onConfirm: () => void;
}

export function RejectSheet(p: Props) {
  const { t } = useI18n();
  const { reason, note } = p.draft;
  const problem = noteProblem(note);
  const off = reason === null || problem !== null || p.busy;
  return (
    <Sheet label={t("reject.title", { id: p.view.id })}
      title={t("reject.reasons")} onClose={p.onClose}>
      {p.error && <Band outcome={p.error} onRetry={p.onConfirm} />}
      <ReasonList value={reason}
        onChange={(r) => p.onDraft({ reason: r, note })} />
      <NoteField value={note} problem={problem}
        onInput={(n) => p.onDraft({ reason, note: n })} />
      <button key={p.hash} type="button" class="btn btn--reject btn--full"
        disabled={off} onClick={p.onConfirm}>
        {t("reject.confirm")}
      </button>
    </Sheet>
  );
}
