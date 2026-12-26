/** A link to a section of the web: a plain click stays on the page. */

import type { ComponentChildren } from "preact";

import { navigate, plainClick } from "../router.js";

interface Props {
  href: string;
  class: string;
  current?: boolean;
  children: ComponentChildren;
}

export function SectionLink({ href, current, children, ...rest }: Props) {
  const go = (event: MouseEvent) => {
    if (!plainClick(event)) return;
    event.preventDefault();
    navigate(href);
  };
  return (
    <a {...rest} href={href} onClick={go}
      aria-current={current === true ? "page" : undefined}>
      {children}
    </a>
  );
}
