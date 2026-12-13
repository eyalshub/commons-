// @ts-check
// A modal dialog: focus moves in on open, Tab stays inside, Esc and a scrim click close, focus returns to the opener.
import { Component, createRef } from "../vendor/preact.module.js";
import { html } from "../lib/view.js";

const FOCUSABLE = "a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex='-1'])";

/** @extends {Component<{ open: boolean, label: string, onClose: () => void, children?: any }>} */
export class Dialog extends Component {
  /** @param {{ open: boolean, label: string, onClose: () => void, children?: any }} props */
  constructor(props) {
    super(props);
    this.box = createRef();
    /** @type {Element | null} */
    this.opener = null;
    this.onKeyDown = (/** @type {KeyboardEvent} */ e) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        this.props.onClose();
      } else if (e.key === "Tab") {
        const f = /** @type {HTMLElement[]} */ ([...(this.box.current?.querySelectorAll(FOCUSABLE) ?? [])]);
        const first = f[0];
        const last = f[f.length - 1];
        if (!first || !last) return e.preventDefault();
        // the box itself (focused by a click on it) counts as the start: Shift+Tab from it stays inside
        if (e.shiftKey && (document.activeElement === first || document.activeElement === this.box.current)) (e.preventDefault(), last.focus());
        else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus());
      }
    };
    this.onScrim = (/** @type {MouseEvent} */ e) => {
      if (e.target === e.currentTarget) this.props.onClose();
    };
  }
  componentDidMount() {
    if (this.props.open) this.enter();
  }
  componentDidUpdate(/** @type {{ open: boolean }} */ prev) {
    if (this.props.open && !prev.open) this.enter();
    if (!this.props.open && prev.open) /** @type {HTMLElement | null} */ (this.opener)?.focus?.();
  }
  enter() {
    this.opener = document.activeElement;
    /** @type {HTMLElement | null | undefined} */ (this.box.current?.querySelector(FOCUSABLE) ?? this.box.current)?.focus();
  }
  render() {
    const { open, label, children } = this.props;
    if (!open) return null;
    return html`<div class="dialog-scrim" onClick=${this.onScrim}>
      <div class="dialog" role="dialog" aria-modal="true" aria-label=${label} tabindex="-1" ref=${this.box} onKeyDown=${this.onKeyDown}>${children}</div>
    </div>`;
  }
}
