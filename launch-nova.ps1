# N.O.V.A. Standalone Desktop App Launcher (Windows)
# Starts the local N.O.V.A. server (if not already running) and opens it in a borderless app window.
$ErrorActionPreference = 'SilentlyContinue'
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$port = 4820
$url = "http://127.0.0.1:$port/"

if (Test-Path "$root\config.json") {
  try {
    $cfg = Get-Content "$root\config.json" -Raw | ConvertFrom-Json
    if ($cfg.port) { $port = [int]$cfg.port; $url = "http://127.0.0.1:$port/" }
  } catch {}
}

$alive = $false
try {
  $r = Invoke-WebRequest -Uri "${url}api/health" -UseBasicParsing -TimeoutSec 2
  if ($r.StatusCode -eq 200) { $alive = $true }
} catch {}

if (-not $alive) {
  Start-Process -FilePath 'node' -ArgumentList 'server.mjs' -WorkingDirectory $root -WindowStyle Hidden
  for ($i = 0; $i -lt 25; $i++) {
    Start-Sleep -Milliseconds 250
    try {
      $r = Invoke-WebRequest -Uri "${url}api/health" -UseBasicParsing -TimeoutSec 2
      if ($r.StatusCode -eq 200) { $alive = $true; break }
    } catch {}
  }
}

$browsers = @(
  'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe',
  'C:\Program Files\Microsoft\Edge\Application\msedge.exe',
  'C:\Program Files\Google\Chrome\Application\chrome.exe'
)
$bin = $browsers | Where-Object { Test-Path $_ } | Select-Object -First 1
if ($bin) {
  Start-Process -FilePath $bin -ArgumentList "--app=$url", "--window-size=1280,820"
} else {
  Start-Process $url
}
