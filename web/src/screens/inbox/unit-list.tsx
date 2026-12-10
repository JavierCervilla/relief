/**
 * The proposals, oldest first (brief RELE-37 §5.3): a listbox the arrows
 * move through, with the open unit as its active option. The summary is a
 * proposer's text, fenced; a listbox option cannot hold a group, so here
 * the fence is the look and the open unit's panel names the author.
 */

import type { UnitSummary } from "../../api/units.js";
import { useI18n } from "../../i18n/context.js";
import { ageOf, utcMinute } from "../../inbox/age.js";
import { step } from "../../inbox/queue.js";

const SKELETON_ROWS = 6;
const optionId = (id: string) => `unit-${id}`;

type Open = (id: string, replace: boolean) => void;

interface Props {
  units: UnitSummary[] | null;
  open: string | null;
  loading: boolean;
  onOpen: Open;
}

function Row(props: { unit: UnitSummary; open: boolean; now: number }) {
  const { t } = useI18n();
  const { unit } = props;
  const age = ageOf(unit.proposed_at, props.now);
  return (
    <div id={optionId(unit.id)} role="option" aria-selected={props.open}
      class="unit-row" data-id={unit.id}>
      <span class="unit-row__id mono">{unit.id}</span>
      <span class="unit-row__summary fence-line">{unit.summary}</span>
      <span class="unit-row__meta">
        <span class="mono">{unit.level}</span>
        <span>{t(age.key, age.vars)}</span>
        <time class="mono" dateTime={unit.proposed_at}>
          {utcMinute(unit.proposed_at)}
        </time>
      </span>
    </div>
  );
}

/**
 * The arrows, Home and End move the selection and bring its row into view;
 * the focus stays on the list.
 */
function keyDown(list: UnitSummary[], open: string | null, onOpen: Open) {
  return (e: KeyboardEvent) => {
    const next = step(list, open, e.key);
    if (next === null) return;
    e.preventDefault();
    onOpen(next, true);
    const row = document.getElementById(optionId(next));
    row?.scrollIntoView({ block: "nearest" });
  };
}

function Skeleton() {
  return (
    <>
      {Array.from({ length: SKELETON_ROWS }, (_, i) => (
        <div key={i} class="unit-row unit-row--skeleton" aria-hidden="true" />
      ))}
    </>
  );
}

export function UnitList({ units, open, loading, onOpen }: Props) {
  const { t } = useI18n();
  const list = units ?? [];
  const onKeyDown = keyDown(list, open, onOpen);
  const onClick = (e: MouseEvent) => {
    const row = (e.target as Element).closest<HTMLElement>("[data-id]");
    if (row?.dataset.id !== undefined) onOpen(row.dataset.id, false);
  };
  const active = list.find((u) => u.id === open);
  return (
    <div class="unit-list" role="listbox" tabIndex={0}
      aria-label={t("inbox.list")} aria-busy={loading}
      aria-activedescendant={active && optionId(active.id)}
      onKeyDown={onKeyDown} onClick={onClick}>
      {units === null && loading ? <Skeleton /> : list.map((u) => (
        <Row key={u.id} unit={u} open={u.id === open} now={Date.now()} />
      ))}
    </div>
  );
}
