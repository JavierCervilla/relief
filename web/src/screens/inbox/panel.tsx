/**
 * The open unit: the reading and the facts, what changed when it changed,
 * and the bar to decide with the reject sheet. While the next unit loads
 * the last one stays, dimmed (brief RELE-37 §5.3).
 */

import type { ComponentChildren } from "preact";

import type { UnitView } from "../../api/units.js";
import { useI18n } from "../../i18n/context.js";
import type { Change } from "../../inbox/changed.js";
import type { useDecision } from "../../inbox/use-decision.js";
import { useReject } from "../../inbox/use-reject.js";
import type { OpenUnit } from "../../inbox/use-unit.js";
import { ActionBar } from "./action-bar.js";
import { Band, Changes } from "./band.js";
import { Facts } from "./facts.js";
import { RejectSheet } from "./reject-sheet.js";
import { Review } from "./review.js";

export type Decision = ReturnType<typeof useDecision>;

interface Props {
  open: string;
  unit: OpenUnit;
  decision: Decision;
  /** What the desk answered to the last decision, over the reading. */
  answer: ComponentChildren;
}

function Body(props: { view: UnitView; changes: Change[]; stale: boolean }) {
  const { t } = useI18n();
  const { view, changes } = props;
  return (
    <>
      {props.stale && <Changes changes={changes} />}
      {view.state !== "proposed" && (
        <p class="band band--notice" role="status">
          {t("inbox.notProposed", { id: view.id, state: view.state })}
        </p>
      )}
      <div class="panel__body">
        <Review view={view} changes={changes} />
        <Facts view={view} changes={changes} />
      </div>
    </>
  );
}

function Decide({ view, decision, ready }: {
  view: UnitView; decision: Decision; ready: boolean;
}) {
  const reject = useReject(decision.send);
  const hash = view.approval_hash;
  if (view.state !== "proposed" || hash === undefined) return null;
  return (
    <>
      <ActionBar view={view} hash={hash} busy={decision.busy}
        disabled={!ready} onReject={() => reject.setOpen(true)}
        onApprove={() => void decision.send({ kind: "publish" })} />
      {reject.open && (
        <RejectSheet view={view} hash={hash} draft={reject.draft}
          onDraft={reject.setDraft} busy={decision.busy || !ready}
          error={reject.error} onClose={() => reject.setOpen(false)}
          onConfirm={() => void reject.confirm()} />
      )}
    </>
  );
}

/** What changed since the person read it, when the desk said it did. */
function changesOf(view: UnitView, { changes, band }: Decision) {
  const known = changes?.id === view.id;
  const stale = known && band?.id === view.id &&
    band.value.effect === "reread";
  return { changes: known ? changes.value : [], stale };
}

/** The unit, or why it is not there yet. */
function Reading({ unit, decision }: Pick<Props, "unit" | "decision">) {
  const { t } = useI18n();
  const { view, failure, loading, reload } = unit;
  return (
    <>
      {failure !== null && (
        <Band outcome={failure} onRetry={() => void reload()} />
      )}
      {view === null && loading && (
        <p class="empty">{t("inbox.loading")}</p>
      )}
      {view !== null && <Body view={view} {...changesOf(view, decision)} />}
    </>
  );
}

export function Panel({ open, unit, decision, answer }: Props) {
  const view = unit.view;
  const loading = unit.loading || (view !== null && view.id !== open);
  return (
    <section class={loading ? "panel is-loading" : "panel"}
      aria-busy={loading}>
      <div class="panel__scroll">
        {answer}
        <Reading unit={unit} decision={decision} />
      </div>
      {view !== null && (
        <Decide view={view} decision={decision} ready={!loading} />
      )}
    </section>
  );
}
