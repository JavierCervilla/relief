/**
 * The requests of one state, newest first (RELE-71): a listbox the arrows
 * move through, as the inbox's. The title is an agent's text, fenced by
 * its look; the open request's panel names the author.
 */

import type { FeatureRequest } from "../../api/feature-requests.js";
import { useI18n } from "../../i18n/context.js";
import type { MessageKey } from "../../i18n/i18n.js";
import { ageOf } from "../../inbox/age.js";
import { step } from "../../inbox/queue.js";

const SKELETON_ROWS = 4;
const optionId = (id: string) => `fr-${id}`;

type Open = (id: string) => void;

interface Props {
  shown: FeatureRequest[] | null;
  open: string | null;
  label: string;
  onOpen: Open;
}

/** «3 h ago» for an open request; «accepted 2 min ago» for a marked one. */
function When(props: { request: FeatureRequest; now: number }) {
  const { t } = useI18n();
  const { request } = props;
  const at = request.decision?.at ?? request.created_at;
  const age = ageOf(at, props.now);
  const text = t(age.key, age.vars);
  if (request.state === "open") return <span>{text}</span>;
  const key: MessageKey = `requests.row.${request.state}`;
  return <span>{t(key, { age: text })}</span>;
}

function Row(props: { request: FeatureRequest; open: boolean }) {
  const { request } = props;
  return (
    <div id={optionId(request.id)} role="option" aria-selected={props.open}
      class="unit-row" data-id={request.id}>
      <span class="unit-row__id mono">{request.id}</span>
      <span class="unit-row__summary fence-line">{request.title}</span>
      <span class="unit-row__meta">
        <span class="mono">{request.scope}</span>
        <span>{request.handle}</span>
        <When request={request} now={Date.now()} />
      </span>
    </div>
  );
}

function keyDown(list: FeatureRequest[], open: string | null, onOpen: Open) {
  return (e: KeyboardEvent) => {
    const next = step(list, open, e.key);
    if (next === null) return;
    e.preventDefault();
    onOpen(next);
    document.getElementById(optionId(next))
      ?.scrollIntoView({ block: "nearest" });
  };
}

export function RequestList({ shown, open, label, onOpen }: Props) {
  const list = shown ?? [];
  const onClick = (e: MouseEvent) => {
    const row = (e.target as Element).closest<HTMLElement>("[data-id]");
    if (row?.dataset.id !== undefined) onOpen(row.dataset.id);
  };
  const active = list.find((r) => r.id === open);
  return (
    <div class="unit-list" role="listbox" tabIndex={0} aria-label={label}
      aria-busy={shown === null} onClick={onClick}
      aria-activedescendant={active && optionId(active.id)}
      onKeyDown={keyDown(list, open, onOpen)}>
      {shown === null
        ? Array.from({ length: SKELETON_ROWS }, (_, i) => (
          <div key={i} class="unit-row unit-row--skeleton" aria-hidden="true" />
        ))
        : list.map((r) => <Row key={r.id} request={r} open={r.id === open} />)}
    </div>
  );
}
