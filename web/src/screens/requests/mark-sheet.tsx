/**
 * «Mark FR-…» (RELE-71): accepted or dismissed, preselected by the button
 * pressed, and the reason the agent will read, required. It keeps the
 * focus; Esc closes it and the focus goes back to the button. It stays
 * open until the desk answers, and says a refusal inside it.
 */

import { useRef } from "preact/hooks";

import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";
import type { Outcome } from "../../inbox/outcome.js";
import { useTrap } from "../../inbox/use-trap.js";
import { reasonProblem } from "../../requests/reason.js";
import type { MarkDraft } from "../../requests/use-mark.js";
import { Band } from "../inbox/band.js";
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

function Head(props: { id: string; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <header class="sheet__head">
      <h2 id="mark-title" class="sheet__title">
        {t("requests.sheet.title", { id: props.id })}
      </h2>
      <button type="button" class="btn btn--quiet" onClick={props.onClose}>
        {t("reject.close")}
      </button>
    </header>
  );
}

function Foot(p: Props & { off: boolean }) {
  const { t } = useI18n();
  const submit: MessageKey = `requests.submit.${p.draft.state}`;
  return (
    <footer class="sheet__foot">
      <button type="button" class="btn btn--quiet" onClick={p.onClose}>
        {t("requests.cancel")}
      </button>
      <button type="button" class="btn btn--primary" disabled={p.off}
        onClick={p.onConfirm}>
        {p.busy ? t("action.sending") : t(submit)}
      </button>
    </footer>
  );
}

export function MarkSheet(p: Props) {
  const { t } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  useTrap(root, p.onClose);
  const { state, reason } = p.draft;
  const pick = (s: MarkDraft["state"]) => p.onDraft({ state: s, reason });
  const problem = reasonProblem(reason);
  return (
    <div ref={root} class="sheet" role="dialog" aria-modal="true"
      aria-labelledby="mark-title">
      <Head id={p.id} onClose={p.onClose} />
      {p.error && <Band outcome={p.error} onRetry={p.onConfirm} />}
      <MarkChoice value={state} onChange={pick} />
      <ReasonField value={reason} invalid={problem === "invalid"}
        onInput={(r) => p.onDraft({ state, reason: r })} />
      <p class="sheet__hint">{t("requests.hint")}</p>
      <Foot {...p} off={problem !== null || p.busy} />
    </div>
  );
}
