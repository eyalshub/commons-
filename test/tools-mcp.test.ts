import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, expect } from "vitest";
import type { RunResult, Runner } from "../src/tools/reach/reach.ts";
import { buildCorpus } from "../src/tools/cookbook/import.ts";
import { openCookbook } from "../src/tools/cookbook/cookbook.ts";
import { startCommons } from "./helpers/mock-upstream.ts";

const TOKEN = "t".repeat(16);
const AUTH = { authorization: `Bearer ${TOKEN}` };
const CLIENTS = { ui: { token: TOKEN, mode: "chat" as const, side_models: [] } };
type Doc = Record<string, any>;
const reachDoc = (extra: Doc = {}): Doc => ({ schema_version: 1, ok: true, channel: "github", action: "read", backend: "api", items: [{ title: "a", text: "hello" }], error: null, ...extra });
const result = (doc: Doc, code = 0): RunResult => ({ stdout: JSON.stringify(doc), stderr: "", code, timedOut: false });
const fakeRunner = (answer: () => RunResult = () => result(reachDoc())): Runner => async () => answer();

const up = (runner: Runner = fakeRunner(), mcp = true) => startCommons([], { clients: CLIENTS, tools: { enabled: true }, runner, mcp });
type Harness = Awaited<ReturnType<typeof up>>;
const rpc = (a: Harness, body: unknown, headers: Record<string, string> = AUTH) =>
  fetch(`${a.base}/tools/mcp`, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const call = (id: unknown, method: string, params?: unknown) => ({ jsonrpc: "2.0", id, method, ...(params === undefined ? {} : { params }) });
const names = (r: Doc) => r.result.tools.map((t: Doc) => t.name);
const GH = { url: "https://github.com/a/b" };

test("initialize answers the asked legacy version, else 2025-11-25, and never a session id", async () => {
  const a = await up();
  try {
    for (const [asked, answered] of [["2025-06-18", "2025-06-18"], ["2025-03-26", "2025-03-26"], ["2024-11-05", "2025-11-25"]]) {
      const r = await rpc(a, call(1, "initialize", { protocolVersion: asked, capabilities: {}, clientInfo: { name: "t", version: "1" } }));
      expect(r.status).toBe(200);
      expect(r.headers.get("mcp-session-id")).toBeNull();
      const b = (await r.json()) as Doc;
      expect(b.result.protocolVersion).toBe(answered);
      expect(b.result.capabilities.tools.listChanged).toBe(false);
      expect(b.result.serverInfo.name).toBe("commons");
    }
  } finally {
    await a.close();
  }
});

test("notifications return 202 with no body", async () => {
  const a = await up();
  try {
    const r = await rpc(a, { jsonrpc: "2.0", method: "notifications/initialized" });
    expect(r.status).toBe(202);
    expect(await r.text()).toBe("");
  } finally {
    await a.close();
  }
});

test("tools/list lists the mounted tools in a fixed order; works without initialize", async () => {
  const a = await up();
  try {
    const one = (await (await rpc(a, call(1, "tools/list"))).json()) as Doc;
    const two = (await (await rpc(a, call(2, "tools/list"))).json()) as Doc;
    expect(names(one)).toEqual(["reach_read", "reach_search", "reach_subtitle"]);
    for (const t of one.result.tools) {
      expect(t.description.length).toBeGreaterThan(0);
      expect(t.inputSchema.type).toBe("object");
    }
    expect(one.result).toEqual(two.result);
  } finally {
    await a.close();
  }
});

test("tools/list with only the cookbook mounted lists the cookbook tools; a reach call is -32602", async () => {
  const fix = (f: string) => join(import.meta.dirname, "..", "fixtures", "cookbook", f);
  const out = join(mkdtempSync(join(tmpdir(), "tools-mcp-cookbook-")), "cookbook.db");
  buildCorpus({ recipesCsv: fix("RAW_recipes.csv"), interactionsCsv: fix("RAW_interactions.csv"), pages: JSON.parse(readFileSync(fix("pages.json"), "utf8")), out, now: new Date("2026-11-17T00:00:00Z") });
  const a = await startCommons([], { clients: CLIENTS, cookbook: openCookbook(out, 20000), mcp: true });
  try {
    expect(names((await (await rpc(a, call(1, "tools/list"))).json()) as Doc)).toEqual(["dish_lookup", "pantry_match", "cookbook_read"]);
    const r = (await (await rpc(a, call(2, "tools/call", { name: "reach_read", arguments: GH }))).json()) as Doc;
    expect(r.error.code).toBe(-32602);
  } finally {
    await a.close();
  }
});

test("tools/call gives the same body as the OpenAPI route, and the event says via mcp", async () => {
  const a = await up();
  try {
    const open = await fetch(`${a.base}/tools/reach_read`, { method: "POST", headers: { "content-type": "application/json", ...AUTH }, body: JSON.stringify(GH) });
    const r = (await (await rpc(a, call(1, "tools/call", { name: "reach_read", arguments: GH }))).json()) as Doc;
    expect(r.result.structuredContent).toEqual(await open.json());
    expect(r.result.content[0].text).toBe(JSON.stringify(r.result.structuredContent));
    expect(r.result.isError).toBe(false);
    const vias = a.events().filter((e) => e.code === "tools.reach").map((e) => JSON.parse(e.json).via);
    expect(vias).toEqual(["openapi", "mcp"]);
  } finally {
    await a.close();
  }
});

test("a failed reach is isError; invalid arguments are an isError result naming the field", async () => {
  const a = await up(fakeRunner(() => result(reachDoc({ ok: false, error: { code: "x", message: "no" } }), 1)));
  try {
    const bad = (await (await rpc(a, call(1, "tools/call", { name: "reach_read", arguments: GH }))).json()) as Doc;
    expect(bad.result.isError).toBe(true);
    const none = (await (await rpc(a, call(2, "tools/call", { name: "reach_read" }))).json()) as Doc;
    expect(none.result.isError).toBe(true);
    expect(none.result.content[0].text).toContain("url");
  } finally {
    await a.close();
  }
});

test("ids are echoed unchanged, null included", async () => {
  const a = await up();
  try {
    for (const id of [0, "a", null]) {
      const r = await rpc(a, call(id, "ping"));
      expect(r.status).toBe(200);
      expect(await r.json()).toEqual({ jsonrpc: "2.0", id, result: {} });
    }
  } finally {
    await a.close();
  }
});

test("protocol errors: status, code, and one tools.mcp event naming the code and method", async () => {
  const a = await up();
  try {
    const code = async (r: Response) => ((await r.json()) as Doc).error.code;
    const arr = await rpc(a, [call(1, "ping")]);
    expect([arr.status, await code(arr)]).toEqual([400, -32600]);
    const junk = await rpc(a, "not json");
    expect([junk.status, await code(junk)]).toEqual([400, -32700]);
    const old = await rpc(a, { ...call(1, "ping"), jsonrpc: "1.0" });
    expect([old.status, await code(old)]).toEqual([400, -32600]);
    const unknown = await rpc(a, call(1, "no/such"));
    expect([unknown.status, await code(unknown)]).toEqual([404, -32601]);
    const disc = await rpc(a, call(1, "server/discover"));
    expect([disc.status, await code(disc)]).toEqual([404, -32601]);
    expect((await rpc(a, call(1, "ping"), { ...AUTH, "mcp-protocol-version": "2024-01-01" })).status).toBe(400);
    const ev = a.events().filter((e) => e.code === "tools.mcp");
    expect(ev).toHaveLength(6);
    expect(ev.some((e) => e.message.includes("-32601") && e.message.includes("no/such"))).toBe(true);
    expect(ev.every((e) => e.kind === "error" && e.owner === "client")).toBe(true);
  } finally {
    await a.close();
  }
});

test("transport rules: GET and DELETE 405, an Origin 403, no token 401 with a tools.auth event, mcp off 404", async () => {
  const a = await up();
  try {
    for (const method of ["GET", "DELETE"]) expect((await fetch(`${a.base}/tools/mcp`, { method, headers: AUTH })).status).toBe(405);
    const o = await rpc(a, call(1, "ping"), { ...AUTH, origin: "http://evil.example" });
    expect(o.status).toBe(403);
    expect(((await o.json()) as Doc).id).toBeNull();
    expect((await rpc(a, call(1, "ping"), {})).status).toBe(401);
    expect(a.events().filter((e) => e.code === "tools.auth")).toHaveLength(1);
  } finally {
    await a.close();
  }
  const off = await up(fakeRunner(), false);
  try {
    expect((await rpc(off, call(1, "ping"))).status).toBe(404);
  } finally {
    await off.close();
  }
});
