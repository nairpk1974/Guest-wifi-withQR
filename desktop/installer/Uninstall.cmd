@echo off
copy /y "%~dp0uninstall.ps1" "%TEMP%\bgw-uninstall.ps1" >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%TEMP%\bgw-uninstall.ps1"
