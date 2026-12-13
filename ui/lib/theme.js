// @ts-check
// The colour theme: "system" follows the OS; "light" and "dark" set data-theme on <html> (css/tokens.css).
export const THEMES = ["system", "light", "dark"];
const KEY = "commons.theme";

/** @param {string} t */
export function nextTheme(t) {
  const i = THEMES.indexOf(t);
  return i < 0 ? "system" : /** @type {string} */ (THEMES[(i + 1) % THEMES.length]);
}

/** @param {string} t */
export function applyTheme(t) {
  if (typeof document === "undefined") return;
  if (t === "light" || t === "dark") document.documentElement.dataset.theme = t;
  else delete document.documentElement.dataset.theme;
  try { localStorage.setItem(KEY, THEMES.includes(t) ? t : "system"); } catch { /* storage blocked: the theme lasts for this page */ }
}

export function savedTheme() {
  try {
    const t = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
    return t && THEMES.includes(t) ? t : "system";
  } catch { return "system"; }
}
