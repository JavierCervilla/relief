/**
 * «Mark FR-…» (RELE-71): accepted or dismissed, preselected by the button
 * pressed, and the reason the agent will read, required. It stays open
 * until the desk answers, and says a refusal inside it.
 */

import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";
import type { Outcome } from "../../inbox/outcome.js";
import { reasonProblem } from "../../requests/reason.js";
import type { MarkDraft } from "../../requests/use-mark.js";
import { Band } from "../inbox/band.js";
import { Sheet } from "../sheet.js";
import { MarkChoice, ReasonField } from "./mark-fields.js";

interface Props {
  id: string;
  draft: MarkDraft;
  onDraft: (draft: MarkDraft) => void;
  busy: boolean;
  error: Outcome | null;
  onClose: () => void;
  onConfirm: () => void;
}

export function MarkSheet(p: Props) {
  const { t } = useI18n();
  const { state, reason } = p.draft;
  const pick = (s: MarkDraft["state"]) => p.onDraft({ state: s, reason });
  const problem = reasonProblem(reason);
  const submit: MessageKey = `requests.submit.${state}`;
  return (
    <Sheet title={t("requests.sheet.title", { id: p.id })}
      onClose={p.onClose}>
      {p.error && <Band outcome={p.error} onRetry={p.onConfirm} />}
      <MarkChoice value={state} onChange={pick} />
      <ReasonField value={reason} invalid={problem === "invalid"}
        onInput={(r) => p.onDraft({ state, reason: r })} />
      <p class="sheet__hint">{t("requests.hint")}</p>
      <button type="button" class="btn btn--primary btn--full"
        disabled={problem !== null || p.busy} onClick={p.onConfirm}>
        {p.busy ? t("action.sending") : t(submit)}
      </button>
    </Sheet>
  );
}
