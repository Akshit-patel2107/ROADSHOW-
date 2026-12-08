@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0vs_code_stop.ps1"
pause
