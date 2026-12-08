$ErrorActionPreference = "SilentlyContinue"
$DemoDir = $PSScriptRoot
$RepoRoot = Split-Path -Parent $DemoDir
$PidFile = Join-Path $RepoRoot "ROADSHADOW_DATA\logs\roadshow.pids.json"

foreach ($port in @(3000, 8000)) {
  $lines = netstat -ano | Select-String "127\.0\.0\.1:$port\s|0\.0\.0\.0:$port\s|\[::\]:$port\s|\[::1\]:$port\s"
  foreach ($line in $lines) {
    $parts = ($line.ToString() -split "\s+") | Where-Object { $_ }
    if ($parts.Count -ge 5 -and $parts[3] -eq "LISTENING" -and $parts[-1] -match "^\d+$") {
      $procId = [int]$parts[-1]
      if ($procId -gt 0) {
        Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
        Write-Host "[STOP] Stopped listener PID $procId on port $port"
      }
    }
  }
}

if (Test-Path $PidFile) {
  try {
    $p = Get-Content $PidFile -Raw | ConvertFrom-Json
    foreach ($id in @($p.webPid, $p.cvPid)) {
      if ($id) { taskkill /F /T /PID $id 2>$null | Out-Null }
    }
    Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
  } catch {}
}

Write-Host "[DONE] All ROADSHOW services stopped." -ForegroundColor Green
