// @ts-check
// Chat: what can I ask the models through Commons, and what did Commons do with each reply? A thread over POST chat (SSE), each reply
// with its footer of Commons facts and "Open record". Rule 4 exception: the reply streams instead of Load polling.
// The thread lives at module level (this tab only): the page remounts on every hash change, and a stream keeps running while another
// page is shown. `#/chat?new=1` clears it; `#/chat?model=<name>` (the palette) sets the model; both are then dropped from the hash.
import { Component } from "../vendor/preact.module.js";
import { html } from "../lib/view.js";
import { get, postStream } from "../lib/api.js";
import { t } from "../lib/i18n.js";
import { link, route } from "../lib/url.js";
import { readEvents } from "../lib/chat/sse.js";
import { emptyReply, failReply, reduceReply, stopReply } from "../lib/chat/reducer.js";
import { Copy, renderMarkdown } from "../lib/chat/markdown.js";
import { appWarning, footerModel, newChatId, replyText, servedModel, stopKey, toMessages } from "../lib/chat/view.js";

/** @typedef {import("../lib/chat/view.js").Msg} Msg */
/** @typedef {import("../lib/chat/reducer.js").Reply} Reply */

const thread = {
  chatId: newChatId(),
  /** @type {Msg[]} */ msgs: [],
  model: "commons-auto",
  draft: "",
  /** @type {AbortController | null} the reply being streamed */ ctrl: null,
};
/** @type {Map<string, Map<string, any>>} one markdown cache per reply part, by `<msg id>:<part index>` */
const caches = new Map();
let seq = 0;
/** @type {string[]} `commons-auto`, then the catalog; fetched once per load, again after a failure */
let models = ["commons-auto"];
let modelsLoaded = false;
/** @type {((end?: string) => void) | null} the mounted page's re-render (end: the announcement when a reply ends) */
let listener = null;
/** @param {string} [end] */
const notify = (end) => listener?.(end);

function clearThread() {
  thread.ctrl?.abort();
  Object.assign(thread, { chatId: newChatId(), msgs: [], draft: "", ctrl: null });
  caches.clear();
}

/** @param {string} key */
function cacheFor(key) {
  let c = caches.get(key);
  if (!c) caches.set(key, (c = new Map()));
  return c;
}

/** Sends the draft with the thread before it, and streams the reply into the thread. @param {string} text */
async function send(text) {
  const reply = /** @type {Msg & { role: "assistant" }} */ ({ id: `m${++seq}`, role: "assistant", reply: emptyReply() });
  thread.msgs = [...thread.msgs, { id: `m${++seq}`, role: "user", text }];
  const body = { chat_id: thread.chatId, model: thread.model, messages: toMessages(thread.msgs) };
  thread.msgs = [...thread.msgs, reply];
  const ctrl = (thread.ctrl = new AbortController());
  notify();
  try {
    const stream = await postStream("chat", body, ctrl.signal);
    for await (const ev of readEvents(stream)) {
      if (ctrl.signal.aborted) break; // Stop: no event after it reaches the reply
      reply.reply = reduceReply(reply.reply, ev);
      notify();
    }
    if (ctrl.signal.aborted) reply.reply = stopReply(reply.reply);
    else if (reply.reply.status === "streaming") reply.reply = failReply(reply.reply, t("chat.cut"));
  } catch (e) {
    const status = /** @type {{ status?: number }} */ (e).status;
    reply.reply = ctrl.signal.aborted ? stopReply(reply.reply) : failReply(reply.reply, /** @type {Error} */ (e).message, status ? String(status) : undefined);
  }
  if (thread.ctrl === ctrl) thread.ctrl = null;
  if (!thread.msgs.includes(reply)) return notify(); // New chat cleared it: say nothing about the old reply in the new one
  const r = reply.reply;
  const err = r.parts.find((p) => p.type === "error");
  notify(r.status === "stopped" ? t("chat.stoppedLive") : err?.type === "error" ? t("chat.failed", { message: err.message }) : t("chat.finished"));
}

