/**
 * «Inbox» (RELE-44): the proposals, oldest first, and the open one to
 * publish or reject. `/inbox/U-…` opens that unit; `/inbox` opens the
 * oldest beside the list, or on a phone just the list. The web decides
 * nothing: the desk checks every decision again.
 */

import { useI18n } from "../../i18n/context.js";
import { nextAfter } from "../../inbox/queue.js";
import { inboxPath } from "../../inbox/route.js";
import { useDecision } from "../../inbox/use-decision.js";
import { useNarrow } from "../../inbox/use-media.js";
import { useQueue } from "../../inbox/use-queue.js";
import { useUnit } from "../../inbox/use-unit.js";
import { navigate } from "../../router.js";
import { Page } from "../hub.js";
import { Split, Toast, useWhere } from "../split.js";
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
  const first = useNarrow() ? null : queue.units?.[0]?.id ?? null;
  const open = unitId ?? first;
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

type State = ReturnType<typeof useInbox>;

/** What the desk answered to the last decision, where the person is. */
function Answer({ open, decision }: Pick<State, "open" | "decision">) {
  const band = decision.band;
  const shown = band !== null &&
    (band.id === open || band.value.effect === "leave");
  return shown ? <Band outcome={band.value} onRetry={decision.retry} /> : null;
}

function Units({ s }: { s: State }) {
  const { t } = useI18n();
  const { queue, open, unit, decision } = s;
  const where = useWhere(queue.units, open);
  const answer = <Answer open={open} decision={decision} />;
  const list = (
    <>
      {queue.failure && <Band outcome={queue.failure} onRetry={queue.reload} />}
      {open === null && answer}
      <UnitList units={queue.units} open={open} loading={queue.loading}
        onOpen={(id, replace) => navigate(inboxPath(id), replace)} />
    </>
  );
  return (
    <Split title={t("nav.inbox")} lead={t("inbox.lead")} list={list}
      where={where} onBack={() => navigate("/inbox", true)}
      detail={open === null ? null : (
        <Panel key={open} open={open} unit={unit} decision={decision}
          answer={answer} />
      )} />
  );
}

export function InboxScreen(props: Props) {
  const { t } = useI18n();
  const s = useInbox(props);
  const live = s.decision.live;
  const empty = s.queue.units?.length === 0 && props.unitId === null;
  return (
    <>
      <Toast text={live === null ? "" : t(live.key, live.vars)} />
      {empty ? (
        <Page title={t("nav.inbox")}>
          <Answer {...s} />
          <div class="empty empty--done">
            <p class="empty__title">{t("inbox.empty")}</p>
            <p>{t("inbox.emptyLead")}</p>
          </div>
        </Page>
      ) : <Units s={s} />}
    </>
  );
}
