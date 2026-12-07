@echo off
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\launch-roadshow.ps1" %*
if errorlevel 1 (
  echo.
  echo [ERROR] ROADSHOW startup failed. Check ROADSHADOW_DATA\logs\ for diagnostics.
  pause
  exit /b 1
)
echo ROADSHOW started successfully. Run stop-roadshow.bat to shut down safely.
