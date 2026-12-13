import { afterEach, describe, expect, test } from "vitest";
import { Catalog } from "../src/catalog.ts";
import { checkClient, RateWindow } from "../src/client-limits.ts";
import type { ClientProfile, Config } from "../src/config.ts";
import type { DatabaseSync } from "node:sqlite";
import { openDb } from "../src/db.ts";
import { startRun } from "../src/runs.ts";
import { spentTodayAll } from "../src/dashboard/spend.ts";
import { startCommons } from "./helpers/mock-upstream.ts";
import type { FixtureLine } from "./helpers/replay.ts";

const NOW = new Date("2026-12-10T12:00:00Z");

test("RateWindow: rpm 2 lets two through, refuses the third with the seconds left, frees after 60 s; a refusal is not recorded", () => {
  const w = new RateWindow();
  expect(w.hit("hermes", 2, 0)).toBeNull();
  expect(w.hit("hermes", 2, 1000)).toBeNull();
  expect(w.hit("hermes", 2, 2000)).toBe(58);
  expect(w.hit("hermes", 2, 59_999)).toBe(1); // at least 1
  expect(w.hit("other", 2, 2000)).toBeNull(); // each profile has its own window
  expect(w.hit("hermes", 2, 60_001)).toBeNull(); // t=0 left the window; the refusals at 2000 and 59999 never entered it
});

test("budget counts this profile's client rows by their own profile, and Commons's own calls in its conversations", () => {
  const db = openDb(":memory:");
  const config = { timezone: "UTC", providers: {}, models: [], aliases: {}, defaults: {} } as unknown as Config;
  const run = startRun(db, config, "serve", null);
  db.prepare("insert into conversations(id, conversation_key, client, first_at, last_at) values ('cv_h', 'h', 'x', '2026-12-01', '2026-12-01'), ('cv_o', 'o', 'x', '2026-12-01', '2026-12-01'), ('cv_n', 'n', 'x', '2026-12-01', '2026-12-01')").run();
  // cv_n was first seen with no token: its meta profile is null, yet hermes rows in it still count
  db.prepare("insert into conversation_meta(conversation_id, profile, project_source) values ('cv_h', 'hermes', 'none'), ('cv_o', 'other', 'none'), ('cv_n', null, 'none')").run();
  let seq = 0;
  const row = (conversation: string, origin: string, usd: number, profile: string | null) => {
    const id = `req_${++seq}`;
    db.prepare(`insert into requests(id, conversation_id, seq, at, endpoint, origin, requested_model, served_model, served_provider, stream, cost_usd, duration_ms)
        values (?, ?, ?, '2026-12-10T08:00:00Z', 'messages', ?, 'm', 'm', 'p', 0, ?, 1)`).run(id, conversation, seq, origin, usd);
    db.prepare("insert into request_meta(request_id, run_id, ok, profile, provider_kind) values (?, ?, 1, ?, 'anthropic')").run(id, run.id, profile);
  };
  row("cv_h", "client", 0.6, "hermes");
  row("cv_h", "commons", 0.5, null); // own call in a hermes conversation
  row("cv_h", "client", 3, "other"); // another profile in a conversation hermes started: not hermes's
  row("cv_n", "client", 0.4, "hermes");
  row("cv_n", "client", 7, null); // the tokenless first row
  row("cv_o", "client", 5, "other");
  expect(spentTodayAll(db, "UTC", NOW, undefined, "hermes")).toBeCloseTo(1.5, 9);

  const deps = { db, config, catalog: new Catalog(config), window: new RateWindow() };
  const profile = (limits: ClientProfile["limits"]): ClientProfile => ({ token: "t", mode: "agent", side_models: [], limits });
  const r = checkClient(deps, "hermes", profile({ daily_usd: 1 }), NOW);
  expect(r?.status).toBe(403);
  expect(r?.code).toBe("client_spend_cap");
  expect(r?.message).toMatch(/^Daily spending limit reached: clients\.hermes\.limits\.daily_usd: \$1\.5000 spent today \(UTC\) of the \$1\.00 limit\. Raise it in commons\.yaml and restart serve\.$/);
  expect(checkClient(deps, "other", profile({ daily_usd: 9 }), NOW)).toBeNull();
  const rate = checkClient(deps, "other", profile({ rpm: 1 }), NOW) ?? checkClient(deps, "other", profile({ rpm: 1 }), NOW);
  expect(rate).toMatchObject({ status: 429, code: "client_rate_limit", retryAfter: 60 });
});

