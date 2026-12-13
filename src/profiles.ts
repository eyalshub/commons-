import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingHttpHeaders } from "node:http";
import type { Format } from "./catalog.ts";
import type { ClientProfile, Config } from "./config.ts";

export type Matched = { name: string; profile: ClientProfile };

export const digest = (s: string) => createHash("sha256").update(s).digest();

/** Each inbound token (x-api-key and Authorization: Bearer; either may match) against every profile token, by sha256 and timingSafeEqual; null when none matches. */
export function matchProfile(config: Config, headers: IncomingHttpHeaders): Matched | null {
  const key = headers["x-api-key"];
  // both headers are tried: Claude Code may send ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN together
  const sent = [typeof key === "string" ? key : "", /^Bearer\s+(\S+)$/i.exec(headers.authorization ?? "")?.[1] ?? ""].filter(Boolean).map(digest);
  let found: Matched | null = null;
  for (const [name, profile] of Object.entries(config.clients))
    for (const s of sent) if (profile.token && timingSafeEqual(s, digest(profile.token)) && !found) found = { name, profile };
  return found;
}

/** The Commons App's profile: reached only through the dashboard session (POST /_commons/api/v1/chat), never by a /v1 token. */
export const APP_PROFILE = "app";
/** The header the app chat route sets to the tab's chat id; identify reads it as the chat's session header. */
export const APP_SESSION_HEADER = "x-commons-chat-id";

/** clients.app in chat mode with its session header defaulted; absent, the built-in shares Open WebUI's project so memories are shared (spec §10a). */
export function appProfile(config: Config): Matched {
  const own = Object.hasOwn(config.clients, APP_PROFILE) ? config.clients[APP_PROFILE] : undefined;
  const profile: ClientProfile = own
    ? { ...own, mode: "chat", project: own.project ?? "personal", session_header: own.session_header ?? APP_SESSION_HEADER }
    : { mode: "chat", project: config.clients.openwebui?.project ?? "personal", side_models: [], session_header: APP_SESSION_HEADER };
  return { name: APP_PROFILE, profile };
}

/** What Settings and the chat warning show (§10a): is clients.app written, its project, and whether it matches openwebui's (null: no openwebui profile). Never a token. */
export function appProfileState(config: Config): { present: boolean; project: string; openwebui: { present: boolean; project: string | null }; shared: boolean | null } {
  const project = appProfile(config).profile.project!;
  const ow = Object.hasOwn(config.clients, "openwebui") ? config.clients.openwebui : undefined;
  const owProject = ow?.project ?? null;
  return { present: Object.hasOwn(config.clients, APP_PROFILE), project, openwebui: { present: !!ow, project: owProject }, shared: ow ? project === owProject : null };
}

/** Provider keys and profile tokens: the masker's own-secret list. */
export function ownSecrets(config: Config): string[] {
  return [...Object.values(config.providers).map((p) => p.key), ...Object.values(config.clients).map((c) => c.token), config.routing?.jev?.key].filter((k): k is string => !!k);
}

/** Each UI's own memory block in a chat-mode system prompt (Stage 0, docs/notes/chat-clients.md); a match sets request_meta.ui_memory. */
export const UI_MEMORY_PATTERNS: Record<string, RegExp[]> = {
  openwebui: [/<memory_context>[\s\S]*?<\/memory_context>/],
  librechat: [], // none observed
};

/** Each UI's task prompts (titles, tags, follow-ups, Open WebUI's web-search answer) as the newest user text: a side call in chat mode on any model (Stage 0). */
export const UI_TASK_PATTERNS: Record<string, RegExp[]> = {
  openwebui: [/^### Task:/],
  librechat: [/^Provide a concise, 5-word-or-less title for the conversation/],
};

/** True when the system prompt (OpenAI system/developer messages, or Anthropic `system`) holds any UI's memory block. */
export function uiMemory(body: Record<string, unknown>, format: Format): boolean {
  const system =
    format === "openai"
      ? ((body.messages as { role?: string; content?: unknown }[] | undefined) ?? []).filter((m) => m?.role === "system" || m?.role === "developer").map((m) => m.content)
      : body.system;
  const text = JSON.stringify(system ?? null);
  return Object.values(UI_MEMORY_PATTERNS).some((patterns) => patterns.some((re) => re.test(text)));
}
