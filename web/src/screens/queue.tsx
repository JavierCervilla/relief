import { useI18n } from "../i18n/context.js";
import { countOf, type Section, type Tally } from "../shell/sections.js";

/**
 * A section of the shell before its screen exists (B3-B7): its title, how
 * many units wait in it by the desk's inbox, and nothing made up.
 */
export function QueueScreen(props: { section: Section; tally: Tally }) {
  const { t } = useI18n();
  const count = countOf(props.section, props.tally);
  return (
    <>
      <header class="main__head">
        <h1 class="title-l">{t(props.section.name)}</h1>
      </header>
      <p class="empty">
        {count !== null && count > 0
          ? t("queue.waiting", { count })
          : count === 0 && t("queue.none")}{" "}
        {t("queue.later")}
      </p>
    </>
  );
}