test("a budget query error is logged and passes, and the rate cap still holds", () => {
  const db = { prepare: () => { throw new Error("disk I/O error"); } } as unknown as DatabaseSync;
  const config = { timezone: "UTC", providers: {}, models: [], aliases: {}, defaults: {} } as unknown as Config;
  const logged: string[] = [];
  const deps = { db, config, catalog: new Catalog(config), window: new RateWindow(), log: (e: { code: string }) => logged.push(e.code) };
  const p: ClientProfile = { token: "t", mode: "agent", side_models: [], limits: { daily_usd: 1, rpm: 1 } };
  expect(checkClient(deps, "hermes", p, NOW)).toBeNull();
  expect(checkClient(deps, "hermes", p, NOW)).toMatchObject({ status: 429 });
  expect(logged).toEqual(["client_limits.check_failed", "client_limits.check_failed"]);
});

describe("the request path", () => {
  const answer: FixtureLine = {
    seq: 1, at: "2026-10-18T10:00:00Z", endpoint: "/v1/messages", client: { name: "claude_code" },
    model: { requested: "sonnet", served: "claude-sonnet-4-5", provider: "anthropic" }, stream: false,
    request: { toolCount: 0, messageCount: 1, new: { kind: "user_text", text: "hi" } },
    response: { status: 200, stopReason: "end_turn", content: [{ type: "text", text: "hello" }], usage: { input: 10, output: 5, cache_read: 0, cache_write: 0 }, firstByteMs: 1, durationMs: 2 },
  };
  const body = JSON.stringify({ model: "sonnet", max_tokens: 64, messages: [{ role: "user", content: "hi" }] });
  const HERMES = "hermes-token-0123456789";
  const OTHER = "other-token-0123456789";
  let c: Awaited<ReturnType<typeof startCommons>>;
  const start = async (limits: ClientProfile["limits"]) => {
    c = await startCommons([answer, answer, answer, answer], {
      clients: {
        hermes: { token: HERMES, mode: "agent", side_models: [], limits },
        other: { token: OTHER, mode: "agent", side_models: [] },
      },
    });
  };
  afterEach(() => c?.close());
  const post = (token: string | null, path = "/v1/messages") =>
    fetch(c.base + path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { "x-api-key": token } : {}) }, body });
  const hermesSpent = (usd: number) => {
    c.db.prepare("insert into conversations(id, conversation_key, client, first_at, last_at) values ('cv_h', 'k', 'x', '2026-01-01', '2026-01-01')").run();
    c.db.prepare("insert into conversation_meta(conversation_id, profile, project_source) values ('cv_h', 'hermes', 'none')").run();
    c.db.prepare(`insert into requests(id, conversation_id, seq, at, endpoint, origin, requested_model, served_model, served_provider, stream, cost_usd, duration_ms)
      values ('req_h', 'cv_h', 1, ?, 'messages', 'client', 'm', 'm', 'p', 0, ?, 1)`).run(new Date().toISOString(), usd);
    c.db.prepare("insert into request_meta(request_id, run_id, ok, profile, provider_kind) values ('req_h', ?, 1, 'hermes', 'anthropic')").run(c.run.id);
  };
  const rows = () => (c.db.prepare("select count(*) as n from requests where conversation_id != 'cv_h'").get() as { n: number }).n;

  test("over daily_usd: 403 client_spend_cap, no row, no upstream call, one refusal event", async () => {
    await start({ daily_usd: 1 });
    hermesSpent(1.5);
    const r = await post(HERMES);
    expect(r.status).toBe(403);
    expect(((await r.json()) as { error: { type: string } }).error.type).toBe("client_spend_cap");
    expect(rows()).toBe(0);
    expect(c.mock.calls).toHaveLength(0);
    expect(c.events().filter((e) => e.code === "client_spend_cap").map((e) => e.kind)).toEqual(["refusal"]);
  });

  test("over rpm: the third request in a minute gets 429 with Retry-After ≥ 1", async () => {
    await start({ rpm: 2 });
    expect((await post(HERMES)).status).toBe(200);
    expect((await post(HERMES)).status).toBe(200);
    const r = await post(HERMES);
    expect(r.status).toBe(429);
    expect(Number(r.headers.get("retry-after"))).toBeGreaterThanOrEqual(1);
    expect(((await r.json()) as { error: { type: string } }).error.type).toBe("client_rate_limit");
  });

  test("count_tokens is not counted", async () => {
    await start({ rpm: 1 });
    expect((await post(HERMES, "/v1/messages/count_tokens")).status).toBe(200);
    expect((await post(HERMES)).status).toBe(200);
  });

  test("no limits: served, and a request with no token passes while hermes is capped", async () => {
    await start({ daily_usd: 1 });
    hermesSpent(1.5);
    expect((await post(OTHER)).status).toBe(200);
    expect((await post(null)).status).toBe(200);
  });
});
