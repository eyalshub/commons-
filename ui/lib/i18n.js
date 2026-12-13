// @ts-check
// The string table: every label the shell shows goes through t(). English only for now; a second language is a second table.
/** @type {Record<string, string>} */
export const EN = {
  "app.brand": "Commons",
  "app.skip": "Skip to content",
  "app.notFound": "Not found",
  "app.notFoundBody": "No page \"{page}\". Pick one on the left.",
  "alert.title": "Memory pipeline",
  "alert.see": "See Overview",
  "nav.label": "Pages",
  "nav.newChat": "New chat",
  "nav.chat": "Chat",
  "nav.collapse": "Collapse the menu",
  "nav.expand": "Expand the menu",
  "nav.menu": "Menu",
  "nav.close": "Close the menu",
  "nav.tz": "Times and days are shown in this zone",
  "theme.button": "Theme: {theme}",
  "theme.system": "System",
  "theme.light": "Light",
  "theme.dark": "Dark",
  "section.dashboard": "Dashboard",
  "section.conversations": "Conversations",
  "section.routing": "Routing",
  "section.models": "Models",
  "section.memory": "Memory",
  "section.cost": "Cost",
  "section.quality": "Quality",
  "section.tools": "Tools",
  "section.settings": "Settings",
  "page.chat": "Chat",
  "page.overview": "Overview",
  "page.inbox": "Inbox",
  "page.conversations": "Conversations",
  "page.memories": "Memory",
  "page.reflection": "Reflection",
  "page.cost": "Cost",
  "page.routing": "Routing",
  "page.models": "Models",
  "page.errors": "Errors",
  "page.tools": "Tools",
  "page.compare": "Compare",
  "page.annotations": "Annotations & eval",
  "page.settings": "Settings",
  "chat.soon": "Chat arrives soon.",
};

/** The text for a key, `{name}` filled from vars. A missing key returns itself, so a gap shows. @param {string} key @param {Record<string, string | number>} [vars] */
export function t(key, vars) {
  const s = EN[key] ?? key;
  return vars ? s.replace(/\{(\w+)\}/g, (m, n) => (n in vars ? String(vars[n]) : m)) : s;
}