/** @param {Reply} r */
function footer(r) {
  const f = footerModel(r);
  const model = servedModel(r);
  const text = replyText(r);
  if (!f.items.length && !f.recordHref && !text) return null;
  return html`<p class="msg-foot">
    ${f.items.map((x, i) => html`${i ? " · " : ""}<span dir=${i === 0 && x === model ? "ltr" : "auto"}>${x}</span>`)}
    ${f.recordHref ? html`${f.items.length ? " · " : ""}<a href=${f.recordHref}>${t("chat.openRecord")}</a>` : null}
    ${text ? html`<${Copy} text=${text} label=${t("chat.copyReply")} />` : null}
  </p>`;
}

/** @param {Msg & { role: "assistant" }} m */
function replyView(m) {
  const r = m.reply;
  const streaming = r.status === "streaming";
  const hasText = r.parts.some((p) => p.type === "text" && p.text);
  const hasError = r.parts.some((p) => p.type === "error");
  return html`<article key=${m.id} class="msg msg-reply" dir="auto" aria-label=${t("chat.assistant")} aria-busy=${String(streaming)}>
    ${r.parts.map((p, i) => {
      if (p.type === "reasoning") return html`<details key=${i} class="msg-reasoning"><summary>${t("chat.reasoning")}</summary><div class="md">${renderMarkdown(p.text, cacheFor(`${m.id}:${i}`))}</div></details>`;
      if (p.type === "text") return html`<div key=${i} class="md">${renderMarkdown(p.text, cacheFor(`${m.id}:${i}`))}</div>`;
      return html`<p key=${i} class="error msg-error"><strong>${t("chat.errorCode", { code: p.code })}</strong> <span dir="auto">${p.message}</span></p>`;
    })}
    ${streaming && !r.parts.length ? html`<p class="muted msg-wait">${t("chat.waiting")}</p>` : null}
    ${r.status === "done" && !hasText && !hasError ? html`<p class="muted">${t("chat.empty")}</p>` : null}
    ${r.status === "stopped" ? html`<p><span class="badge">${t("chat.stopped")}</span></p>` : null}
    ${streaming ? null : footer(r)}
  </article>`;
}

/** The thread: user messages as text, replies from their parts (exported for the XSS test). @param {Msg[]} msgs */
export function threadView(msgs) {
  return msgs.map((m) =>
    m.role === "user" ? html`<article key=${m.id} class="msg msg-user" dir="auto" aria-label=${t("chat.you")}><p>${m.text}</p></article>` : replyView(m),
  );
}

/** @extends {Component<import("../app.js").PageProps, { v: number, draft: string, model: string, models: string[], app: import("../lib/chat/view.js").AppState | null, live: string }>} */
export class Chat extends Component {
  /** @param {import("../app.js").PageProps} props */
  constructor(props) {
    super(props);
    this.state = { v: 0, draft: thread.draft, model: thread.model, models, app: null, live: "" };
    /** @type {HTMLTextAreaElement | null} */
    this.input = null;
    this.frame = 0;
    this.pinned = true; // follow the stream until the user scrolls up
    this.onRef = (/** @type {HTMLTextAreaElement | null} */ el) => { this.input = el; };
    this.onChange = (/** @type {string | undefined} */ end) => {
      if (end !== undefined) {
        this.setState({ v: this.state.v + 1, live: end });
        // back to the composer only from nowhere or the composer: never out of the palette or a link the reader is on
        const a = document.activeElement;
        if (!a || a === document.body || a.closest?.(".composer")) this.input?.focus();
        return;
      }
      if (this.frame) return; // at most one render per frame, however many tokens arrive
      const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : (/** @type {() => void} */ f) => setTimeout(f, 16);
      this.frame = Number(raf(() => {
        this.frame = 0;
        this.setState({ v: this.state.v + 1 });
      }));
    };
    this.onScroll = () => {
      const el = document.documentElement;
      this.pinned = innerHeight + scrollY >= el.scrollHeight - 48;
    };
    this.onInput = (/** @type {Event} */ e) => {
      thread.draft = /** @type {HTMLTextAreaElement} */ (e.target).value;
      this.setState({ draft: thread.draft });
    };
    this.onModel = (/** @type {Event} */ e) => {
      thread.model = /** @type {HTMLSelectElement} */ (e.target).value;
      this.setState({ model: thread.model });
    };
    this.submit = () => {
      const text = thread.draft;
      if (!text.trim() || thread.ctrl) return;
      thread.draft = "";
      this.pinned = true;
      this.setState({ draft: "", live: "" });
      void send(text);
    };
    this.onSubmit = (/** @type {Event} */ e) => {
      e.preventDefault();
      this.submit();
    };
    this.onKey = (/** @type {KeyboardEvent} */ e) => {
      if (e.key === "Enter" && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        this.submit();
      }
    };
    this.stop = () => thread.ctrl?.abort();
    this.onRootKey = (/** @type {KeyboardEvent} */ e) => {
      if (stopKey(e) && thread.ctrl) {
        e.preventDefault();
        this.stop();
      }
    };
  }

