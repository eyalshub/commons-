// @ts-check
// Browser twin of src/sse.ts: blank-line blocks, \n or \r\n, several data: lines joined, comment-only blocks skipped.

/** @param {string} block */
function parse(block) {
  /** @type {string | undefined} */
  let event;
  /** @type {string[]} */
  const data = [];
  for (const line of block.split("\n")) {
    const l = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (l.startsWith("event:")) event = l.slice(6).trim();
    else if (l.startsWith("data:")) data.push(l.slice(5).replace(/^ /, ""));
  }
  return data.length ? { event, data: data.join("\n") } : null;
}

/** @param {ReadableStream<Uint8Array>} body @returns {AsyncGenerator<{ event?: string, data: string }>} */
export async function* readEvents(body) {
  const dec = new TextDecoder(); // stream mode keeps a UTF-8 character split across chunks whole
  const reader = body.getReader();
  let buf = "";
  const blank = /\r?\n\r?\n/;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buf += done ? dec.decode() : dec.decode(value, { stream: true });
      for (let m = blank.exec(buf); m; m = blank.exec(buf)) {
        const ev = parse(buf.slice(0, m.index));
        buf = buf.slice(m.index + m[0].length);
        if (ev) yield ev;
      }
      if (done) break;
    }
    const tail = parse(buf); // shortcut: a final event without its blank line is still yielded
    if (tail) yield tail;
  } finally {
    reader.cancel().catch(() => {}); // a consumer that stops early closes the connection
  }
}
