# Creates the "Commons" shortcut on the Desktop and in the Start menu; it runs scripts\launch.ps1 hidden. -Remove deletes both.
# Run once from the repository:  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\install-shortcuts.ps1
param([switch]$Remove)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $PSScriptRoot
$paths = @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) | ForEach-Object { Join-Path $_ "Commons.lnk" }
foreach ($p in $paths) {
  if ($Remove) {
    Remove-Item $p -ErrorAction SilentlyContinue
    Write-Output "removed $p"
    continue
  }
  $s = (New-Object -ComObject WScript.Shell).CreateShortcut($p)
  $s.TargetPath = "$env:WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe"
  $s.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$repo\scripts\launch.ps1`""
  $s.WorkingDirectory = $repo
  $s.Description = "Start Commons and open the app"
  $s.Save()
  Write-Output "created $p"
}
