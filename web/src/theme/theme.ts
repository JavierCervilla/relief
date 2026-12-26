/**
 * The page's appearance: dark unless the person chose light or to follow
 * their system. Kept in the browser's storage, and only a known value is
 * ever read back; `styles/tokens.css` turns it into colors.
 */

export type Theme = "dark" | "light" | "system";

export const THEME_KEY = "relevo.theme";
export const THEMES: readonly Theme[] = ["dark", "light", "system"];

/** The appearance chosen before, or dark. */
export function storedTheme(storage: Pick<Storage, "getItem">): Theme {
  const value = storage.getItem(THEME_KEY);
  return THEMES.find((theme) => theme === value) ?? "dark";
}

export function saveTheme(
  storage: Pick<Storage, "setItem">,
  theme: Theme,
): void {
  storage.setItem(THEME_KEY, theme);
}

export function applyTheme(root: HTMLElement, theme: Theme): void {
  root.dataset.theme = theme;
}
