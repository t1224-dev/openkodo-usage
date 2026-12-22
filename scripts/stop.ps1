$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$pidFile = Join-Path $root 'logs\server.pid'

if (-not (Test-Path -LiteralPath $pidFile)) {
  Write-Output 'Not running (no PID file).'
  exit 0
}

$serverPid = 0
$rawPid = (Get-Content -LiteralPath $pidFile -Raw).Trim()
if (-not [int]::TryParse($rawPid, [ref]$serverPid)) {
  Write-Error 'Invalid PID file.'
  exit 1
}

$process = Get-CimInstance Win32_Process -Filter ("ProcessId={0}" -f $serverPid) -ErrorAction SilentlyContinue
if (-not $process) {
  Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
  Write-Output 'Server process was not running. PID file removed.'
  exit 0
}

if ($process.Name -ne 'node.exe' -or $process.CommandLine -notlike '*server.mjs*') {
  Write-Error ("PID {0} is not the dashboard server. Refusing to stop it." -f $serverPid)
  exit 1
}

Stop-Process -Id $serverPid -Force
Remove-Item -LiteralPath $pidFile -Force -ErrorAction SilentlyContinue
Write-Output ("Stopped PID {0}." -f $serverPid)
