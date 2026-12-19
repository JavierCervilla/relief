import { describe, expect, it } from "vitest";

import { translate } from "../i18n/i18n.js";
import { adversaryFact } from "./adversary.js";

const say = (lang: "en" | "es", a: Parameters<typeof adversaryFact>[0]) => {
  const { key, vars } = adversaryFact(a);
  return translate(lang, key, vars);
};

describe("the adversary's fact", () => {
  it("a chore says the pass does not run", () => {
    const chore = { required: false, timebox_min: 0 } as const;
    expect(say("es", chore)).toBe("No se hace");
    expect(say("en", chore)).toBe("Not run");
  });

  it("any other unit gives its minutes", () => {
    const fix = { required: true, timebox_min: 30 } as const;
    expect(say("es", fix)).toBe("30 min");
  });
});
