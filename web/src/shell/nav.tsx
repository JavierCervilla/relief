import { useI18n } from "../i18n/context.js";
import { navigate, plainClick } from "../router.js";
import { countOf, SECTIONS, type Section, type Tally } from "./sections.js";

interface ItemProps {
  section: Section;
  current: boolean;
  tally: Tally;
}

function NavItem({ section, current, tally }: ItemProps) {
  const { t } = useI18n();
  const count = countOf(section, tally);
  const go = (event: MouseEvent) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    navigate(section.path);
  };
  return (
    <a
      class="nav-item"
      href={section.path}
      aria-current={current ? "page" : undefined}
      onClick={go}
    >
      <span class="nav-item__name">{t(section.name)}</span>
      {count !== null && <span class="count">{count}</span>}
    </a>
  );
}

export function Nav(props: { path: string; tally: Tally }) {
  const { t } = useI18n();
  return (
    <nav aria-label={t("nav.label")}>
      {SECTIONS.map((s) => (
        <NavItem
          key={s.path}
          section={s}
          current={s.path === props.path}
          tally={props.tally}
        />
      ))}
    </nav>
  );
}
