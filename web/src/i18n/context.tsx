/** The page's language, shared by every component, and remembered. */

import { createContext, type ComponentChildren } from "preact";
import { useContext, useMemo, useState } from "preact/hooks";

import {
  chosenLang,
  saveLang,
  translate,
  type Lang,
  type MessageKey,
} from "./i18n.js";

type Vars = Readonly<Record<string, string | number>>;

export interface I18n {
  lang: Lang;
  setLang: (lang: Lang) => void;
  t: (key: MessageKey, vars?: Vars) => string;
}

const I18nContext = createContext<I18n | null>(null);

export function I18nProvider(props: { children: ComponentChildren }) {
  const [lang, setState] = useState<Lang>(() =>
    chosenLang(location.search, localStorage),
  );
  const value = useMemo<I18n>(() => {
    document.documentElement.lang = lang;
    const setLang = (next: Lang) => {
      saveLang(localStorage, next);
      setState(next);
    };
    const t = (key: MessageKey, vars?: Vars) => translate(lang, key, vars);
    return { lang, setLang, t };
  }, [lang]);
  return (
    <I18nContext.Provider value={value}>{props.children}</I18nContext.Provider>
  );
}

export function useI18n(): I18n {
  const value = useContext(I18nContext);
  if (value === null) throw new Error("useI18n outside I18nProvider");
  return value;
}
