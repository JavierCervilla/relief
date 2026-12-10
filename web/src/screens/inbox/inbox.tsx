/**
 * «Inbox» (RELE-44): the proposals, oldest first, and the open one to
 * publish or reject. `/inbox` opens the oldest; `/inbox/U-…` opens that
 * unit. The web decides nothing: the desk checks every decision again.
 */

import { useI18n } from "../../i18n/context.js";
import { nextAfter } from "../../inbox/queue.js";
import { inboxPath } from "../../inbox/route.js";
import { useDecision } from "../../inbox/use-decision.js";
import type { Outcome } from "../../inbox/outcome.js";
import { useQueue } from "../../inbox/use-queue.js";
import { useUnit } from "../../inbox/use-unit.js";
import { navigate } from "../../router.js";
import { Band } from "./band.js";
import { Panel } from "./panel.js";
import { UnitList } from "./unit-list.js";

interface Props {
  unitId: string | null;
  onExpired: () => void;
  /** A decision was written: the shell reads the counts again. */
  onDecided: () => void;
}

function useInbox({ unitId, onExpired, onDecided }: Props) {
  const queue = useQueue(onExpired);
  const open = unitId ?? queue.units?.[0]?.id ?? null;
  const unit = useUnit(open, onExpired);
  const onLeave = (id: string, here: boolean) => {
    const next = nextAfter(queue.units ?? [], id);
    queue.drop(id);
    onDecided();
    if (here) navigate(inboxPath(next), true);
  };
  const reread = unit.reload;
  const view = unit.view;
  const decision = useDecision({ view, open, reread, onLeave, onExpired });
  return { queue, open, unit, decision };
}

/** The title, and the live region that says what each decision did. */
function Head(props: { live: Outcome | null }) {
  const { t } = useI18n();
  const live = props.live;
  return (
    <header class="main__head">
      <h1 class="title-l">{t("nav.inbox")}</h1>
      <p class="inbox__live mono" role="status">
        {live === null ? "" : t(live.key, live.vars)}
      </p>
    </header>
  );
}

export function InboxScreen(props: Props) {
  const { t } = useI18n();
  const { queue, open, unit, decision } = useInbox(props);
  const band = decision.band;
  const empty = queue.units?.length === 0 && props.unitId === null;
  const shown = band !== null &&
    (band.id === open || band.value.effect === "leave");
  return (
    <>
      <Head live={decision.live} />
      {queue.failure && <Band outcome={queue.failure} onRetry={queue.reload} />}
      {shown && <Band outcome={band.value} onRetry={decision.retry} />}
      {empty ? <p class="empty">{t("inbox.empty")}</p> : (
        <div class="inbox">
          <UnitList units={queue.units} open={open} loading={queue.loading}
            onOpen={(id, replace) => navigate(inboxPath(id), replace)} />
          <Panel key={open} open={open} unit={unit} decision={decision} />
        </div>
      )}
    </>
  );
}
