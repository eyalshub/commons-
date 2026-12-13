// @ts-check
// Chat: what can I ask the models through Commons? A stub until the chat view lands; it only shows the empty state.
import { Component } from "../vendor/preact.module.js";
import { html } from "../lib/view.js";
import { t } from "../lib/i18n.js";

/** @extends {Component<import("../app.js").PageProps>} */
export class Chat extends Component {
  render() {
    return html`<h1>${t("page.chat")}</h1><p class="empty">${t("chat.soon")}</p>`;
  }
}
