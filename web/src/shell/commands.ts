/** What the command menu offers in the shell: the sections, the language
 * and signing out. The queue screens add theirs later. */

import type { I18n } from "../i18n/context.js";
import { navigate } from "../router.js";
import { SECTIONS } from "./sections.js";

export interface Command {
  id: string;
  label: string;
  run: () => void;
}

export function shellCommands(i18n: I18n, signOut: () => void): Command[] {
  const { t, lang, setLang } = i18n;
  const go = SECTIONS.map((s) => ({
    id: `go:${s.path}`,
    label: t("palette.go", { name: t(s.name) }),
    run: () => navigate(s.path),
  }));
  const other = lang === "en" ? "es" : "en";
  return [
    ...go,
    { id: "lang", label: t("palette.lang"), run: () => setLang(other) },
    { id: "signout", label: t("session.signOut"), run: signOut },
  ];
}

/** The commands whose label holds every word typed, in any case. */
export function matching(commands: Command[], query: string): Command[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return commands.filter((c) =>
    words.every((w) => c.label.toLowerCase().includes(w)),
  );
}

/** The option the arrows move to, or null for any other key. */
export function moveKey(
  key: string,
  active: number,
  size: number,
): number | null {
  if (key === "ArrowDown") return Math.min(active + 1, size - 1);
  if (key === "ArrowUp") return Math.max(active - 1, 0);
  return null;
}
