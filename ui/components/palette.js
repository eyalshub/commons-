// @ts-check
// The command palette (Ctrl+K): a search box over New chat, the pages and the models. Text children only.
import { Component } from "../vendor/preact.module.js";
import { html } from "../lib/view.js";
import { t } from "../lib/i18n.js";
import { PAGE_TITLES, SECTIONS } from "../lib/nav.js";
import { paletteItems } from "../lib/palette.js";
import { Dialog } from "./dialog.js";

/** Chat, then the sections' pages in sidebar order. */
const PAGES = ["chat", ...SECTIONS.flatMap((s) => s.pages)].map((key) => ({ key, label: t(PAGE_TITLES[key] ?? key) }));

/** @extends {Component<{ models: string[], query?: string, onClose: () => void, onModel: (name: string) => void }, { query: string, at: number }>} */
class Body extends Component {
  /** @param {{ models: string[], query?: string, onClose: () => void, onModel: (name: string) => void }} props */
  constructor(props) {
    super(props);
    this.state = { query: props.query ?? "", at: 0 };
    this.items = () => paletteItems(this.state.query, { pages: PAGES, models: this.props.models });
    this.run = (/** @type {import("../lib/palette.js").PaletteItem | undefined} */ item) => {
      if (!item) return;
      this.props.onClose();
      if (item.action?.startsWith("model:")) this.props.onModel(item.action.slice(6));
      else if (item.href) location.hash = item.href;
    };
    this.onInput = (/** @type {Event} */ e) => this.setState({ query: /** @type {HTMLInputElement} */ (e.target).value, at: 0 });
    this.onKey = (/** @type {KeyboardEvent} */ e) => {
      const n = this.items().length;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (n) this.setState({ at: (this.state.at + (e.key === "ArrowDown" ? 1 : n - 1)) % n });
      } else if (e.key === "Enter") {
        e.preventDefault();
        this.run(this.items()[this.state.at]);
      }
    };
  }
  componentDidUpdate() {
    document.getElementById(`palette-opt-${this.state.at}`)?.scrollIntoView?.({ block: "nearest" });
  }
  render() {
    const items = this.items();
    const { at, query } = this.state;
    return html`<input type="text" class="input" role="combobox" aria-label=${t("palette.label")} aria-expanded="true" aria-controls="palette-list" aria-autocomplete="list" aria-activedescendant=${items.length ? `palette-opt-${at}` : undefined} placeholder=${t("palette.placeholder")} value=${query} onInput=${this.onInput} onKeyDown=${this.onKey} />
      <ul id="palette-list" class="menu palette-list" role="listbox" aria-label=${t("palette.results")}>${items.map((i, n) => html`<li key=${i.id} id=${`palette-opt-${n}`} role="option" aria-selected=${String(n === at)} onClick=${() => this.run(i)}><span dir=${i.action?.startsWith("model:") ? "ltr" : undefined}>${i.label}</span> <span class="palette-hint">${i.hint}</span></li>`)}</ul>
      ${items.length ? null : html`<p class="empty" role="status">${t("palette.empty")}</p>`}`;
  }
}

/** @param {{ open: boolean, query?: string, onClose: () => void, models: string[], onModel: (name: string) => void }} p */
export function Palette({ open, query, onClose, models, onModel }) {
  // Dialog renders nothing while closed, so Body (and its query) starts fresh on every open
  return html`<${Dialog} open=${open} label=${t("palette.label")} onClose=${onClose}><${Body} query=${query} models=${models} onClose=${onClose} onModel=${onModel} /><//>`;
}
