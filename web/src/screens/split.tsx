/**
 * A list and what is open in it: side by side on a wide screen, one at a
 * time on a phone, where what opens slides in over the list.
 */

import type { ComponentChildren } from "preact";

import { useI18n } from "../i18n/context.js";
import { useNarrow } from "../inbox/use-media.js";
import { Layer } from "./layer.js";

interface HeadProps {
  title: string;
  lead: string;
}

function Head({ title, lead }: HeadProps) {
  return (
    <header class="head">
      <h1 class="title-l">{title}</h1>
      <p class="head__lead">{lead}</p>
    </header>
  );
}

interface Props extends HeadProps {
  /** The list, under its header. */
  list: ComponentChildren;
  /** What is open, or null. */
  detail: ComponentChildren;
  /** «2 of 5». */
  where: string | undefined;
  onBack: () => void;
}

export function Split({ list, detail, where, onBack, ...head }: Props) {
  const { t } = useI18n();
  const narrow = useNarrow();
  const pushed = narrow && detail !== null;
  return (
    <div class="split">
      <section class="split__list" data-under="">
        <Head {...head} />
        {list}
        <p class="split__hint">{t("list.keys")}</p>
      </section>
      <Layer pushed={pushed} back={head.title} where={where} onBack={onBack}>
        {detail}
      </Layer>
    </div>
  );
}

/** «2 of 5», or nothing when `id` is not in the list. */
export function useWhere(
  items: readonly { id: string }[] | null,
  id: string | null,
): string | undefined {
  const { t } = useI18n();
  const at = items?.findIndex((item) => item.id === id) ?? -1;
  if (items === null || at < 0) return undefined;
  return t("list.where", { n: at + 1, total: items.length });
}

/** What the last decision did: said aloud, and shown for a few seconds. */
export function Toast({ text }: { text: string }) {
  return (
    <p class="inbox__live" role="status">
      {text !== "" && <span key={text} class="toast">{text}</span>}
    </p>
  );
}
