# Installs Guest Wi-Fi Console for the current Windows user (no admin rights needed).
$ErrorActionPreference = 'Stop'
$src = Split-Path -Parent $MyInvocation.MyCommand.Path
$dst = Join-Path $env:LOCALAPPDATA 'Programs\Guest Wi-Fi Console'
$exe = Join-Path $dst 'Guest Wi-Fi Console.exe'

Write-Host 'Installing Guest Wi-Fi Console...'
Get-Process -Name 'Guest Wi-Fi Console' -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 800
if ($src.TrimEnd('\') -ne $dst.TrimEnd('\')) {
  if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $dst | Out-Null
  Copy-Item -Path (Join-Path $src '*') -Destination $dst -Recurse -Force
}
Get-ChildItem $dst -Recurse -File | Unblock-File
# The app creates the Start-menu and desktop shortcuts and turns on "Start with Windows" itself.
Start-Process -FilePath $exe -ArgumentList '--install'
Write-Host "Installed to $dst"
Write-Host 'The app is starting. It also lives in the system tray (bottom right, near the clock).'
Start-Sleep -Seconds 4
