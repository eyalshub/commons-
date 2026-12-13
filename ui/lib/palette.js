// @ts-check
// The command palette's items: New chat, the pages, the models. Pure, so node tests it.
import { link } from "./url.js";
import { t } from "./i18n.js";

/** @typedef {{ id: string, label: string, hint: string, href?: string, action?: string }} PaletteItem */

export const PALETTE_MAX = 20;

/**
 * Items matching `query` (case-insensitive on the label): label-prefix matches first, then substring matches, each in source order; at most 20. An empty query lists New chat, then the pages.
 * @param {string} query
 * @param {{ pages: { key: string, label: string }[], models: string[] }} sources
 * @returns {PaletteItem[]}
 */
export function paletteItems(query, sources) {
  /** @type {PaletteItem[]} */
  const all = [
    { id: "new", label: t("nav.newChat"), hint: t("palette.hintChat"), href: link("chat", null, { new: "1" }) },
    ...sources.pages.map((p) => ({ id: `page:${p.key}`, label: p.label, hint: t("palette.hintPage"), href: link(p.key) })),
    ...sources.models.map((m) => ({ id: `model:${m}`, label: m, hint: t("palette.hintModel"), action: `model:${m}` })),
  ];
  const q = query.trim().toLowerCase();
  if (!q) return all.filter((i) => !i.action).slice(0, PALETTE_MAX);
  const lower = (/** @type {PaletteItem} */ i) => i.label.toLowerCase();
  const prefix = all.filter((i) => lower(i).startsWith(q));
  const inside = all.filter((i) => !lower(i).startsWith(q) && lower(i).includes(q));
  return [...prefix, ...inside].slice(0, PALETTE_MAX);
}
