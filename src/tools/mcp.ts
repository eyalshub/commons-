import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { ApiError } from "../dashboard/api.ts";
import { readJson } from "../dashboard/http.ts";
import type { EventInput } from "../events.ts";
import { COOKBOOK_DESCRIPTION, cookbookPaths } from "./cookbook/schema.ts";
import { REACH_DESCRIPTION, reachPaths } from "./reach/reach.ts";
import { isMounted, SCHEMAS, type CallResult, type Mounted, type Tool } from "./server.ts";

/**
 * MCP over Streamable HTTP on the tool server: one stateless endpoint, JSON answers only, no sessions, no stream (GET → 405). This file is
 * the legacy era (clients that start with `initialize`); the 2026-07-28 era plugs in at `eraOf`. It has no tool knowledge of its own.
 */
export const MCP_PATH = "/tools/mcp";
export const LEGACY_VERSIONS = ["2025-03-26", "2025-06-18", "2025-11-25"] as const;
export const MODERN_VERSIONS = ["2026-07-28"] as const;
type Ctx = { client: string; tools: { callTool(tool: Tool, input: Record<string, unknown>, client: string, via: "mcp"): Promise<CallResult>; mounted: Mounted }; event: (e: EventInput) => void };
type Msg = { id?: unknown; method: string; params?: Record<string, unknown> };

const BODY_LIMIT = 64 * 1024;
const HEADERS = { "content-type": "application/json", "cache-control": "no-store" };
const VERSION = (JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string }).version;
const PATHS = (m: Mounted) => ({ ...(m.reach ? reachPaths() : {}), ...(m.cookbook ? cookbookPaths() : {}) }) as Record<string, { post: { operationId: string; description: string; requestBody: { content: { "application/json": { schema: Record<string, unknown> } } } } }>;

/** The mounted tools in a fixed order: reach, then cookbook, each in its paths object's order. */
export function toolList(mounted: Mounted) {
  return Object.values(PATHS(mounted)).map(({ post }) => ({
    name: post.operationId,
    description: post.description,
    inputSchema: post.requestBody.content["application/json"].schema,
    annotations: { readOnlyHint: true as const },
  }));
}

/** Which era a request belongs to. Only the legacy era exists yet; the modern `_meta` falls through to it. */
const eraOf = (_msg: Msg): "legacy" => "legacy";

const send = (res: ServerResponse, status: number, body?: unknown) => {
  res.writeHead(status, HEADERS);
  res.end(body === undefined ? undefined : JSON.stringify(body));
  return true as const;
};
const isMsg = (v: unknown): v is Msg => typeof v === "object" && v !== null && !Array.isArray(v) && (v as Msg & { jsonrpc?: unknown }).jsonrpc === "2.0" && typeof (v as Msg).method === "string";
const validId = (id: unknown) => id === null || typeof id === "string" || typeof id === "number";

export async function handleMcp(req: IncomingMessage, res: ServerResponse, ctx: Ctx): Promise<true> {
  const { mounted } = ctx.tools;
  const fail = (status: number, code: number, message: string, method = "-", id: unknown = null, data?: unknown) => {
    if (status === 400 || status === 404) ctx.event({ kind: "error", code: "tools.mcp", owner: "client", retry: "never", message: `JSON-RPC ${code} on ${method}: ${message}` });
    return send(res, status, { jsonrpc: "2.0", id, error: { code, message, ...(data === undefined ? {} : { data }) } });
  };
  if (req.method !== "POST") {
    res.setHeader("allow", "POST");
    return send(res, 405, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "POST only: this server offers no stream" } });
  }
  if (req.headers.origin !== undefined) return send(res, 403, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "a request with an Origin is refused" } });

  let msg: unknown;
  try {
    msg = await readJson(req, BODY_LIMIT);
  } catch (e) {
    if (!(e instanceof ApiError)) throw e;
    return fail(e.status, e.status === 400 ? -32700 : -32600, e.message);
  }
  if (!isMsg(msg) || ("id" in msg && !validId(msg.id))) return fail(400, -32600, "not a single JSON-RPC 2.0 request");
  const { method } = msg;
  if (!("id" in msg)) return send(res, 202); // any notification
  const id = msg.id;
  const ok = (result: unknown) => send(res, 200, { jsonrpc: "2.0", id, result });

  const era = eraOf(msg);
  const asked = req.headers["mcp-protocol-version"];
  if (era === "legacy" && method !== "initialize" && asked !== undefined && !(LEGACY_VERSIONS as readonly string[]).includes(String(asked)))
    return fail(400, -32022, "unsupported protocol version", method, id, { supported: LEGACY_VERSIONS, requested: asked });

  const params = msg.params ?? {};
  switch (method) {
    case "initialize": {
      const want = params.protocolVersion;
      return ok({
        protocolVersion: (LEGACY_VERSIONS as readonly string[]).includes(want as string) ? want : LEGACY_VERSIONS[2],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "commons", version: VERSION },
        instructions: [mounted.reach && REACH_DESCRIPTION, mounted.cookbook && COOKBOOK_DESCRIPTION].filter(Boolean).join(" "),
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: toolList(mounted) });
    case "tools/call": {
      const name = params.name;
      if (typeof name !== "string" || !isMounted(name, mounted)) return send(res, 200, { jsonrpc: "2.0", id, error: { code: -32602, message: `unknown tool: ${String(name)}` } });
      const parsed = SCHEMAS[name].safeParse(params.arguments ?? {});
      if (!parsed.success) {
        const text = parsed.error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)).join("; ");
        return ok({ content: [{ type: "text", text }], isError: true });
      }
      const out = await ctx.tools.callTool(name, parsed.data as Record<string, unknown>, ctx.client, "mcp");
      const isError = out.status !== 200 || (out.body as { ok?: unknown }).ok === false; // reach answers 200 with ok: false when it failed
      return ok({ content: [{ type: "text", text: JSON.stringify(out.body) }], structuredContent: out.body, isError });
    }
    default:
      return fail(404, -32601, "method not found", method, id);
  }
}
