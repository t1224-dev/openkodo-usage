$ErrorActionPreference = 'Stop'
$startup = [Environment]::GetFolderPath('Startup')
$lnk = Join-Path $startup 'OpenKodo Usage Dashboard.lnk'

if (Test-Path -LiteralPath $lnk) {
  Remove-Item -LiteralPath $lnk -Force
  Write-Output ("Removed autostart shortcut: {0}" -f $lnk)
} else {
  Write-Output 'Autostart shortcut not found.'
}
