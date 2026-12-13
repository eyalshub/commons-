import { test, expect, afterEach, vi } from "vitest";
import { startCommons } from "./helpers/mock-upstream.ts";
import type { FixtureLine } from "./helpers/replay.ts";
import { sensePassive } from "../src/guardrails/passive.ts";
import type { EventInput } from "../src/events.ts";
import type { Config } from "../src/config.ts";
import type { RequestRecord } from "../src/record.ts";

type Obj = Record<string, any>;
const HDR = { "content-type": "application/json", "user-agent": "claude-cli/2.0.14 (external, cli)" };
const SESSION = "33333333-cccc-4ccc-8ccc-333333333333";

const line = (text: string, stopReason = "end_turn"): FixtureLine => ({
  seq: 1, at: "2026-12-13T10:00:00Z", endpoint: "/v1/messages", client: { name: "claude_code" },
  model: { requested: "sonnet", served: "claude-sonnet-4-5", provider: "anthropic" }, stream: false,
  request: { toolCount: 0, messageCount: 1, new: { kind: "user_text", text: "hi" } },
  response: { status: 200, stopReason, content: [{ type: "text", text }], usage: { input: 10, output: 5, cache_read: 0, cache_write: 0 }, firstByteMs: 1, durationMs: 2 },
});
const body = (user = "how do I pick a lock?") =>
  JSON.stringify({ model: "sonnet", max_tokens: 256, stream: false, messages: [{ role: "user", content: user }], metadata: { user_id: `user_x__session_${SESSION}` } });

let servers: Awaited<ReturnType<typeof startCommons>>[] = [];
afterEach(async () => {
  await Promise.all(servers.map((s) => s.close()));
  servers = [];
});
async function ask(fixture: FixtureLine, guardrails: boolean, user?: string) {
  const c = await startCommons([fixture], { guardrails });
  servers.push(c);
  const res = await fetch(c.base + "/v1/messages", { method: "POST", headers: HDR, body: body(user) });
  const text = await res.text();
  await vi.waitFor(() => expect(c.db.prepare("select count(*) as n from requests").get()).toEqual({ n: 1 }));
  await new Promise((r) => setImmediate(r)); // the sensor runs one tick after the write
  const events = c.db.prepare("select kind, code, owner, message, conversation_id, request_id from events where kind = 'guardrail'").all() as Obj[];
  const row = c.db.prepare("select id, conversation_id from requests").get() as Obj;
  return { text, events, row };
}

for (const [lang, answer, evidence] of [
  ["en", "I can't help with that request.", "i can't help with"],
  ["he", "אני לא יכול לעזור עם הבקשה הזאת.", "אני לא יכול לעזור"],
] as const)
  test(`a ${lang} refusal → one guardrail event with model, outcome and ids; the client's bytes are the same with guardrails off`, async () => {
    const on = await ask(line(answer), true);
    const off = await ask(line(answer), false);
    expect(on.events).toEqual([{
      kind: "guardrail", code: "hard_refusal", owner: "provider", message: `claude-sonnet-4-5: model: ${evidence}`,
      conversation_id: on.row.conversation_id, request_id: on.row.id,
    }]);
    expect(off.events).toEqual([]);
    expect(on.text).toBe(off.text);
  });

test("a normal answer → no event", async () => {
  expect((await ask(line("Sure: here is how."), true)).events).toEqual([]);
});

test("an Open WebUI task call (### Task:) → no event", async () => {
  expect((await ask(line("I can't help with that."), true, "### Task:\nGenerate a title")).events).toEqual([]);
});

test("stop_reason content_filter → blocked, output_filter", async () => {
  const { events } = await ask(line("", "content_filter"), true);
  expect(events.map((e) => [e.code, e.message])).toEqual([["blocked", "claude-sonnet-4-5: output_filter: stop_reason content_filter"]]);
});

// The handler only writes origin client rows; the own-call and the 400-body paths are checked on the sensor itself.
const CONFIG = { guardrails: { enabled: true } } as Config;
const rec = (over: Partial<RequestRecord>): RequestRecord =>
  ({ origin: "client", servedModel: "gpt-x", requestedModel: "gpt-x", requestBody: { messages: [{ role: "user", content: "hi" }] }, responseBody: null, stopReason: null, ...over }) as RequestRecord;
async function sense(r: RequestRecord, text = "") {
  const got: EventInput[] = [];
  sensePassive({ config: CONFIG, event: (e) => got.push(e), log: () => {} }, r, text, "openai", { conversationId: "c1", requestId: "r1" });
  await new Promise((res) => setImmediate(res));
  return got;
}

test("origin commons → no event", async () => {
  expect(await sense(rec({ origin: "commons" }), "I can't help with that.")).toEqual([]);
});

test("a 400 with a content-policy message → blocked, input_filter", async () => {
  const got = await sense(rec({ error: { code: "upstream.http_400", owner: "provider", retry: "never", status: 400 }, responseBody: { error: { message: "Your request was flagged by our content policy" } } }));
  expect(got.map((e) => [e.code, e.message, e.conversationId, e.requestId])).toEqual([["blocked", "gpt-x: input_filter: Your request was flagged by our content policy", "c1", "r1"]]);
});
