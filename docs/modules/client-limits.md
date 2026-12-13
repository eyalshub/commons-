# Module notes: client-limits

Files: `src/client-limits.ts`; changes in `src/config.ts` (`ClientProfile.limits`), `src/dashboard/spend.ts` (`spentTodayAll`'s `profile`), `src/server.ts` (step 3a0), `commons.example.yaml`. Tests: `test/client-limits.test.ts`, `test/config.test.ts` (one case). Roadmap row 11 (2026-12-09).

## 1. What it does

Each client profile can carry its own caps, beside the global `spend.hard_usd`:

```yaml
clients:
  hermes:
    token: $HERMES_TOKEN
    limits: { daily_usd: 1, rpm: 20 }
```

A request whose token matches a profile with `limits` is checked after identity and before the global spend check, so before any routing call. Over `daily_usd` today → **403 `client_spend_cap`**; its message starts `Daily spending limit reached:`, because Hermes reads a 403 containing "spending limit" as billing (any other 403 is an auth error to it). Over `rpm` in the last 60 s → **429 `client_rate_limit`** with a `Retry-After` header. Both go through the server's `refuse`: no request row, one `refusal` event. A client cap stops a runaway agent loop (Hermes cron) before it spends the day's global budget and blocks the other clients.

## 2. What it exports, and who uses it

- `type ClientRefusal = { status: 403 | 429; code: "client_spend_cap" | "client_rate_limit"; message: string; retryAfter?: number }`.
- `class RateWindow`: `hit(name, rpm, now = Date.now()): number | null`. `null` = under `rpm`, and the request is recorded; otherwise the seconds until a slot frees (`ceil` of the oldest time + 60 s − now, at least 1), and nothing is recorded. One window per profile name.
- `checkClient({ db, config, catalog, window, log? }, name, profile, now?): ClientRefusal | null`: budget first, then rate, so a request refused for budget never enters the window. A budget query error is logged (`client_limits.check_failed`) and counts as under the cap; the rate check still runs.
- `spentTodayAll(db, timeZone, now?, catalog?, profile?)` (spend.ts): with `profile`, the client rows whose own `request_meta.profile` is that profile, plus Commons's own calls (`origin = 'commons'`) in the conversations whose `conversation_meta.profile` is that profile.
- `Config.clients.<name>.limits?: { daily_usd?: number; rpm?: number }`: `daily_usd` ≥ 0, `rpm` a positive integer; a bad value is a `ConfigError` naming the field.
- `server.ts`: `ServerDeps.clientWindow?: RateWindow`, made on first use.

## 3. Decisions not in the plan, and why

- **Fail-open covers the budget query only** (whole-branch review): a database error must not also turn off the rate cap, which needs no database. `checkClient` catches around `spentTodayAll` and logs through the `log` it is given.
- **Client rows count by their own profile** (whole-branch review): `conversation_meta.profile` is the conversation's first row only, and a conversation id does not depend on the profile. A Hermes conversation first seen with no token would otherwise never count, and two profiles sharing a session id would charge the first. Own calls have no profile of their own, so they count by the conversation's.
- **Budget, then rate.** A request refused for its budget is not counted in the rate window; a client stuck on its budget does not also fill its window.
- **Spend uses the guard's pricing** (snapshot price, else today's catalog), the same as `spend.hard_usd`, so a model priced later is not free against a client cap either.

## 4. How to test

`npx vitest run test/client-limits.test.ts test/config.test.ts test/spend-guard.test.ts`. The unit tests cover the window and the per-profile budget query; the request-path tests cover 403 and 429 end to end, `count_tokens` and clients without limits. No network.

## 5. Known limits

- The rate window lives in memory: a `serve` restart empties it.
- A cap changes only in `commons.yaml`, and takes effect on the next `serve` start. "Allow more today" on the dashboard raises only the global cap.
- `count_tokens` is never counted or refused.
- A request with no matching token (when `require_token` is false) has no client caps, only the global ones.
- The budget is checked before the request, so the request that crosses the cap is served in full; the next one is refused.
- A request that passes its client caps takes a rate slot even if the global cap then refuses it.
- A capped client's request scans the day's rows twice (its own cap, then the global one), the same order of cost as the global check alone.

## 6. What the next stage needs to know

Hermes on contract C1 is the first user: give `clients.hermes` a `limits` block. How Hermes v0.22.5 reacts (read in its source, 2026-12-13; `deploy/agents/hermes/README.md`): a 403 with "spending limit" is billing, not retried, no fallback configured; a 429 waits `Retry-After`, up to 3 retries. A new kind of cap (monthly, tokens) is one field in `limits` plus one check in `checkClient`.
