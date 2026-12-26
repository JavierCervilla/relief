/**
 * The command menu (Cmd K or Ctrl K): a native modal dialog, so the focus
 * is trapped and returned and Esc closes it without any code of ours.
 */

import { useEffect, useRef, useState } from "preact/hooks";

import { useI18n } from "../i18n/context.js";
import { matching, moveKey, type Command } from "./commands.js";
import { Icon } from "./icons.js";

function useShortcut(open: () => void): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (!mod || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      open();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
}

function Trigger(props: { open: () => void }) {
  const { t } = useI18n();
  return (
    <button type="button" class="finder" onClick={props.open}
      aria-label={t("palette.label")}>
      <Icon name="find" size={18} />
      <span class="finder__text">{t("palette.open")}</span>
      <span class="finder__key" aria-hidden="true">{"\u2318K"}</span>
    </button>
  );
}

interface ListProps {
  shown: Command[];
  active: number;
  pick: (c: Command) => void;
}

function CommandList({ shown, active, pick }: ListProps) {
  const { t } = useI18n();
  if (shown.length === 0) return <p class="palette__empty">{t("palette.empty")}</p>;
  return (
    <ul class="palette__list" role="listbox" id="palette-list">
      {shown.map((c, i) => (
        <li key={c.id} role="presentation">
          <button
            type="button"
            role="option"
            id={`cmd-${c.id}`}
            class="palette__item"
            aria-selected={i === active}
            onClick={() => pick(c)}
          >
            {c.label}
          </button>
        </li>
      ))}
    </ul>
  );
}

function usePalette(commands: Command[]) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const shown = matching(commands, query);
  const open = useRef(() => dialog.current?.showModal()).current;
  useShortcut(open);
  const pick = (c: Command) => {
    dialog.current?.close();
    setQuery("");
    c.run();
  };
  const onKey = (event: KeyboardEvent) => {
    const moved = moveKey(event.key, active, shown.length);
    if (moved !== null) setActive(moved);
    const chosen = shown[active];
    if (event.key === "Enter" && chosen !== undefined) pick(chosen);
  };
  const type = (value: string) => {
    setQuery(value);
    setActive(0);
  };
  return { dialog, query, active, shown, open, pick, onKey, type };
}

export function Palette(props: { commands: Command[] }) {
  const { t } = useI18n();
  const p = usePalette(props.commands);
  const current = p.shown[p.active];
  return (
    <>
      <Trigger open={p.open} />
      <dialog ref={p.dialog} class="palette" aria-label={t("palette.label")}>
        <input
          class="palette__input"
          role="combobox"
          aria-label={t("palette.input")}
          aria-expanded="true"
          aria-controls="palette-list"
          aria-activedescendant={current && `cmd-${current.id}`}
          placeholder={t("palette.placeholder")}
          value={p.query}
          onInput={(e) => p.type(e.currentTarget.value)}
          onKeyDown={p.onKey}
        />
        <CommandList shown={p.shown} active={p.active} pick={p.pick} />
      </dialog>
    </>
  );
}
