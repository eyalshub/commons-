// @ts-check
// The sidebar's model: Chat on top, then the Commons sections. Adding a page means an entry here (and in PAGES in app.js).
import { link } from "./url.js";
import { t } from "./i18n.js";

/** @type {{ id: string, label: string, pages: string[] }[]} */
export const SECTIONS = [
  { id: "dashboard", label: "section.dashboard", pages: ["overview", "inbox"] },
  { id: "conversations", label: "section.conversations", pages: ["conversations"] },
  { id: "routing", label: "section.routing", pages: ["routing"] },
  { id: "models", label: "section.models", pages: ["models"] },
  { id: "memory", label: "section.memory", pages: ["memories", "reflection"] },
  { id: "cost", label: "section.cost", pages: ["cost"] },
  { id: "quality", label: "section.quality", pages: ["errors", "annotations", "compare"] },
  { id: "tools", label: "section.tools", pages: ["tools"] },
  { id: "settings", label: "section.settings", pages: ["settings"] },
];

/** Page key → string-table key. @type {Record<string, string>} */
export const PAGE_TITLES = Object.fromEntries(["chat", "overview", "inbox", "conversations", "memories", "reflection", "cost", "routing", "models", "errors", "tools", "compare", "annotations", "settings"].map((k) => [k, `page.${k}`]));

/** @param {string} current the page key of the route */
export function sidebarModel(current) {
  return {
    chat: { href: link("chat"), current: current === "chat" },
    sections: SECTIONS.map((s) => ({
      id: s.id,
      label: t(s.label),
      items: s.pages.map((key) => ({ key, label: t(PAGE_TITLES[key] ?? key), href: link(key), current: key === current })),
    })),
  };
}
