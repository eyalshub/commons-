<#
.SYNOPSIS
  Read-only check of Hermes on Commons (contract C1). Prints PASS / WARN / FAIL lines; exits 1 if any check fails.

.DESCRIPTION
    1 commons-up        something answers on http://127.0.0.1:4000/_commons/ (WARN: no serve.ps1 watcher, so a crash is not restarted)
    2 hermes-gateway    the "Hermes_Gateway" task exists and a `hermes_cli.main gateway run` process is alive
    3 hermes-config     HERMES_HOME\config.yaml: provider commons, base_url 127.0.0.1:4000/v1, key_env COMMONS_HERMES_TOKEN,
                        header x-commons-project: hermes (WARN: OPENROUTER_API_KEY is still named in HERMES_HOME\.env)
    4 commons-profile   commons.yaml has clients.hermes with mode agent; its limits are printed (never the token)
    5 last-request      the newest request under project hermes in .commons\commons.db (opened read-only), and today's count and cost

  Never prints a secret: of .env files only key names are read, and the token line of commons.yaml is never shown.

.EXAMPLE
  .\deploy\agents\hermes\check.ps1
#>
# -Repo: the checkout serve runs from (a worktree has no commons.yaml or .commons)
param([string] $Repo = (Join-Path $PSScriptRoot '..\..\..'))
$ErrorActionPreference = 'Stop'
$OutputEncoding = New-Object System.Text.UTF8Encoding $false   # script piped to node without a BOM
$Repo = (Resolve-Path $Repo).Path
$HermesHome = if ($env:HERMES_HOME) { $env:HERMES_HOME } else { Join-Path $env:LOCALAPPDATA 'hermes' }
$failed = $false
function Say([string] $Kind, [string] $Name, [string] $Why = '') {
    if ($Kind -eq 'FAIL') { $script:failed = $true }
    Write-Host ("$Kind $Name" + $(if ($Why) { ": $Why" } else { '' }))
}

# 1. Commons answers (any HTTP status counts: the dashboard wants a token)
try {
    $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 20 'http://127.0.0.1:4000/_commons/'   # 5 s was too short: PS 5.1's first request in a process can take longer
    Say PASS commons-up
} catch {
    if ($_.Exception.Response) { Say PASS commons-up } else { Say FAIL commons-up "nothing on 127.0.0.1:4000 ($($_.Exception.Message))" }
}
$watcher = Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -match 'serve\.ps1' }
if (-not $watcher) { Say WARN serve-watcher 'no scripts\serve.ps1 running: a serve crash is not restarted (Start-ScheduledTask "Commons serve" when nobody has uncommitted src/ edits)' }

# 2. Hermes gateway
$task = Get-ScheduledTask -TaskName 'Hermes_Gateway' -ErrorAction SilentlyContinue
$gw = Get-CimInstance Win32_Process -Filter "Name='python.exe'" | Where-Object { $_.CommandLine -match 'hermes_cli\.main gateway run' }
if (-not $task) { Say FAIL hermes-gateway 'no "Hermes_Gateway" scheduled task' }
elseif (-not $gw) { Say FAIL hermes-gateway "task is $($task.State) but no gateway process" }
else { Say PASS hermes-gateway "pid $(@($gw)[0].ProcessId), started $(@($gw)[0].CreationDate)" }

