import { test, expect } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Config } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import { APP_SESSION_HEADER, appProfile, appProfileState, matchProfile, ownSecrets } from "../src/profiles.ts";
import { RecordStore } from "../src/record.ts";

const config = {
  providers: { anthropic: { kind: "anthropic", key: "sk-ant-provider-key-1" }, local: { kind: "openai", url: "http://localhost:11434/v1" } },
  clients: {
    librechat: { token: "lc-token-0001", mode: "chat", project: "personal", side_models: [] },
    openwebui: { token: "ow-token-0002", mode: "chat", project: "personal", side_models: [] },
    claude: { token: "cc-token-0003", mode: "agent", side_models: [] },
  },
} as unknown as Config;

test("matchProfile: x-api-key and Bearer match; a wrong token, an empty token and no header return null", () => {
  expect(matchProfile(config, { "x-api-key": "lc-token-0001" })?.name).toBe("librechat");
  expect(matchProfile(config, { authorization: "Bearer ow-token-0002" })).toEqual({ name: "openwebui", profile: config.clients.openwebui });
  expect(matchProfile(config, { authorization: "bearer cc-token-0003" })?.name).toBe("claude");
  expect(matchProfile(config, { "x-api-key": "lc-token-0001x" })).toBeNull();
  expect(matchProfile(config, { authorization: "Bearer " })).toBeNull();
  expect(matchProfile(config, { "x-api-key": "" })).toBeNull();
  expect(matchProfile(config, {})).toBeNull();
  // a wrong x-api-key does not hide a right Bearer token, and the other way round (Claude Code with both env vars set)
  expect(matchProfile(config, { "x-api-key": "sk-ant-something-else", authorization: "Bearer cc-token-0003" })?.name).toBe("claude");
  expect(matchProfile(config, { "x-api-key": "cc-token-0003", authorization: "Bearer wrong" })?.name).toBe("claude");
  // a profile whose token expanded to "" (read-only commands) never matches
  const empty = { ...config, clients: { x: { token: "", mode: "chat", side_models: [] } } } as unknown as Config;
  expect(matchProfile(empty, { "x-api-key": "" })).toBeNull();
  expect(matchProfile(empty, { authorization: "Bearer" })).toBeNull();
});

test("profile tokens are masked in stored bodies (ownSecrets)", () => {
  expect(ownSecrets(config).sort()).toEqual(["cc-token-0003", "lc-token-0001", "ow-token-0002", "sk-ant-provider-key-1"]);
  const db = openDb(":memory:");
  const store = new RecordStore(db, { trajectoriesDir: join(mkdtempSync(join(tmpdir(), "cm-prof-")), "t"), storeBodies: "full", maskSecrets: true, ownSecrets: ownSecrets(config) });
  const identity = { conversationId: "cv_x", conversationKey: "k", client: "other" as const };
  store.write({
    identity, at: "2026-10-22T10:00:00Z", endpoint: "chat_completions", origin: "client", requestedModel: "m", servedModel: "m", servedProvider: "local", stream: false,
    requestBody: { messages: [{ role: "user", content: "my key is lc-token-0001 and ow-token-0002" }] }, responseBody: null, delta: null,
    usage: { input: null, output: null, cache_read: null, cache_write: null }, costUsd: null, firstByteMs: null, durationMs: 1, stopReason: null, error: null,
  });
  const row = db.prepare("select request_json from requests").get() as { request_json: string };
  expect(row.request_json).not.toContain("lc-token-0001");
  expect(row.request_json).not.toContain("ow-token-0002");
  expect(row.request_json).toContain("my key is *** and ***");
});

const withClients = (clients: Record<string, unknown>) => ({ ...config, clients }) as unknown as Config;

test("appProfile: built-in when absent; session_header defaulted; appProfileState shared true / false / null", () => {
  expect(APP_SESSION_HEADER).toBe("x-commons-chat-id");
  expect(appProfile(withClients({}))).toEqual({ name: "app", profile: { mode: "chat", project: "personal", side_models: [], session_header: "x-commons-chat-id" } });
  const own = withClients({ app: { mode: "agent", project: "work", side_models: ["commons-task"], limits: { rpm: 5 } }, openwebui: { token: "ow-token-0002", mode: "chat", project: "home", side_models: [] } });
  expect(appProfile(own)).toEqual({ name: "app", profile: { mode: "chat", project: "work", side_models: ["commons-task"], limits: { rpm: 5 }, session_header: "x-commons-chat-id" } });
  expect(appProfile(withClients({ app: { mode: "chat", project: "p", side_models: [], session_header: "x-tab" } })).profile.session_header).toBe("x-tab");
  expect(appProfileState(own)).toEqual({ present: true, project: "work", openwebui: { present: true, project: "home" }, shared: false });
  const same = withClients({ app: { mode: "chat", project: "home", side_models: [] }, openwebui: { token: "ow-token-0002", mode: "chat", project: "home", side_models: [] } });
  expect(appProfileState(same)).toMatchObject({ present: true, shared: true });
  expect(appProfileState(withClients({ app: { mode: "chat", project: "home", side_models: [] } }))).toEqual({ present: true, project: "home", openwebui: { present: false, project: null }, shared: null });
  // matchProfile never reaches a profile without a token
  expect(matchProfile(own, { authorization: "Bearer undefined" })).toBeNull();
  expect(matchProfile(own, {})).toBeNull();
});

test("appProfile: the built-in takes clients.openwebui's project; personal when openwebui is absent or sets none", () => {
  const home = withClients({ openwebui: { token: "ow-token-0002", mode: "chat", project: "home", side_models: [] } });
  expect(appProfile(home).profile.project).toBe("home");
  expect(appProfileState(home)).toEqual({ present: false, project: "home", openwebui: { present: true, project: "home" }, shared: true });
  expect(appProfile(withClients({})).profile.project).toBe("personal");
  expect(appProfileState(withClients({}))).toEqual({ present: false, project: "personal", openwebui: { present: false, project: null }, shared: null });
  const none = withClients({ openwebui: { token: "ow-token-0002", mode: "agent", side_models: [] } });
  expect(appProfile(none).profile.project).toBe("personal");
  expect(appProfileState(none)).toMatchObject({ present: false, openwebui: { present: true, project: null }, shared: false });
});
