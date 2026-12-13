// @ts-check
// The app shell: left navigation (Chat, then the Commons sections; a drawer on narrow screens), theme button, hash routes, keyboard (`/`, j/k, Ctrl/Cmd+K command palette), the browser's time zone, the memory pipeline alert banner. Pages live in ui/pages/.
import { Component, render } from "./vendor/preact.module.js";
import { html } from "./lib/view.js";
import { link, route } from "./lib/url.js";
import { browserTz } from "./lib/format.js";
import { get } from "./lib/api.js";
import { t } from "./lib/i18n.js";
import { sidebarModel } from "./lib/nav.js";
import { Palette } from "./components/palette.js";
import { applyTheme, nextTheme, savedTheme } from "./lib/theme.js";
import { Chat } from "./pages/chat.js";
import { Overview } from "./pages/overview.js";
import { Inbox } from "./pages/inbox.js";
import { Conversations } from "./pages/conversations.js";
import { Conversation } from "./pages/conversation.js";
import { Memories } from "./pages/memories.js";
import { Memory } from "./pages/memory.js";
import { Reflection } from "./pages/reflection.js";
import { Cost } from "./pages/cost.js";
import { Routing } from "./pages/routing.js";
import { Models } from "./pages/models.js";
import { Errors } from "./pages/errors.js";
import { Tools } from "./pages/tools.js";
import { Compare } from "./pages/compare.js";
import { Annotations } from "./pages/annotations.js";
import { Settings } from "./pages/settings.js";

/** @typedef {{ id: string | null, state: Record<string, string>, tz: string }} PageProps */

/** @type {{ key: string, title: string, view: (p: PageProps) => any }[]} */
export const PAGES = [
  { key: "chat", title: t("page.chat"), view: (p) => html`<${Chat} ...${p} />` },
  { key: "overview", title: t("page.overview"), view: Overview },
  { key: "inbox", title: t("page.inbox"), view: Inbox },
  { key: "conversations", title: t("page.conversations"), view: (p) => (p.id === null ? html`<${Conversations} ...${p} />` : html`<${Conversation} id=${p.id} tz=${p.tz} />`) },
  { key: "memories", title: t("page.memories"), view: (p) => (p.id === null ? html`<${Memories} ...${p} />` : html`<${Memory} ...${p} id=${p.id} />`) },
  { key: "reflection", title: t("page.reflection"), view: Reflection },
  { key: "cost", title: t("page.cost"), view: Cost },
  { key: "routing", title: t("page.routing"), view: Routing },
  { key: "models", title: t("page.models"), view: Models },
  { key: "errors", title: t("page.errors"), view: Errors },
  { key: "tools", title: t("page.tools"), view: Tools },
  { key: "compare", title: t("page.compare"), view: Compare },
  { key: "annotations", title: t("page.annotations"), view: Annotations },
  { key: "settings", title: t("page.settings"), view: Settings },
];

const tz = browserTz();
applyTheme(savedTheme()); // before render; the CSP forbids an inline script in index.html
const THEME_NAMES = { system: t("theme.system"), light: t("theme.light"), dark: t("theme.dark") };

/** @typedef {{ code: string, message: string }} SensorAlert */

/**
 * Memory Stage 1c: the open sensor alerts above every page, each with a link to Overview; nothing when none. Text children only (ui rule 1).
 * @param {SensorAlert[]} alerts
 */
export function alertBanner(alerts) {
  if (!alerts.length) return null;
  return html`<div class="alert-banner" role="status">
    <strong>${t("alert.title")}</strong>
    <ul>${alerts.map((a) => html`<li key=${a.code}>${a.message} <a href=${link("overview")}>${t("alert.see")}</a></li>`)}</ul>
  </div>`;
}

