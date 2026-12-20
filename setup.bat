@echo off
rem One-time setup: enter your Zotero key (hidden) and choose the library for this project.
rem First, clear Windows' "downloaded from the internet" flag on the files in this folder.
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-ChildItem -LiteralPath '%~dp0' -Recurse -File | Unblock-File" >nul 2>&1
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\zotero.ps1" setup
echo.
pause
