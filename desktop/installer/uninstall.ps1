# Removes Guest Wi-Fi Console for the current Windows user.
$dst = Join-Path $env:LOCALAPPDATA 'Programs\Guest Wi-Fi Console'
$exe = Join-Path $dst 'Guest Wi-Fi Console.exe'
Get-Process -Name 'Guest Wi-Fi Console' -ErrorAction SilentlyContinue | Stop-Process -Force
Start-Sleep -Milliseconds 800
if (Test-Path $exe) { Start-Process -FilePath $exe -ArgumentList '--uninstall' -Wait }
Set-Location $env:TEMP
if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
$data = Join-Path $env:APPDATA 'Guest Wi-Fi Console'
Write-Host 'Guest Wi-Fi Console removed.'
Write-Host "Settings and sign-in data are kept in $data (delete that folder to remove them too)."
Start-Sleep -Seconds 4
