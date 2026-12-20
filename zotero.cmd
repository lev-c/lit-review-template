@echo off
rem Runs the Zotero helper. Usage:  zotero.cmd test   |   zotero.cmd collections   |   zotero.cmd help
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\zotero.ps1" %*
