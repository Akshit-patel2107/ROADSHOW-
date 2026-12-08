@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0vs_code_launch.ps1" %*
if errorlevel 1 (
  echo.
  echo [ERROR] Startup failed. Check ROADSHADOW_DATA\logs\ for diagnostics.
  pause
  exit /b 1
)
echo.
echo Run STOP_DEMO.bat to shut down servers cleanly after the demo.
pause
