/**
 * The open unit: the reading and the facts, what changed when it changed,
 * and the action bar with the reject sheet. While the next unit loads the
 * last one stays, dimmed (brief RELE-37 §5.3).
 */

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
  open: string | null;
  unit: OpenUnit;
  decision: Decision;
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
          onDraft={reject.setDraft} busy={decision.busy} error={reject.error}
          onClose={() => reject.setOpen(false)}
          onConfirm={() => void reject.confirm()} />
      )}
    </>
  );
}

export function Panel({ open, unit, decision }: Props) {
  const view = unit.view;
  const loading = unit.loading || (view !== null && view.id !== open);
  const changes = decision.changes;
  const band = decision.band;
  const known = view !== null && changes?.id === view.id;
  const stale = known && band?.id === view.id && band.value.effect === "reread";
  return (
    <section class={loading ? "panel is-loading" : "panel"}
      aria-busy={loading}>
      {unit.failure !== null && (
        <Band outcome={unit.failure} onRetry={() => void unit.reload()} />
      )}
      {view !== null && (
        <Body view={view} stale={stale}
          changes={changes?.id === view.id ? changes.value : []} />
      )}
      {view !== null && (
        <Decide view={view} decision={decision} ready={!loading} />
      )}
    </section>
  );
}
