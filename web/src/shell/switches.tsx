/** Choices of two or three, one pressed: the language and the appearance. */

import { useState } from "preact/hooks";

import { useI18n } from "../i18n/context.js";
import type { Lang, MessageKey } from "../i18n/i18n.js";
import {
  applyTheme,
  saveTheme,
  storedTheme,
  THEMES,
  type Theme,
} from "../theme/theme.js";

const LANGS: readonly Lang[] = ["en", "es"];

/** EN | ES; the choice is remembered. */
export function LangSwitch() {
  const { lang, setLang, t } = useI18n();
  return (
    <div class="segmented" role="group" aria-label={t("lang.label")}>
      {LANGS.map((l) => (
        <button key={l} type="button" lang={l} aria-pressed={l === lang}
          onClick={() => setLang(l)}>
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}

/** Dark, light or the system's; the choice is remembered. */
export function ThemeSwitch() {
  const { t } = useI18n();
  const [theme, setTheme] = useState(() => storedTheme(localStorage));
  const pick = (next: Theme) => {
    saveTheme(localStorage, next);
    applyTheme(document.documentElement, next);
    setTheme(next);
  };
  return (
    <div class="segmented" role="group" aria-label={t("theme.label")}>
      {THEMES.map((name) => {
        const key: MessageKey = `theme.${name}`;
        return (
          <button key={name} type="button" aria-pressed={name === theme}
            onClick={() => pick(name)}>
            {t(key)}
          </button>
        );
      })}
    </div>
  );
}
