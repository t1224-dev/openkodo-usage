$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$health = 'http://127.0.0.1:18800/healthz'
$vbs = Join-Path $PSScriptRoot 'launch.vbs'
$wscript = Join-Path $env:SystemRoot 'System32\wscript.exe'

try {
  $response = Invoke-WebRequest -Uri $health -UseBasicParsing -TimeoutSec 2
  if ($response.StatusCode -eq 200) {
    Write-Output 'Already running: http://127.0.0.1:18800/'
    exit 0
  }
} catch {
}

Start-Process -FilePath $wscript -ArgumentList ('"' + $vbs + '"') -WindowStyle Hidden

$healthy = $false
for ($i = 0; $i -lt 20; $i++) {
  Start-Sleep -Milliseconds 500
  try {
    $response = Invoke-WebRequest -Uri $health -UseBasicParsing -TimeoutSec 2
    if ($response.StatusCode -eq 200) {
      $healthy = $true
      break
    }
  } catch {
  }
}

if (-not $healthy) {
  Write-Error 'Server did not become healthy. See logs\server.log.'
  exit 1
}
Write-Output 'Started: http://127.0.0.1:18800/'
