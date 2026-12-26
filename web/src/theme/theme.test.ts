import { describe, expect, it } from "vitest";

import { saveTheme, storedTheme, THEME_KEY } from "./theme.js";

const holding = (value: string | null) => ({ getItem: () => value });

describe("the page's appearance", () => {
  it("is dark until the person chooses another", () => {
    expect(storedTheme(holding(null))).toBe("dark");
  });

  it("reads back light and system, and nothing it does not know", () => {
    expect(storedTheme(holding("light"))).toBe("light");
    expect(storedTheme(holding("system"))).toBe("system");
    expect(storedTheme(holding("sepia"))).toBe("dark");
  });

  it("remembers the choice under its own key", () => {
    const kept: string[][] = [];
    saveTheme({ setItem: (k, v) => void kept.push([k, v]) }, "light");
    expect(kept).toEqual([[THEME_KEY, "light"]]);
  });
});
