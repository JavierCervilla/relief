/**
 * The list a person decides from (brief RELE-37 §5.3): a listbox the
 * arrows, J and K move through, with what is open as its active option.
 * The titles are an agent's text; the list's header says so once, and what
 * opens names the author.
 */

import type { ComponentChildren } from "preact";

import { step } from "../inbox/queue.js";

const SKELETON_ROWS = 5;
const optionId = (id: string) => `row-${id}`;

interface Item {
  id: string;
}

interface Props<T extends Item> {
  /** Null until the first answer. */
  items: readonly T[] | null;
  open: string | null;
  label: string;
  busy: boolean;
  /** `replace`: a move with the keys, not a new place to go back from. */
  onOpen: (id: string, replace: boolean) => void;
  row: (item: T) => ComponentChildren;
}

/** The focus stays on the list; the row it moves to comes into view. */
function keyDown<T extends Item>({ items, open, onOpen }: Props<T>) {
  return (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const next = step(items ?? [], open, e.key);
    if (next === null) return;
    e.preventDefault();
    onOpen(next, true);
    document.getElementById(optionId(next))
      ?.scrollIntoView({ block: "nearest" });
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

export function ListBox<T extends Item>(props: Props<T>) {
  const { items, open, label, busy, onOpen, row } = props;
  const onClick = (e: MouseEvent) => {
    const at = (e.target as Element).closest<HTMLElement>("[data-id]");
    if (at?.dataset.id !== undefined) onOpen(at.dataset.id, false);
  };
  const active = items?.find((item) => item.id === open);
  return (
    <div class="unit-list" role="listbox" tabIndex={0} aria-label={label}
      aria-busy={busy} onClick={onClick} onKeyDown={keyDown(props)}
      aria-activedescendant={active && optionId(active.id)}>
      {items === null && busy ? <Skeleton /> : items?.map((item) => (
        <div key={item.id} id={optionId(item.id)} role="option"
          class="unit-row" data-id={item.id} aria-selected={item.id === open}>
          {row(item)}
        </div>
      ))}
    </div>
  );
}
