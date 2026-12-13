// @ts-check
// The chat reply as a pure fold over SSE events: nothing here touches the DOM or mutates its input.

/** @typedef {{ type: "text", text: string } | { type: "reasoning", text: string } | { type: "error", code: string, message: string }} Part */
/** @typedef {{ status: "streaming" | "done" | "error" | "stopped", parts: Part[], route: any, memory: any, done: any }} Reply */

/** @returns {Reply} */
export const emptyReply = () => ({ status: "streaming", parts: [], route: null, memory: null, done: null });

/** @param {Part[]} parts @param {"text" | "reasoning"} type @param {string} text @returns {Part[]} */
function append(parts, type, text) {
  const last = parts[parts.length - 1];
  if (last?.type === type) return [...parts.slice(0, -1), { type, text: last.text + text }];
  return [...parts, { type, text }];
}

/** @param {Reply} r @param {{ event?: string, data: string }} ev @returns {Reply} */
export function reduceReply(r, ev) {
  if (ev.data === "[DONE]") return r;
  let d;
  try { d = JSON.parse(ev.data); } catch { return r; }
  if (!d || typeof d !== "object") return r;
  if (ev.event === "commons.route") return { ...r, route: d };
  if (ev.event === "commons.memory") return { ...r, memory: d };
  if (ev.event === "commons.done") {
    if (!d.error) return { ...r, done: d, status: "done" };
    const message = String(d.error.message ?? d.error.code);
    return { ...r, done: d, status: "error", parts: [...r.parts, { type: "error", code: String(d.error.code), message }] };
  }
  if (ev.event) return r;
  const delta = d.choices?.[0]?.delta;
  if (!delta) return r;
  let parts = r.parts;
  const reasoning = delta.reasoning ?? delta.reasoning_content;
  if (typeof reasoning === "string" && reasoning) parts = append(parts, "reasoning", reasoning);
  if (typeof delta.content === "string" && delta.content) parts = append(parts, "text", delta.content);
  return parts === r.parts ? r : { ...r, parts };
}

/** @param {Reply} r @returns {Reply} */
export const stopReply = (r) => (r.status === "done" || r.status === "error" ? r : { ...r, status: "stopped" });

/** @param {Reply} r @param {string} message @returns {Reply} */
export const failReply = (r, message) => ({ ...r, status: "error", parts: [...r.parts, { type: "error", code: "client", message }] });