/** @extends {Component<{}, { hash: string, alerts: SensorAlert[], collapsed: boolean, open: boolean, theme: string, palette: boolean, models: string[] }>} */
class App extends Component {
  constructor() {
    super();
    this.state = { hash: location.hash, alerts: [], collapsed: false, open: false, theme: savedTheme(), palette: false, models: [] };
    // fetched on load and on every route change; a failed fetch keeps the last answer (the page shows its own error)
    this.loadAlerts = () => {
      get("sensors").then((b) => this.setState({ alerts: b.alerts ?? [] }), () => {});
    };
    this.onHash = () => {
      this.setState({ hash: location.hash, open: false });
      this.loadAlerts();
      document.getElementById("main")?.focus({ preventScroll: true });
      scrollTo(0, 0);
    };
    this.onEsc = (/** @type {KeyboardEvent} */ e) => {
      if (e.key === "Escape" && this.state.open) {
        this.setState({ open: false });
        document.getElementById("nav-toggle")?.focus();
      }
    };
    this.modelsLoaded = false;
    this.openPalette = () => {
      this.setState({ palette: true });
      if (this.modelsLoaded) return;
      this.modelsLoaded = true; // lazily, once; on failure the palette lists New chat and the pages only, and the next open tries again
      get("models").then((b) => this.setState({ models: [...new Set(["commons-auto", ...(b.catalog ?? []).map((/** @type {{ name: string }} */ m) => m.name)])] }), () => { this.modelsLoaded = false; });
    };
    this.closePalette = () => this.setState({ palette: false });
    this.onModel = (/** @type {string} */ model) => {
      location.hash = link("chat", null, { model });
    };
    this.onPaletteKey = (/** @type {KeyboardEvent} */ e) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && (e.key.toLowerCase() === "k" || e.code === "KeyK")) { // e.code: a Hebrew layout sends "ל" as the key
        e.preventDefault();
        this.openPalette();
      }
    };
    this.toggleCollapsed = () => this.setState({ collapsed: !this.state.collapsed });
    // the drawer takes focus when it opens; the page behind it is inert until it closes
    this.toggleOpen = () =>
      this.setState({ open: !this.state.open }, () => {
        if (this.state.open) /** @type {HTMLElement | null} */ (document.querySelector("#nav .new-chat"))?.focus();
      });
    this.cycleTheme = () => {
      const theme = nextTheme(this.state.theme);
      applyTheme(theme);
      this.setState({ theme });
    };
  }
  componentDidMount() {
    this.loadAlerts();
    addEventListener("hashchange", this.onHash);
    addEventListener("keydown", onKey);
    addEventListener("keydown", this.onEsc);
    addEventListener("keydown", this.onPaletteKey);
  }
  componentWillUnmount() {
    removeEventListener("hashchange", this.onHash);
    removeEventListener("keydown", onKey);
    removeEventListener("keydown", this.onEsc);
    removeEventListener("keydown", this.onPaletteKey);
  }
  render() {
    const r = route(this.state.hash);
    const page = PAGES.find((p) => p.key === r.page);
    document.title = `${page?.title ?? t("app.notFound")} · ${t("app.brand")}`;
    const { collapsed, open, theme } = this.state;
    const side = sidebarModel(r.page);
    const cur = (/** @type {boolean} */ c) => (c ? "page" : undefined);
    return html`<a class="skip" href="#main" onClick=${skip}>${t("app.skip")}</a>
      <div class="topbar">
        <button type="button" id="nav-toggle" class="btn btn-icon btn-ghost" aria-expanded=${String(open)} aria-controls="nav" aria-label=${t("nav.menu")} onClick=${this.toggleOpen}>☰</button>
        <span class="brand">${t("app.brand")}</span>
      </div>
      ${open ? html`<div class="scrim" onClick=${this.toggleOpen}></div>` : null}
      <nav id="nav" class=${`nav${collapsed ? " collapsed" : ""}${open ? " open" : ""}`} aria-label=${t("nav.label")}>
        <div class="nav-head">
          <p class="brand">${t("app.brand")}</p>
          <button type="button" class="btn btn-icon btn-ghost" aria-label=${t("nav.search")} title=${t("nav.searchTitle")} onClick=${this.openPalette}>⌕</button>
          <button type="button" class="btn btn-icon btn-ghost nav-collapse" aria-expanded=${String(!collapsed)} aria-controls="nav-body" aria-label=${collapsed ? t("nav.expand") : t("nav.collapse")} onClick=${this.toggleCollapsed}>${collapsed ? "»" : "«"}</button>
        </div>
        <div id="nav-body" class="nav-body">
          <a class="btn btn-primary new-chat" href=${link("chat", null, { new: "1" })}>${t("nav.newChat")}</a>
          <ul class="chat-link"><li><a href=${side.chat.href} aria-current=${cur(side.chat.current)}>${t("nav.chat")}</a></li></ul>
          ${side.sections.map((s) => html`<section key=${s.id}><h2 class="nav-h">${s.label}</h2><ul>${s.items.map((i) => html`<li key=${i.key}><a href=${i.href} aria-current=${cur(i.current)}>${i.label}</a></li>`)}</ul></section>`)}
          <p class="tz" title=${t("nav.tz")}>${tz}</p>
          <button type="button" class="btn btn-ghost theme-btn" onClick=${this.cycleTheme}>${t("theme.button", { theme: THEME_NAMES[/** @type {keyof typeof THEME_NAMES} */ (theme)] ?? theme })}</button>
        </div>
      </nav>
      <${Palette} open=${this.state.palette} onClose=${this.closePalette} models=${this.state.models} onModel=${this.onModel} />
      <main id="main" tabindex="-1" inert=${open || undefined}>${alertBanner(this.state.alerts)}${page ? html`<${page.view} key=${this.state.hash} id=${r.id} state=${r.state} tz=${tz} />` : html`<h1>${t("app.notFound")}</h1><p class="empty">${t("app.notFoundBody", { page: r.page })}</p>`}</main>`;
  }
}

/** The skip link moves focus without touching the hash (the hash is the route). @param {MouseEvent} e */
function skip(e) {
  e.preventDefault();
  document.getElementById("main")?.focus();
}

/** `/` focuses the page's search; j/k move between list rows (§7.2). Typing in a field is left alone. @param {KeyboardEvent} e */
function onKey(e) {
  const t = /** @type {HTMLElement} */ (e.target);
  if (e.ctrlKey || e.metaKey || e.altKey || t.closest("input, textarea, select, [contenteditable]")) return;
  if (e.key === "/") {
    const search = /** @type {HTMLElement | null} */ (document.querySelector("[data-search]"));
    if (search) {
      e.preventDefault();
      search.focus();
    }
    return;
  }
  if (e.key !== "j" && e.key !== "k") return;
  const rows = /** @type {HTMLElement[]} */ ([...document.querySelectorAll("a[data-row]")]);
  if (!rows.length) return;
  const at = rows.indexOf(/** @type {HTMLElement} */ (document.activeElement));
  const next = at < 0 ? 0 : Math.min(rows.length - 1, Math.max(0, at + (e.key === "j" ? 1 : -1)));
  rows[next]?.focus();
  e.preventDefault();
}

const root = document.getElementById("app");
if (root) {
  root.textContent = "";
  render(html`<${App} />`, root);
}