# 3. Hermes config points at Commons (plain text match: PowerShell 5.1 has no YAML reader)
$cfgPath = Join-Path $HermesHome 'config.yaml'
if (-not (Test-Path $cfgPath)) { Say FAIL hermes-config "no $cfgPath" }
else {
    $cfg = Get-Content -Raw $cfgPath
    $want = [ordered] @{
        'provider: commons'                     = '(?m)^\s+provider:\s*commons\s*$'
        'base_url 127.0.0.1:4000/v1'            = '(?m)^\s+(base_url|api):\s*http://127\.0\.0\.1:4000/v1\s*$'
        'key_env: COMMONS_HERMES_TOKEN'         = '(?m)^\s+key_env:\s*COMMONS_HERMES_TOKEN\s*$'
        'x-commons-project: hermes'             = '(?m)^\s+x-commons-project:\s*hermes\s*$'
    }
    $missing = @($want.Keys | Where-Object { $cfg -notmatch $want[$_] })
    if ($missing.Count) { Say FAIL hermes-config ("missing: " + ($missing -join ', ')) } else { Say PASS hermes-config }
    $fb = [regex]::Match($cfg, '(?m)^(fallback_providers|fallback_chain):')
    if ($fb.Success) { Say WARN hermes-fallback "$($fb.Groups[1].Value) is set: a refusal from Commons may fail over to another provider" }
}
$envPath = Join-Path $HermesHome '.env'
if ((Test-Path $envPath) -and (Select-String -Quiet -Path $envPath -Pattern '^\s*OPENROUTER_API_KEY\s*=\s*\S')) {
    Say WARN provider-key 'OPENROUTER_API_KEY is set in HERMES_HOME\.env (C1: no provider keys in the agent; README "The OpenRouter key")'
}

# 4. The Commons profile (the token line is matched, never shown)
$yamlPath = Join-Path $Repo 'commons.yaml'
if (-not (Test-Path $yamlPath)) { Say FAIL commons-profile "no $yamlPath" }
else {
    $lines = Get-Content $yamlPath
    $i = [array]::FindIndex([string[]] $lines, [Predicate[string]] { param($l) $l -match '^\s+hermes:' })
    if ($i -lt 0) { Say FAIL commons-profile 'no clients.hermes in commons.yaml' }
    else {
        $indent = ($lines[$i] -replace '^(\s*).*', '$1').Length
        $block = @($lines[$i]) + @($lines[($i + 1)..($lines.Count - 1)] | ForEach-Object -Begin { $go = $true } -Process {
            if ($go -and ($_ -match '^\s*$' -or ($_ -replace '^(\s*).*', '$1').Length -gt $indent)) { $_ } else { $go = $false }
        })
        $text = $block -join "`n"
        $limits = ([regex]::Matches($text, '(daily_usd|rpm):\s*([0-9.]+)') | ForEach-Object { "$($_.Groups[1].Value) $($_.Groups[2].Value)" }) -join ', '
        if ($text -notmatch 'mode:\s*agent') { Say FAIL commons-profile 'clients.hermes has no mode: agent' }
        elseif ($text -notmatch 'token:\s*\$COMMONS_HERMES_TOKEN') { Say FAIL commons-profile 'clients.hermes token is not $COMMONS_HERMES_TOKEN' }
        else { Say PASS commons-profile "mode agent; limits: $(if ($limits) { $limits } else { 'none' })" }
    }
}

# 5. The newest hermes request (node:sqlite, read-only)
$db = Join-Path $Repo '.commons\commons.db'
$js = @'
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(process.argv.at(-1), { readOnly: true });
const since = new Date(); since.setHours(0, 0, 0, 0);
const q = "from requests r join conversations c on c.id = r.conversation_id where c.project = 'hermes'";
const last = db.prepare(`select r.at, r.served_model, r.cost_usd, r.error_json is not null as failed ${q} order by r.at desc limit 1`).get();
const day = db.prepare(`select count(*) as n, coalesce(sum(r.cost_usd), 0) as usd ${q} and r.at >= ?`).get(since.toISOString());
if (!last) { console.log("NONE"); process.exit(0); }
console.log(`${last.at} ${last.served_model} $${(last.cost_usd ?? 0).toFixed(5)}${last.failed ? " (failed)" : ""}; today ${day.n} requests, $${day.usd.toFixed(4)}`);
'@
if (-not (Test-Path $db)) { Say FAIL last-request "no $db" }
else {
    $ErrorActionPreference = 'Continue'
    $out = ($js | & node --no-warnings --input-type=module - $db 2>&1 | ForEach-Object { "$_" }) -join ' '
    $ErrorActionPreference = 'Stop'
    if ($LASTEXITCODE -ne 0) { Say FAIL last-request $out }
    elseif ($out -eq 'NONE') { Say FAIL last-request 'no request under project hermes yet' }
    else { Say PASS last-request $out }
}

if ($failed) { exit 1 }
