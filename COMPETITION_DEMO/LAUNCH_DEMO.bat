@echo off
setlocal
cd /d "%~dp0\.."

echo =================================================================
echo   ROADSHOW - Competition Demo Launcher (Full Stack + Public URL)
echo =================================================================
echo.

REM 1. Launch verified Python CV worker (:8000) + Production Web/API/SQLite (:3000)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0..\scripts\launch-roadshow.ps1" -NoBrowser
if errorlevel 1 (
  echo.
  echo [ERROR] Startup failed. Check ROADSHADOW_DATA\logs\ for diagnostics.
  pause
  exit /b 1
)

REM 2. Start built-in Cloudflare Quick Tunnel for fast public demo link
echo.
echo [TUNNEL] Activating Cloudflare Fast Public URL...
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "try { $r = Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:3000/api/system/tunnel/start' -Headers @{ 'x-roadshadow-demo-mode'='true'; 'x-roadshadow-demo-role'='ADMINISTRATOR' } -TimeoutSec 15; if ($r.tunnel.publicUrl) { Write-Host ('[LIVE PUBLIC URL] ' + $r.tunnel.publicUrl) -ForegroundColor Green } else { Write-Host '[INFO] Local site ready at http://127.0.0.1:3000 (enable tunnel anytime in System Health)' -ForegroundColor Yellow } } catch { Write-Host '[INFO] Local site ready at http://127.0.0.1:3000' -ForegroundColor Yellow }"

REM 3. Open the Competition Demo Panel and live ROADSHOW site
start "" "%~dp0LIVE_DEMO_PANEL.html"
start "" "http://127.0.0.1:3000"

echo.
echo [READY] Local Site : http://127.0.0.1:3000
echo [READY] Demo Panel : %~dp0LIVE_DEMO_PANEL.html
echo Run STOP_DEMO.bat after the presentation to shut down cleanly.
echo.
pause
