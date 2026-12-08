import { useI18n } from "../i18n/context.js";
import type { Lang } from "../i18n/i18n.js";

const LANGS: readonly Lang[] = ["en", "es"];

/** EN | ES, in the header; the choice is remembered. */
export function LangSwitch() {
  const { lang, setLang, t } = useI18n();
  return (
    <div class="lang-switch" role="group" aria-label={t("lang.label")}>
      {LANGS.map((l) => (
        <button
          key={l}
          type="button"
          lang={l}
          aria-pressed={l === lang}
          onClick={() => setLang(l)}
        >
          {l.toUpperCase()}
        </button>
      ))}
    </div>
  );
}
