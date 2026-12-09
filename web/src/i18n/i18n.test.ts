import { describe, expect, it } from "vitest";

import { en } from "./en.js";
import { es } from "./es.js";
import {
  chosenLang,
  LANG_KEY,
  saveLang,
  storedLang,
  translate,
} from "./i18n.js";

function memory(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => void map.delete(k),
    setItem: (k, v) => void map.set(k, v),
  };
}

describe("i18n", () => {
  it("both catalogs have the same keys, none of them empty", () => {
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort());
    for (const text of [...Object.values(en), ...Object.values(es)]) {
      expect(text.trim()).not.toBe("");
    }
  });

  it("every placeholder of a key is in both languages", () => {
    const names = (t: string) => [...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1]);
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect({ key, es: names(es[key]) }).toEqual({ key, es: names(en[key]) });
    }
  });

  it("fills placeholders and leaves an unknown one as written", () => {
    expect(translate("en", "queue.waiting", { count: 3 })).toBe("3 waiting.");
    expect(translate("es", "session.as", { handle: "ana" })).toBe(
      "Has entrado como ana",
    );
    expect(translate("en", "queue.waiting")).toBe("{count} waiting.");
  });

  it("English by default, and remembers the choice", () => {
    const storage = memory();
    expect(storedLang(storage)).toBe("en");
    saveLang(storage, "es");
    expect(storage.getItem(LANG_KEY)).toBe("es");
    expect(storedLang(storage)).toBe("es");
  });

  it("reads back only a known language", () => {
    const storage = memory();
    storage.setItem(LANG_KEY, "fr");
    expect(storedLang(storage)).toBe("en");
  });

  it("a link's ?lang wins and is remembered; anything else is ignored", () => {
    const storage = memory();
    expect(chosenLang("?lang=es", storage)).toBe("es");
    expect(storage.getItem(LANG_KEY)).toBe("es");
    expect(chosenLang("", storage)).toBe("es");
    expect(chosenLang("?lang=en&next=/inbox", storage)).toBe("en");
    expect(chosenLang("?lang=fr", storage)).toBe("en");
    expect(storage.getItem(LANG_KEY)).toBe("en");
  });
});