  /** `new=1` and `model=` act once, then leave the hash; read from location so a stale prop never clears the thread twice. */
  applyHash() {
    const s = route(location.hash).state;
    if (s.new !== "1" && !s.model) return;
    if (s.new === "1") clearThread();
    if (s.model) thread.model = s.model;
    history.replaceState(null, "", link("chat"));
    this.setState({ draft: thread.draft, model: thread.model, live: "", v: this.state.v + 1 });
    this.input?.focus();
  }

  componentDidMount() {
    listener = this.onChange;
    addEventListener("scroll", this.onScroll, { passive: true });
    this.applyHash();
    if (!modelsLoaded) {
      modelsLoaded = true;
      get("models").then(
        (b) => {
          models = [...new Set(["commons-auto", ...(b.catalog ?? []).map((/** @type {{ name: string }} */ m) => m.name)])];
          this.setState({ models });
        },
        () => { modelsLoaded = false; },
      );
    }
    get("app").then((app) => this.setState({ app }), () => {}); // no answer, no warning: the chat still works
    scrollTo(0, document.documentElement.scrollHeight);
    this.input?.focus();
  }

  componentDidUpdate() {
    this.applyHash();
    if (this.pinned) scrollTo(0, document.documentElement.scrollHeight);
  }

  componentWillUnmount() {
    if (listener === this.onChange) listener = null;
    removeEventListener("scroll", this.onScroll);
    if (this.frame && typeof cancelAnimationFrame === "function") cancelAnimationFrame(this.frame);
  }

  render() {
    const { draft, model, app, live } = this.state;
    const busy = !!thread.ctrl;
    const warning = appWarning(app);
    const choices = this.state.models.includes(model) ? this.state.models : [model, ...this.state.models];
    return html`<div class="chat" onKeyDown=${this.onRootKey}>
      <h1 class="sr-only">${t("page.chat")}</h1>
      ${warning ? html`<p class="warn chat-warn">${warning} <a href=${link("settings")}>${t("chat.app_fix")}</a></p>` : null}
      <div class="chat-thread">
        ${thread.msgs.length ? threadView(thread.msgs) : html`<p class="empty">${t("chat.start")}</p>`}
      </div>
      <p class="sr-only" role="status" aria-live="polite">${live}</p>
      <form class="composer" onSubmit=${this.onSubmit}>
        <textarea ref=${this.onRef} class="textarea" dir="auto" rows="2" aria-label=${t("chat.input")} placeholder=${t("chat.placeholder")} value=${draft} onInput=${this.onInput} onKeyDown=${this.onKey}></textarea>
        <div class="composer-bar">
          <select class="select" dir="ltr" aria-label=${t("chat.model")} value=${model} onChange=${this.onModel}>
            ${choices.map((m) => html`<option key=${m} value=${m}>${m}</option>`)}
          </select>
          ${busy
            ? html`<button type="button" class="btn" title=${t("chat.stopTitle")} onClick=${this.stop}>${t("chat.stop")}</button>`
            : html`<button type="submit" class="btn btn-primary" disabled=${!draft.trim()}>${t("chat.send")}</button>`}
        </div>
      </form>
    </div>`;
  }
}
