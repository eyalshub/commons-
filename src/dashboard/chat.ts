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
  .refine((b) => b.messages.at(-1)?.role === "user", { message: "the last message must be the user's", path: ["messages"] });

/** One server-sent event. */
export const sseFrame = (event: string, data: unknown): string => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

/**
 * POST /_commons/api/v1/chat (G1): the body validated (400 naming the field), then the /v1 pipeline in-process under the app profile.
 * A refusal before the provider answers is JSON with its own status; otherwise one 200 event stream carrying the provider's frames.
 */
export async function chatRoute(deps: DashboardDeps, req: IncomingMessage, res: ServerResponse, body: unknown): Promise<void> {
  const b = parse(ChatBody, body);
  const matched = appProfile(deps.config);
  // set before any head, so the pipeline's JSON refusals carry them too
  for (const [k, v] of Object.entries({ ...SECURITY, "cache-control": "no-store" })) res.setHeader(k, v);
  const call: AppCall = {
    matched,
    headers: { "content-type": "application/json", accept: "text/event-stream", [matched.profile.session_header ?? APP_SESSION_HEADER]: b.chat_id },
    body: JSON.stringify({ model: b.model, messages: b.messages, stream: true }),
    sink: {
      // the provider's status and content type are not passed on (an upstream error body is Task 7's commons.error)
      writeHead: () => {
        if (!res.headersSent) res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "x-accel-buffering": "no" });
      },
      write: (chunk) => void res.write(chunk),
      end: () => {}, // the route ends the response below
    },
    facts: { route() {}, memory() {}, done() {} },
  };
  try {
    await deps.chat!(req, res, call);
  } finally {
    if (!res.writableEnded) res.end();
  }
}
