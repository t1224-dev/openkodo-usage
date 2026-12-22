$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$vbs = Join-Path $PSScriptRoot 'launch.vbs'
$startup = [Environment]::GetFolderPath('Startup')
$lnk = Join-Path $startup 'OpenKodo Usage Dashboard.lnk'

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($lnk)
$shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
$shortcut.Arguments = '"' + $vbs + '"'
$shortcut.WorkingDirectory = $root
$shortcut.WindowStyle = 7
$shortcut.Description = 'OpenKodo usage dashboard'
$shortcut.Save()

Write-Output ("Installed autostart shortcut: {0}" -f $lnk)
