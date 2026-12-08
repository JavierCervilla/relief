import type { Inbox } from "../api/client.js";
import { useI18n } from "../i18n/context.js";
import { navigate, plainClick } from "../router.js";
import { SECTIONS, type Section } from "./sections.js";

interface ItemProps {
  section: Section;
  current: boolean;
  inbox: Inbox | null;
}

function NavItem({ section, current, inbox }: ItemProps) {
  const { t } = useI18n();
  const count = inbox === null ? null : section.count(inbox);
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

export function Nav(props: { path: string; inbox: Inbox | null }) {
  const { t } = useI18n();
  return (
    <nav aria-label={t("nav.label")}>
      {SECTIONS.map((s) => (
        <NavItem
          key={s.path}
          section={s}
          current={s.path === props.path}
          inbox={props.inbox}
        />
      ))}
    </nav>
  );
}
