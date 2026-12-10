/**
 * «Reject» (brief RELE-37 §5.5, fourth pass): a sheet with a reason the
 * proposer can use, a note, and «Hold to reject» in red ink. It keeps the
 * focus; Esc closes it and the focus goes back to «Reject».
 */

import { useRef, useState } from "preact/hooks";

import type { UnitView } from "../../api/units.js";
import { useI18n } from "../../i18n/context.js";
import { TICKS } from "../../inbox/fingerprint.js";
import type { RejectReason } from "../../inbox/reasons.js";
import { useTrap } from "../../inbox/use-trap.js";
import { DecideControl } from "./decide-control.js";
import { Fingerprint } from "./fingerprint.js";
import { NoteField, ReasonList } from "./reject-fields.js";

interface Props {
  view: UnitView;
  hash: string;
  onClose: () => void;
  onReject: (reason: RejectReason, note: string) => void;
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

export function RejectSheet({ view, hash, onClose, onReject }: Props) {
  const { t } = useI18n();
  const root = useRef<HTMLDivElement>(null);
  useTrap(root, onClose);
  const [reason, setReason] = useState<RejectReason | null>(null);
  const [note, setNote] = useState("");
  const [progress, setProgress] = useState(0);
  const confirm = () => reason !== null && onReject(reason, note);
  return (
    <div ref={root} class="sheet" role="dialog" aria-modal="true"
      aria-labelledby="reject-title">
      <Head id={view.id} onClose={onClose} />
      <ReasonList value={reason} onChange={setReason} />
      <NoteField value={note} onInput={setNote} />
      <footer class="sheet__foot">
        <Fingerprint hash={hash} tone="red"
          inked={Math.floor(progress * TICKS)} />
        {reason === null && <p class="sheet__hint">{t("reject.pick")}</p>}
        <DecideControl verb="reject" id={view.id} disabled={reason === null}
          onProgress={setProgress} onConfirm={confirm} />
      </footer>
    </div>
  );
}
