# One click: starts what is missing (serve, Docker Desktop, the searxng/extract/tts helpers) and opens the Commons app in its own Edge window.
# Every step appends one line to .commons\launch.log. The one-time dashboard URL is held in a variable only: never logged, printed or saved.
# D2 exception: the only docker commands are `docker info` and `up -d --no-build --no-recreate searxng extract tts`. Nothing is ever taken away, rebuilt or recreated, and Open WebUI is never started here.
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
$log = Join-Path $repo ".commons\launch.log"
New-Item -ItemType Directory -Force (Split-Path $log) | Out-Null
function Log($m) { Add-Content -Encoding utf8 $log "$(Get-Date -Format o) $m" }
function Test-Http($u) { try { $null = Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 2; $true } catch { $false } }
function Test-Tcp($p) { try { $c = New-Object Net.Sockets.TcpClient; $c.Connect("127.0.0.1", $p); $c.Close(); $true } catch { $false } }
function Wait-Until($test, $seconds) { $end = (Get-Date).AddSeconds($seconds); while ((Get-Date) -lt $end) { if (& $test) { return $true }; Start-Sleep -Seconds 2 }; return [bool](& $test) }
function Test-Docker { & docker info *> $null; $LASTEXITCODE -eq 0 }

# one launcher at a time: a double-click started 3-5 copies whose Add-Content calls collided and dropped lines (2026-12-14)
$mutex = New-Object Threading.Mutex($false, "Local\CommonsLaunch")
try { $owned = $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $owned = $true }
if (-not $owned) { exit 0 } # the running copy opens the window
Log "launch started"
# 1. serve
$health = { Test-Http "http://127.0.0.1:4000/health" }
if (& $health) { Log "serve: already up" } else {
  Log "serve: not answering, starting it"
  try { Start-ScheduledTask -TaskName "Commons serve" -ErrorAction Stop } catch {
    Log "serve: scheduled task not available, starting scripts\serve.ps1 hidden"
    Start-Process powershell -WindowStyle Hidden -ArgumentList "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$repo\scripts\serve.ps1`""
  }
  if (Wait-Until $health 30) { Log "serve: up" } else { Log "serve: still not answering after 30 s" }
}
if (-not (& $health)) {
  Log "serve is not running, nothing opened"
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show("Commons serve did not start within 30 seconds. See .commons\serve.log in the Commons folder.", "Commons") | Out-Null
  exit 1
}

# 2-4. helpers: when all three already answer, Docker is not touched at all
$helpers = @(@("searxng", { Test-Http "http://127.0.0.1:8888/" }), @("extract", { Test-Http "http://127.0.0.1:8889/" }), @("tts", { Test-Tcp 5050 }))
if (@($helpers | Where-Object { -not (& $_[1]) }).Count -eq 0) { Log "helpers up" } else {
  if (Test-Docker) { Log "docker: already up" } else {
    Log "docker: not answering, starting Docker Desktop"
    Start-Process "$env:ProgramFiles\Docker\Docker\Docker Desktop.exe"
    if (Wait-Until { Test-Docker } 90) { Log "docker: up" } else { Log "docker: still not answering after 90 s" }
  }
  if (Test-Docker) {
    # D2 exception: exactly this one compose command; --no-build and --no-recreate keep existing containers as they are
    $null = & docker compose -f deploy\chat-uis\docker-compose.yml up -d --no-build --no-recreate searxng extract tts
    Log "helpers: compose exit code $LASTEXITCODE"
    # a failure is logged and never blocks
    foreach ($h in $helpers) {
      if (Wait-Until $h[1] 30) { Log "helper $($h[0]): up" } else { Log "helper $($h[0]): not answering after 30 s" }
    }
  } else { Log "helpers: skipped, docker is not up" }
}

# 5. open the app
$url = & node --env-file=.env src\cli.ts dashboard 2>$null | Select-Object -Last 1
if ($url -notmatch '^http://(127\.0\.0\.1|localhost):\d+/_commons/\?t=') {
  Log "app: the dashboard command gave no usable link"
  Add-Type -AssemblyName PresentationFramework
  [System.Windows.MessageBox]::Show("Commons is running but gave no dashboard link. See .commons\launch.log.", "Commons") | Out-Null
  exit 1
}
# Start-Process finds msedge through Windows' App Paths; Get-Command looks on PATH only, where Edge usually is not
try {
  Start-Process msedge -ArgumentList "--app=$url" -ErrorAction Stop
  Log "app: opened in Edge"
} catch {
  try { Start-Process $url -ErrorAction Stop } catch { Log "app: the default browser did not open" }
  Log "app: msedge not found, tried the default browser"
}
