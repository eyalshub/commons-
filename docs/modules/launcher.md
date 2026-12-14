# Launcher

`scripts/launch.ps1` and `scripts/install-shortcuts.ps1`: one desktop click starts what is missing and opens the Commons app in its own Edge window.

## 1. What it does
`launch.ps1` (PowerShell 5.1), each step logged as one timestamped line in `.commons\launch.log` (never a token or URL):
1. `GET http://127.0.0.1:4000/health` (2 s timeout). Down: `Start-ScheduledTask "Commons serve"`, else `scripts\serve.ps1` hidden; waits up to 30 s. Still down: no window, a message box names `.commons\serve.log`.
2. Probes the three helpers first; when all answer it logs `helpers up` and skips Docker entirely (a second click only opens the window). Otherwise `docker info`; down: starts Docker Desktop, waits up to 90 s.
3. `docker compose -f deploy\chat-uis\docker-compose.yml up -d --no-build --no-recreate searxng extract tts` (once).
4. Waits up to 30 s each: SearXNG `:8888`, extract `:8889`, tts TCP `:5050`. A failure is logged and never blocks.
5. `node --env-file=.env src\cli.ts dashboard` into a variable (checked against `^http://(127.0.0.1|localhost):\d+/_commons/?t=`, never written out), then `Start-Process msedge --app=<url>` (Start-Process finds Edge through Windows' App Paths; `Get-Command` looks on PATH only, where Edge usually is not: Stage 1 review); when that throws, the default browser.

`install-shortcuts.ps1` creates `Commons.lnk` on the Desktop and in the Start menu (target `powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "<repo>\scripts\launch.ps1"`, working directory the repo); `-Remove` deletes both.

## 2. What it exports, and who uses it
Nothing in code. The user clicks the shortcut. It reuses the "Commons serve" task (`docs/modules/stable-base.md`) and `commons dashboard`.

### D2 exception
The user's explicit exception to the "no smokes on `deploy/chat-uis/`" rule: the launcher runs exactly `up -d --no-build --no-recreate searxng extract tts`. It never rebuilds or recreates, never runs `down`, `stop`, `rm`, `restart` or `build`, and never starts `open-webui`. `test/launcher.test.ts` pins this.

## 3. Decisions not in the plan, and why
- The dashboard link is a one-time token: it stays in a variable, so the log and the console never hold it.
- Helpers are optional: nothing in Stage 1 needs them, so a helper that does not answer is logged and the app opens anyway.

## 4. How to test
`npx vitest run test/launcher.test.ts` (static: reads the scripts as text, runs nothing). The scripts themselves are checked by hand: click the shortcut with everything up, then read `.commons\launch.log`.

## 5. Known limits
Edge only (else the default browser, in a normal tab); ports (4000, 8888, 8889, 5050) and the Docker Desktop path (`%ProgramFiles%\Docker\Docker\Docker Desktop.exe`) are fixed; the app profile below must be in `commons.yaml` first.

## 6. What the next stage needs to know
If Stage 3 uses the helpers, a "helper down" notice can read the same ports. Anything new that Docker must start is a new D2 decision, not an edit to the compose line.

## How to install
1. Paste under `clients:` in `commons.yaml`, then restart `serve`:

```yaml
  app:                       # the Commons App chat; no token: it is only reachable from the dashboard session
    mode: chat
    project: personal        # the same value as clients.openwebui.project (personal when openwebui sets none), so its memories are shared
    side_models: []          # Stage 2 titles; copy openwebui's list if you want the same side model
    session_header: x-commons-chat-id
    # limits: { daily_usd: 2, rpm: 30 }   # optional, its own budget
```

2. Run once: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-shortcuts.ps1`
3. Click Commons on the Desktop or in the Start menu. Remove with `-Remove`.

- 2026-12-14: single instance. A named mutex (`Local\CommonsLaunch`, taken with `WaitOne(0)`; an abandoned one counts as taken) makes a second launcher exit 0 at once; the running copy opens the window. Why: a double-click started 3–5 copies whose `Add-Content` calls collided ("used by another process") and dropped log lines, which is why no `helper tts` line appeared (the tts check itself answers).
