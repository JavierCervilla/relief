import { describe, expect, it } from "vitest";

import type { I18n } from "../i18n/context.js";
import { translate } from "../i18n/i18n.js";
import { shellCommands } from "./commands.js";

const i18n: I18n = {
  lang: "es",
  setLang: () => undefined,
  t: (key, vars) => translate("es", key, vars),
};

describe("the command menu's sections", () => {
  it("goes to every section, «Peticiones» after «Bandeja»",
    () => {
      const go = shellCommands(i18n, () => undefined)
        .filter((c) => c.id.startsWith("go:"));
      expect(go.map((c) => c.id)).toEqual([
        "go:/inbox", "go:/requests", "go:/review", "go:/disputes", "go:/ledger",
        "go:/tokens",
      ]);
      expect(go[1]?.label).toBe("Ir a Peticiones");
      expect(go[5]?.label).toBe("Ir a Tokens");
    });
});
