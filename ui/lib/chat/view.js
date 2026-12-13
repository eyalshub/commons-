// @ts-check
// The chat's pure models: the thread as the engine's messages, a reply's footer facts, the app-profile warning, a tab's chat id.
import { t } from "../i18n.js";
import { spendText } from "../format.js";
import { link } from "../url.js";

/** @typedef {import("./reducer.js").Reply} Reply */
/** @typedef {{ id: string, role: "user", text: string } | { id: string, role: "assistant", reply: Reply }} Msg */
/** @typedef {{ present: boolean, project: string, openwebui: { present: boolean, project: string | null }, shared: boolean | null }} AppState */

/** A reply's text parts joined (reasoning and errors left out). @param {Reply} r */
export const replyText = (r) => r.parts.map((p) => (p.type === "text" ? p.text : "")).join("");

/** The thread as `POST chat` messages: an assistant turn is its text; a reply with no text (error-only, stopped before any) is left out. @param {Msg[]} msgs */
export function toMessages(msgs) {
  /** @type {{ role: string, content: string }[]} */
  const out = [];
  for (const m of msgs) {
    if (m.role === "user") out.push({ role: "user", content: m.text });
    else if (replyText(m.reply)) out.push({ role: "assistant", content: replyText(m.reply) });
  }
  return out;
}

/** The model that answered: the served one, else the routed one. @param {Reply} r @returns {string | null} */
export const servedModel = (r) => r.done?.served_model ?? r.route?.model ?? null;

/** The footer under a reply: model, route, cost, memories, duration, fallback; and the record link once the reply is done. @param {Reply} r */
export function footerModel(r) {
  const { route, memory, done } = r;
  /** @type {string[]} */
  const items = [];
  const model = servedModel(r);
  if (model) items.push(model);
  if (route) {
    const where = route.family && route.rung !== null && route.rung !== undefined ? t("chat.rung", { family: route.family, rung: route.rung }) : route.tier;
    const how = [where, route.decided_by].filter(Boolean).join(" · ");
    if (how) items.push(how);
    if (route.reason) items.push(String(route.reason)); // visible text: a title is out of reach for keyboard and touch
  }
  if (done) items.push(done.cost_usd === null || done.cost_usd === undefined ? t("chat.costUnknown") : spendText(done.cost_usd, 0));
  const n = memory?.items?.length ?? 0;
  if (n) items.push(n === 1 ? t("chat.memory") : t("chat.memories", { n }));
  if (typeof done?.duration_ms === "number") items.push(t("chat.seconds", { s: (done.duration_ms / 1000).toFixed(1) }));
  if (done?.fallback) items.push(t("chat.fallback", { from: done.fallback.from }));
  return { items, recordHref: done?.conversation_id ? link("conversations", done.conversation_id) : null };
}

/** Esc stops the reply, except while an input method composes (there Esc cancels the composition). @param {{ key: string, isComposing: boolean, keyCode: number }} e */
export const stopKey = (e) => e.key === "Escape" && !e.isComposing && e.keyCode !== 229;

/** The line above the thread when the chat would run without Open WebUI's memories (§10a); null when fine or not known yet. @param {AppState | null} s */
export function appWarning(s) {
  if (!s) return null;
  if (!s.present) return t("chat.app_missing");
  if (s.shared === false) return t("chat.app_not_shared");
  return null;
}

const URL_SAFE = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"; // 64: a byte & 63 is unbiased

/** A new chat id for this tab, fitting the engine's `chat_id` (`/^[A-Za-z0-9_-]{8,64}$/`). */
export const newChatId = () => "tab_" + Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => URL_SAFE[b & 63]).join("");
