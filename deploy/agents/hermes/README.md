# Hermes on Commons (C1)

Hermes Agent runs on the host (its own install, `HERMES_HOME` = `%LOCALAPPDATA%\hermes`), talks to the user over Telegram and runs cron jobs. Since 2026-12-10 its only configured model provider is Commons. This is contract C1 only ([`../AGENTS.md`](../AGENTS.md)): Hermes keeps its terminal and file tools on the host, and sandboxing it is a separate decision (spec §C5).

```
Telegram ─▶ Hermes gateway (python, task "Hermes_Gateway", logon + 30 s)
              cron jobs (catch_up_missed: true)
              │ token: COMMONS_HERMES_TOKEN       header x-commons-project: hermes
              │ session-id header → one Commons conversation per Hermes session
              ▼
            Commons 127.0.0.1:4000/v1 (task "Commons serve", logon)
              clients.hermes: mode agent, limits daily_usd 0.5, rpm 30
              ▼
            OpenRouter → deepseek/deepseek-v4-flash
```

## What is connected

| Side | What | Where |
|---|---|---|
| Commons | `clients.hermes: { token: $COMMONS_HERMES_TOKEN, mode: agent, limits: { daily_usd: 0.5, rpm: 30 } }` | `commons.yaml` (the user's, never committed) |
| Commons | `hermes` in `memory.skip_projects`: Hermes chats are recorded but never reflected into memory | `commons.yaml` |
| Hermes | the config block below; backup of the pre-Commons config: `config.yaml.before-commons` (2026-12-10 16:04) | `HERMES_HOME\config.yaml` |
| Hermes | `COMMONS_HERMES_TOKEN` (the same value as in Commons' `.env`) | `HERMES_HOME\.env` |

The Hermes config, in shape (no values that are secret; the token is read from the named variable):

```yaml
model:
  default: deepseek/deepseek-v4-flash
  provider: commons
  base_url: http://127.0.0.1:4000/v1
  api_mode: chat_completions
providers:
  commons:
    api: http://127.0.0.1:4000/v1
    key_env: COMMONS_HERMES_TOKEN
    transport: chat_completions
    default_model: deepseek/deepseek-v4-flash
    context_length: 131072
    discover_models: false
    extra_headers:
      x-commons-project: hermes
    session_affinity_header: session-id
```

On the dashboard Hermes shows as client `other` (the client name comes from the User-Agent) and project `hermes` (the header). No cron job sets its own model, so every job uses the default above.

## Limits, and what Hermes does when Commons says no

Read from `hermes-agent/` (v0.22.5, read only) on 2026-12-13. Hermes retries in its own loop (`agent.api_max_retries`, default 3; the OpenAI SDK's own retries are off), and no `fallback_providers` is configured, so a refusal never moves to another provider.

| Commons answers | Hermes classifies it as | What happens |
|---|---|---|
| 403 `client_spend_cap` (over `daily_usd`) | `billing`: the message starts `Daily spending limit reached:`, and Hermes' `_status_403` reads a 403 containing `"spending limit"` as billing (before 2026-12-13 it matched nothing and read as `auth`, an API-key error) | Not retried; the turn ends with Hermes' billing message. A cron job fails and its failure notice goes to Telegram |
| 429 `client_rate_limit` + `Retry-After` (over `rpm`) | `rate_limit` | Waits `Retry-After` (≤ 60 s here; Hermes caps it at 600 s), up to 3 retries; then the turn ends with a "max retries" message. Not in the auto-recovery ladder |
| connection refused (serve down) | `timeout` (transport) | 3 retries with jittered backoff (2 s base), one client rebuild and 3 more, then the auto-recovery ladder: 5 cycles of 15/30/60/60/60 s with a visible countdown. Several minutes before the turn fails |

## Startup order

At logon "Commons serve" starts with no delay and listens about 20 s later; "Hermes_Gateway" starts 30 s after logon and its cron scheduler about 90 s after that (2026-12-13: Commons 09:17:55, Hermes cron 09:19:33). Hermes also rides out a refused connection for minutes (table above). The 2026-12-13 09:15 failure of `mathart-drafts` was not an order problem: the machine woke from sleep at 09:14:31, the old gateway ran the missed jobs at once, and the restart at 09:16:44 cut the run; the new gateway marked it `interrupted` and sent that notice to Telegram at 09:19:52.

## The OpenRouter key

`HERMES_HOME\.env` still holds `OPENROUTER_API_KEY` (C1 says no provider keys in the agent; removing it is the user's decision). What uses it:

| Feature | Uses the key today? | Without the key |
|---|---|---|
| Main chat and cron turns | No: provider `commons` | Unchanged |
| Side tasks (compression, session search, memory flush) | No: they run on the main provider; with a provider selected Hermes refuses to guess another one, also after a payment error | Unchanged |
| Vision (`vision` tool) | Not today (log: "Vision auto-detect: using main provider commons"). But if Hermes decides the main model cannot see images, it goes straight to OpenRouter, **bypassing Commons** | Vision only through Commons, so only with a model there that takes images |
| Image and video generation (OpenRouter plugins) | Only if an image/video toolset is enabled; none is in `platform_toolsets` | Not available |
| `hermes model` / `doctor` / `status` listings | Read the key to list OpenRouter models | Those listings skip OpenRouter |

No `openrouter` line appears in `logs\agent.log` after the switch (2026-12-10 16:05), other than plugin registration.

## How to check

```powershell
.\deploy\agents\hermes\check.ps1
```

Read only, seconds, no secret printed: Commons answers on :4000 (WARN if no `serve.ps1` watcher), the Hermes gateway task and process, the Hermes config points at Commons (WARN if `OPENROUTER_API_KEY` is named in its `.env` or a fallback provider is set), `clients.hermes` in `commons.yaml` with its limits, and the newest `hermes` request in `.commons\commons.db` with today's count and cost. Exit 1 on any FAIL. Tested 2026-12-13 against the live machine: 5 PASS, 2 WARN (no serve watcher; the OpenRouter key).

Live check (the user): send Hermes one Telegram message, then the dashboard's Requests page shows project `hermes`, model `deepseek/deepseek-v4-flash`, a cost of a fraction of a cent, far under the $0.50 cap. To push one cron job through by hand: `hermes cron run <job id or name>` (it runs on the next scheduler tick, within 60 s; `mathart-insights-11` is a script job with no model call, so pick one that runs the agent), then `check.ps1` shows the new request.
