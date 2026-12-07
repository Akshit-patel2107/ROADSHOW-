@echo off
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$pidFile = Join-Path '%~dp0ROADSHADOW_DATA\logs' 'roadshow.pids.json'; if (Test-Path $pidFile) { $p = Get-Content $pidFile -Raw | ConvertFrom-Json; foreach ($id in @($p.webPid, $p.cvPid)) { if ($id -and (Get-Process -Id $id -ErrorAction SilentlyContinue)) { Stop-Process -Id $id -Force; Write-Output \"Stopped PID $id\" } }; Remove-Item $pidFile -Force } else { Write-Output 'No tracked ROADSHOW PID file found.' }"
echo ROADSHOW services stopped.
