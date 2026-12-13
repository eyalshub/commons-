import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { APP_SESSION_HEADER, appProfile } from "../profiles.ts";
import type { AppCall } from "../server.ts";
import { parse } from "./api.ts";
import { SECURITY, type DashboardDeps } from "./http.ts";

/** The Commons App's chat request (Stage 1: the tab sends its whole thread; Stage 2 replaces `messages` with a parent id, spec §6 G3). */
export const ChatBody = z
  .object({
    chat_id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
    model: z.string().min(1).max(200),
    messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(200_000) })).min(1).max(400),
  })
  .strict()
  .refine((b) => b.messages.at(-1)?.role === "user", { message: "the last message must be the user's", path: ["messages"] })
  .refine((b) => b.messages.at(-1)?.content.trim() !== "", { message: "the last user message is empty", path: ["messages"] }); // no empty paid call

/** One server-sent event. */
export const sseFrame = (event: string, data: unknown): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/** The most of a non-SSE provider body kept to read its error message from; the rest is dropped. */
const ERROR_KEEP = 64 * 1024;
const MESSAGE_MAX = 500;

/** The provider's `error.message` (or a string `error`) from a JSON error body, best effort. */
function providerMessage(raw: Buffer): string | undefined {
  try {
    const j = JSON.parse(raw.toString()) as { error?: unknown; message?: unknown };
    const e = j?.error;
    if (typeof e === "string") return e;
    if (e && typeof e === "object" && typeof (e as { message?: unknown }).message === "string") return (e as { message: string }).message;
    if (typeof j?.message === "string") return j.message;
  } catch {
    // not JSON: no message
  }
  return undefined;
}

/**
 * POST /_commons/api/v1/chat (G1, G2): the body validated (400 naming the field), then the /v1 pipeline in-process under the app profile.
 * A refusal before the provider answers is JSON with its own status; otherwise one 200 event stream: `commons.route`, `commons.memory`
 * (when the context step ran), the provider's frames unchanged, then `commons.done`, and the response ends.
 * A provider answer that is not a 2xx event stream never reaches the page: its bytes are dropped and `commons.done` carries the error.
 */
export async function chatRoute(deps: DashboardDeps, req: IncomingMessage, res: ServerResponse, body: unknown): Promise<void> {
  const b = parse(ChatBody, body);
  const matched = appProfile(deps.config);
  // set before any head, so the pipeline's JSON refusals carry them too
  for (const [k, v] of Object.entries({ ...SECURITY, "cache-control": "no-store" })) res.setHeader(k, v);
  const live = () => !res.destroyed && !res.writableEnded;
  let early: string[] = []; // commons.route and commons.memory, written right after the head
  let swallow = false; // the provider answered something other than a 2xx event stream
  const kept: Buffer[] = [];
  let keptBytes = 0;
  const open = () => {
    if (!res.headersSent) res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "x-accel-buffering": "no" });
    for (const f of early) if (live()) res.write(f);
    early = [];
  };
  const call: AppCall = {
    matched,
    headers: { "content-type": "application/json", accept: "text/event-stream", [matched.profile.session_header ?? APP_SESSION_HEADER]: b.chat_id },
    body: JSON.stringify({ model: b.model, messages: b.messages, stream: true }),
    sink: {
      // the provider's status and content type are not passed on: the page always gets a 200 event stream
      writeHead: (status, headers) => {
        const type = Object.entries(headers).find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";
        if (status < 200 || status > 299 || !type.includes("text/event-stream")) swallow = true;
        open();
      },
      write: (chunk) => {
        if (!swallow) {
          if (live()) res.write(chunk);
        } else if (keptBytes < ERROR_KEEP) {
          const part = Buffer.from(chunk).subarray(0, ERROR_KEEP - keptBytes);
          kept.push(part);
          keptBytes += part.length;
        }
      },
      end: () => {}, // commons.done ends the response
    },
    facts: {
      route: (f) => void early.push(sseFrame("commons.route", f)),
      memory: (f) => void early.push(sseFrame("commons.memory", f)),
      done: (f) => {
        let error = f.error;
        if (error) {
          const raw = error.message ?? (kept.length ? providerMessage(Buffer.concat(kept)) : undefined);
          // masked before the cut, so a secret across the 500th character is never left half-shown
          error = {
            code: error.code,
            ...(error.status !== undefined ? { status: error.status } : {}),
            ...(raw !== undefined ? { message: deps.store.mask(raw).slice(0, MESSAGE_MAX) } : {}),
          };
        }
        if (!live()) return; // the page left: nobody to tell
        open();
        res.write(sseFrame("commons.done", { ...f, error }));
        res.end();
      },
    },
  };
  try {
    await deps.chat!(req, res, call);
  } finally {
    if (!res.writableEnded) res.end();
  }
}
