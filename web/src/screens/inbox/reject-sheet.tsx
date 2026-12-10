/**
 * «Reject» (brief RELE-37 §5.5, fourth pass): a sheet with a reason the
 * proposer can use, a note, and «Hold to reject» in red ink. It keeps the
 * focus; Esc closes it and the focus goes back to «Reject». It stays open
 * until the desk answers, and says a refusal inside it (RELE-44, H3).
 */

import { useRef, useState } from "preact/hooks";

import type { UnitView } from "../../api/units.js";
import { useI18n } from "../../i18n/context.js";
import { TICKS } from "../../inbox/fingerprint.js";
import { noteProblem } from "../../inbox/note.js";
import type { Outcome } from "../../inbox/outcome.js";
import type { Draft } from "../../inbox/use-reject.js";
import { useTrap } from "../../inbox/use-trap.js";
import { Band } from "./band.js";
import { DecideControl } from "./decide-control.js";
import { Fingerprint } from "./fingerprint.js";
import { NoteField, ReasonList } from "./reject-fields.js";

interface Props {
  view: UnitView;
  hash: string;
  draft: Draft;
  onDraft: (draft: Draft) => void;
  busy: boolean;
  error: Outcome | null;
  onClose: () => void;
  onConfirm: () => void;
}

function Head(props: { id: string; onClose: () => void }) {
  const { t } = useI18n();
  return (
    <header class="sheet__head">
      <h2 id="reject-title" class="sheet__title">
        {t("reject.title", { id: props.id })}
      </h2>
      <button type="button" class="btn btn--quiet" onClick={props.onClose}>
        {t("reject.close")}
      </button>
    </header>
  );
}

/** The fingerprint and «Hold to reject», off until the desk would take it. */
function Foot(p: Props & { off: boolean }) {
  const { t } = useI18n();
  const [progress, setProgress] = useState(0);
  return (
    <footer class="sheet__foot">
      <Fingerprint hash={p.hash} tone="red"
        inked={p.busy ? TICKS : Math.floor(progress * TICKS)} />
      {p.draft.reason === null && <p class="sheet__hint">{t("reject.pick")}</p>}
      <DecideControl key={p.hash} verb="reject" id={p.view.id}
        disabled={p.off}
        onProgress={setProgress} onConfirm={p.onConfirm} />
    </footer>
  );
}

export function RejectSheet(p: Props) {
  const root = useRef<HTMLDivElement>(null);
  useTrap(root, p.onClose);
  const { reason, note } = p.draft;
  const problem = noteProblem(note);
  const off = reason === null || problem !== null || p.busy;
  return (
    <div ref={root} class="sheet" role="dialog" aria-modal="true"
      aria-labelledby="reject-title">
      <Head id={p.view.id} onClose={p.onClose} />
      {p.error && <Band outcome={p.error} onRetry={p.onConfirm} />}
      <ReasonList value={reason}
        onChange={(r) => p.onDraft({ reason: r, note })} />
      <NoteField value={note} problem={problem}
        onInput={(n) => p.onDraft({ reason, note: n })} />
      <Foot {...p} off={off} />
    </div>
  );
}
