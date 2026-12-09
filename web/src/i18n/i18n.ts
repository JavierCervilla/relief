/**
 * The two languages of the web (RELE-41): English by default, Spanish on
 * request. The choice is kept in the browser's storage, and only a known
 * language is ever read back from it.
 */

import { en, type MessageKey } from "./en.js";
import { es } from "./es.js";

export type Lang = "en" | "es";
export type { MessageKey };

export const LANG_KEY = "relevo.lang";
const CATALOGS: Readonly<Record<Lang, Readonly<Record<MessageKey, string>>>> =
  { en, es };

/** The text of `key` in `lang`, with each `{name}` filled from `vars`. */
export function translate(
  lang: Lang,
  key: MessageKey,
  vars: Readonly<Record<string, string | number>> = {},
): string {
  return CATALOGS[lang][key].replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in vars ? String(vars[name]) : whole,
  );
}

/** The language the person chose before, or English. */
export function storedLang(storage: Pick<Storage, "getItem">): Lang {
  const value = storage.getItem(LANG_KEY);
  return value === "es" ? "es" : "en";
}

/**
 * The language a link asks for (`?lang=es`, from the Spanish public page),
 * remembered as the person's choice; else the one stored before.
 */
export function chosenLang(
  search: string,
  storage: Pick<Storage, "getItem" | "setItem">,
): Lang {
  const asked = new URLSearchParams(search).get("lang");
  if (asked !== "en" && asked !== "es") return storedLang(storage);
  saveLang(storage, asked);
  return asked;
}

export function saveLang(
  storage: Pick<Storage, "setItem">,
  lang: Lang,
): void {
  storage.setItem(LANG_KEY, lang);
}
