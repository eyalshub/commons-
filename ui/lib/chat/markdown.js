// @ts-check
// The chat's markdown (G9): model text is untrusted, so it reaches the DOM only as Preact text children and safe attributes
// (ui rule 1: no HTML strings). Block level by lines, inline by a small scanner; not CommonMark. Supported syntax and limits: docs/modules/ui.md.
import { Component } from "../../vendor/preact.module.js";
import { html } from "../view.js";
import { t } from "../i18n.js";

export const SAFE_SCHEMES = ["http:", "https:", "mailto:"];

/** @typedef {{ type: "text", text: string } | { type: "code", text: string } | { type: "strong" | "em", children: Inline[] } | { type: "link", href: string | null, children: Inline[] } | { type: "br" }} Inline */
/** @typedef {{ task: boolean | null, checked: boolean, blocks: Block[] }} Item */
/**
 * @typedef {{ type: "heading", level: number, inline: Inline[] } | { type: "paragraph", inline: Inline[] } | { type: "code", lang: string, text: string, open: boolean }
 *   | { type: "list", ordered: boolean, start: number, items: Item[] } | { type: "quote", blocks: Block[] }
 *   | { type: "table", align: ("left" | "center" | "right" | null)[], head: Inline[][], rows: Inline[][][] } | { type: "hr" }} Block
 */

const FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*([^\s`]*)/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]|$)/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const ITEM = /^( *)([-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;
const QUOTE = /^ {0,3}>/;
const PUNCT = /[!-/:-@[-`{-~]/;
const MAX_DEPTH = 12; // nesting cap for quotes, lists and emphasis: deeper input stays text instead of exhausting the stack

// No regex here pairs two unbounded quantifiers over the same characters: model text is untrusted, and such pairs backtrack quadratically on crafted lines.
const isSpace = (/** @type {string | undefined} */ c) => c === " " || c === "\t";

/** A heading's text: after the #s, without a closing # run and the spaces around. @param {string} line @param {number} start */
function headingText(line, start) {
  let e = line.length;
  while (e > start && isSpace(line[e - 1])) e--;
  let h = e;
  while (h > start && line[h - 1] === "#") h--;
  if (h === start || isSpace(line[h - 1])) e = h;
  while (e > start && isSpace(line[e - 1])) e--;
  return line.slice(start, e).trimStart();
}

/** Does `line` close a fence opened by `fence`? @param {string} line @param {string} fence */
function closes(line, fence) {
  const m = /^ {0,3}(`{3,}|~{3,})$/.exec(line.trimEnd());
  return !!m && m[1][0] === fence[0] && m[1].length >= fence.length;
}

const isItem = (/** @type {string | undefined} */ line) => line !== undefined && ITEM.test(line) && !HR.test(line);

/** Top-level block sources: blank lines separate blocks; a fenced block keeps its blank lines and an unclosed one runs to the end. @param {string} src @returns {string[]} */
export function splitBlocks(src) {
  /** @type {string[]} */ const out = [];
  /** @type {string[]} */ let cur = [];
  let fence = "";
  const flush = () => {
    if (cur.length) out.push(cur.join("\n"));
    cur = [];
  };
  for (const line of src.replace(/\r\n?/g, "\n").split("\n")) {
    if (fence) {
      cur.push(line);
      if (closes(line, fence)) (fence = ""), flush();
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    if (isItem(cur[0]) && /^ {2,}/.test(line)) { cur.push(line); continue; } // an indented line belongs to the list item above
    const f = FENCE.exec(line);
    if (f) { flush(); cur.push(line); fence = f[1]; continue; }
    if (HEADING.test(line) || HR.test(line)) { flush(); out.push(line); continue; }
    if (isItem(line) && !isItem(cur[0])) flush();
    else if (QUOTE.test(line) && !QUOTE.test(cur[0] ?? "")) flush();
    cur.push(line);
  }
  flush();
  return out;
}

/** @param {string} src @param {number} depth */
const parseBlocks = (src, depth) => splitBlocks(src).map((b) => parseBlock(b, depth));

/** The cells of a table row, unescaped pipes split. @param {string} line */
const cells = (line) => line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "").split(/(?<!\\)\|/).map((c) => c.trim());

/** A table delimiter row: every cell `:?-+:?`. @param {string} line */
const isDelim = (line) => line.includes("-") && cells(line).every((c) => /^:?-+:?$/.test(c));

/** One block's source → its model. @param {string} src @param {number} [depth] @returns {Block} */
export function parseBlock(src, depth = 0) {
  const lines = src.split("\n");
  const first = lines[0] ?? "";
  const f = FENCE.exec(first);
  if (f) {
    const body = lines.slice(1);
    const open = !(body.length && closes(body[body.length - 1] ?? "", f[1]));
    return { type: "code", lang: f[2] ?? "", text: (open ? body : body.slice(0, -1)).join("\n"), open };
  }
  const paragraph = () => /** @type {Block} */ ({ type: "paragraph", inline: parseInline(src, depth) });
  if (depth > MAX_DEPTH) return paragraph();
  if (lines.length === 1 && HR.test(first)) return { type: "hr" };
  const hd = HEADING.exec(first);
  if (hd && lines.length === 1) return { type: "heading", level: hd[1].length, inline: parseInline(headingText(first, hd[0].length), depth) };
  if (QUOTE.test(first)) return { type: "quote", blocks: parseBlocks(lines.map((l) => l.replace(/^ {0,3}> ?/, "")).join("\n"), depth + 1) };
  if (isItem(first)) return parseList(lines, depth);
  if (lines.length >= 2 && first.includes("|") && isDelim(lines[1] ?? "")) {
    const head = cells(first);
    const delim = cells(lines[1] ?? "");
    if (delim.length === head.length) {
      return {
        type: "table",
        align: delim.map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : c.startsWith(":") ? "left" : null)),
        head: head.map((c) => parseInline(c, depth)),
        rows: lines.slice(2).map((l) => {
          const row = cells(l);
          return head.map((_, i) => parseInline(row[i] ?? "", depth));
        }),
      };
    }
  }
  return paragraph();
}

/** A list: an item starts at a marker indented at most one space past the first; deeper lines (≥ 2 spaces) continue the item and nest. @param {string[]} lines @param {number} depth @returns {Block} */
function parseList(lines, depth) {
  const m0 = /** @type {RegExpExecArray} */ (ITEM.exec(lines[0] ?? ""));
  const base = m0[1].length;
  /** @type {{ indent: number, lines: string[] }[]} */ const raw = [];
  for (const line of lines) {
    const m = ITEM.exec(line);
    if (m && m[1].length <= base + 1 && !HR.test(line)) raw.push({ indent: m[0].length, lines: [line.slice(m[0].length)] });
    else raw[raw.length - 1]?.lines.push(line.replace(/^ +/, (s) => s.slice(Math.min(s.length, raw[raw.length - 1]?.indent ?? 0))));
  }
  return {
    type: "list",
    ordered: /\d/.test(m0[2]),
    start: /\d/.test(m0[2]) ? parseInt(m0[2], 10) : 1,
    items: raw.map((it) => {
      const task = /^\[([ xX])\](?:[ \t]+|$)/.exec(it.lines[0] ?? "");
      if (task) it.lines[0] = (it.lines[0] ?? "").slice(task[0].length);
      return { task: task ? true : null, checked: !!task && task[1] !== " ", blocks: parseBlocks(it.lines.join("\n"), depth + 1) };
    }),
  };
}

/** Where a closing `mark` for an opener ending at `from` sits, or -1. @param {string} s @param {string} mark @param {number} from */
function findClose(s, mark, from) {
  const ch = mark[0] ?? "";
  for (let j = s.indexOf(mark, from); j >= 0; j = s.indexOf(mark, j + 1)) {
    if (j === from || /\s/.test(s[j - 1] ?? "")) continue;
    if (mark.length === 1 && (s[j + 1] === ch || s[j - 1] === ch)) continue; // part of a ** run, not a single closer
    if (ch === "_" && /\w/.test(s[j + mark.length] ?? "")) continue;
    return j;
  }
  return -1;
}

/** Each `[` and `(` mapped to its matching `]` and `)` (escapes skipped), in one pass, so link scanning stays linear. @param {string} s */
function pairs(s) {
  /** @type {Map<number, number>} */ const m = new Map();
  /** @type {Record<string, number[]>} */ const open = { "]": [], ")": [] };
  for (let k = 0; k < s.length; k++) {
    const c = s[k] ?? "";
    if (c === "\\") k++;
    else if (c === "[") open["]"]?.push(k);
    else if (c === "(") open[")"]?.push(k);
    else if (c === "]" || c === ")") {
      const o = open[c]?.pop();
      if (o !== undefined) m.set(o, k);
    }
  }
  return m;
}

/** `[label](url)` starting at `i` (on the `[`), or null. @param {string} s @param {Map<number, number>} pair @param {number} i */
function linkAt(s, pair, i) {
  const j = pair.get(i);
  const k = j === undefined || s[j + 1] !== "(" ? undefined : pair.get(j + 1);
  return j === undefined || k === undefined ? null : { label: s.slice(i + 1, j), url: s.slice(j + 2, k), end: k + 1 };
}

/** An absolute http(s) or mailto URL, normalised; anything else (relative, another scheme, control characters, unparsable) → null. @param {string} raw */
function safeHref(raw) {
  const s = raw.trim();
  if (/[\u0000-\u001f\u007f]/.test(s)) return null;
  try {
    const u = new URL(s);
    return SAFE_SCHEMES.includes(u.protocol.toLowerCase()) ? u.href : null;
  } catch {
    return null;
  }
}

/** Inline text → nodes: `code`, **strong**, *em* / _em_, [links](url), line breaks; `\` escapes punctuation; anything unclosed stays text. @param {string} s @param {number} depth @returns {Inline[]} */
function parseInline(s, depth) {
  /** @type {Inline[]} */ const out = [];
  let buf = "";
  /** @param {Inline} n */
  const push = (n) => {
    if (buf) out.push({ type: "text", text: buf });
    buf = "";
    out.push(n);
  };
  const pair = pairs(s);
  /** @type {Map<string, number>} */ const none = new Map(); // mark → the first position it found no closer from; later ones find none either
  /** @param {string} mark @param {number} from @param {() => number} find */
  const close = (mark, from, find) => {
    if (from >= (none.get(mark) ?? Infinity)) return -1;
    const end = find();
    if (end < 0) none.set(mark, from);
    return end;
  };
  let i = 0;
  while (i < s.length) {
    const c = s[i] ?? "";
    if (c === "\\" && PUNCT.test(s[i + 1] ?? "")) { buf += s[i + 1]; i += 2; continue; }
    if (c === "\n" || (c === "\\" && s[i + 1] === "\n")) { let e = buf.length;
      while (buf[e - 1] === " ") e--;
      buf = buf.slice(0, e); push({ type: "br" }); i += c === "\n" ? 1 : 2; continue; }
    if (c === "`") {
      let n = 1;
      while (s[i + n] === "`") n++;
      const run = "`".repeat(n);
      const end = close(run, i + n, () => {
        let e = s.indexOf(run, i + n);
        while (e >= 0 && s[e + n] === "`") e = s.indexOf(run, e + n + 1);
        return e;
      });
      if (end < 0) { buf += run; i += n; continue; }
      const code = s.slice(i + n, end).replace(/\n/g, " ");
      push({ type: "code", text: code.length > 2 && code[0] === " " && code[code.length - 1] === " " && code.trim() !== "" ? code.slice(1, -1) : code });
      i = end + n;
      continue;
    }
    if ((c === "*" || c === "_") && depth <= MAX_DEPTH) {
      const mark = s[i + 1] === c ? c + c : c;
      const from = i + mark.length;
      const end = c === "_" && /\w/.test(s[i - 1] ?? "") ? -1 : /\S/.test(s[from] ?? "") ? close(mark, from, () => findClose(s, mark, from)) : -1; // snake_case is not emphasis
      if (end < 0) { buf += mark; i = from; continue; }
      push({ type: mark.length === 2 ? "strong" : "em", children: parseInline(s.slice(from, end), depth + 1) });
      i = end + mark.length;
      continue;
    }
    if (c === "!" && s[i + 1] === "[") {
      const m = linkAt(s, pair, i + 1); // images are not supported: their source stays text
      buf += m ? s.slice(i, m.end) : c;
      i = m ? m.end : i + 1;
      continue;
    }
    if (c === "[" && depth <= MAX_DEPTH) {
      const m = linkAt(s, pair, i);
      if (m) { push({ type: "link", href: safeHref(m.url), children: parseInline(m.label, depth + 1) }); i = m.end; continue; }
    }
    buf += c;
    i++;
  }
  if (buf) out.push({ type: "text", text: buf });
  return out;
}

/** A Copy button (a code block's by default; `label` names another); says "Copied" for a moment after. @extends {Component<{ text: string, label?: string }, { copied: boolean }>} */
export class Copy extends Component {
  /** @param {{ text: string, label?: string }} props */
  constructor(props) {
    super(props);
    this.state = { copied: false };
    this.onClick = () => {
      const clip = globalThis.navigator?.clipboard;
      if (!clip) return;
      clip.writeText(this.props.text).then(() => {
        this.setState({ copied: true });
        setTimeout(() => this.setState({ copied: false }), 1500);
      }, () => {});
    };
  }

  render() {
    return html`<button type="button" class="btn btn-ghost md-copy" onClick=${this.onClick}>${this.state.copied ? t("md.copied") : (this.props.label ?? t("md.copy"))}</button>`;
  }
}

/** @param {Inline[]} xs @returns {any[]} */
const inl = (xs) => xs.map(inline);

/** @param {Inline} n @returns {any} */
function inline(n) {
  switch (n.type) {
    case "text": return n.text;
    case "code": return html`<code dir="ltr">${n.text}</code>`;
    case "strong": return html`<strong>${inl(n.children)}</strong>`;
    case "em": return html`<em>${inl(n.children)}</em>`;
    case "br": return html`<br />`;
    case "link": return n.href ? html`<a href=${n.href} target="_blank" rel="noopener noreferrer">${inl(n.children)}</a>` : inl(n.children);
  }
}

const ALIGN = { left: "al-start", center: "al-center", right: "al-end" };

/** @param {Item} it */
function item(it) {
  const [lead, ...rest] = it.blocks;
  // a leading paragraph sits in the li itself, so tight lists stay tight
  const body = lead?.type === "paragraph" ? [inl(lead.inline), rest.map(block)] : it.blocks.map(block);
  if (it.task === null) return html`<li dir="auto">${body}</li>`;
  return html`<li dir="auto" class="md-task"><input type="checkbox" disabled checked=${it.checked} aria-label=${it.checked ? t("md.taskDone") : t("md.taskOpen")} /> ${body}</li>`;
}

/** @param {Block} b @returns {any} */
function block(b) {
  switch (b.type) {
    case "heading": return html`<${"h" + b.level} dir="auto">${inl(b.inline)}<//>`;
    case "paragraph": return html`<p dir="auto">${inl(b.inline)}</p>`;
    case "code": return html`<div class="md-code"><div class="md-code-bar" dir="ltr"><span>${b.lang}</span><${Copy} text=${b.text} /></div><pre dir="ltr"><code dir="ltr">${b.text}</code></pre></div>`;
    case "list": return b.ordered ? html`<ol start=${b.start}>${b.items.map(item)}</ol>` : html`<ul>${b.items.map(item)}</ul>`;
    case "quote": return html`<blockquote dir="auto">${b.blocks.map(block)}</blockquote>`;
    case "table": return html`<div class="md-table"><table>
      <thead><tr>${b.head.map((c, i) => html`<th scope="col" dir="auto" class=${ALIGN[b.align[i] ?? "left"]}>${inl(c)}</th>`)}</tr></thead>
      <tbody>${b.rows.map((r) => html`<tr>${r.map((c, i) => html`<td dir="auto" class=${ALIGN[b.align[i] ?? "left"]}>${inl(c)}</td>`)}</tr>`)}</tbody>
    </table></div>`;
    case "hr": return html`<hr />`;
  }
}

/**
 * Markdown → vnodes, one per block; the caller wraps them in an element with class `md`. Each block's vnode is cached by its source
 * text, so while a reply streams only the last block is parsed again. Pass one Map per message; it keeps only the current blocks.
 * @param {string} src @param {Map<string, any>} [cache] @returns {any[]}
 */
export function renderMarkdown(src, cache) {
  /** @type {Map<string, any>} */ const next = new Map();
  const out = splitBlocks(src).map((b) => {
    const v = cache?.get(b) ?? next.get(b) ?? block(parseBlock(b));
    next.set(b, v);
    return v;
  });
  if (cache) {
    cache.clear();
    for (const [k, v] of next) cache.set(k, v);
  }
  return out;
}
