param(
  [switch]$NoTunnel,
  [switch]$NoBrowser,
  [switch]$DemoRoute
)

$ErrorActionPreference = "Stop"
$DemoDir = $PSScriptRoot
$RepoRoot = Split-Path -Parent $DemoDir
$DataRoot = if ($env:ROADSHADOW_DATA_DIR) { $env:ROADSHADOW_DATA_DIR } else { Join-Path $RepoRoot "ROADSHADOW_DATA" }
$LogsDir = Join-Path $DataRoot "logs"
$PidFile = Join-Path $LogsDir "roadshow.pids.json"

New-Item -ItemType Directory -Force -Path $DataRoot, $LogsDir | Out-Null

function Stop-PortListeners([int[]]$Ports) {
  foreach ($port in $Ports) {
    $lines = netstat -ano | Select-String "127\.0\.0\.1:$port\s|0\.0\.0\.0:$port\s|\[::\]:$port\s|\[::1\]:$port\s"
    foreach ($line in $lines) {
      $parts = ($line.ToString() -split "\s+") | Where-Object { $_ }
      if ($parts.Count -ge 5 -and $parts[3] -eq "LISTENING" -and $parts[-1] -match "^\d+$") {
        $procId = [int]$parts[-1]
        if ($procId -gt 0) {
          Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
        }
      }
    }
  }
}

Write-Host ""
Write-Host "=====================================================" -ForegroundColor Cyan
Write-Host "  ROADSHOW - Starting Full Stack From VS Code" -ForegroundColor Cyan
Write-Host "=====================================================" -ForegroundColor Cyan

# 1. Clean any stale port 3000 / 8000 listeners cleanly so startup never fails
Stop-PortListeners -Ports @(3000, 8000)
Start-Sleep -Milliseconds 600

# 2. First-time ZIP / fresh laptop auto-setup if node_modules, venv, or base weights are missing
$NodeMods = Join-Path $RepoRoot "node_modules"
$PyExe = Join-Path $RepoRoot "cv_worker\.venv\Scripts\python.exe"
$YoloWt = Join-Path $RepoRoot "cv_worker\yolov8n.pt"
if ((-not (Test-Path $NodeMods)) -or (-not (Test-Path $PyExe)) -or (-not (Test-Path $YoloWt))) {
  Write-Host "[FIRST RUN] Fresh download detected — running automatic laptop setup..." -ForegroundColor Yellow
  & (Join-Path $DemoDir "SETUP_NEW_LAPTOP.ps1") -SkipTests
}
if (-not (Test-Path $PyExe)) {
  Write-Error "Python CV virtual environment not found at $PyExe"
}
$distHtml = Join-Path $RepoRoot "dist\index.html"
if (-not (Test-Path $distHtml)) {
  Write-Host "[BUILD] Building production frontend (dist/)..." -ForegroundColor Yellow
  Push-Location $RepoRoot
  & npm.cmd run build
  Pop-Location
}

# 3. Launch Python CV worker (:8000)
$env:YOLO_CONFIG_DIR = Join-Path $RepoRoot "cv_worker\.ultralytics"
$cvOut = Join-Path $LogsDir "cv_worker.stdout.log"
$cvErr = Join-Path $LogsDir "cv_worker.stderr.log"
$webOut = Join-Path $LogsDir "web_server.stdout.log"
$webErr = Join-Path $LogsDir "web_server.stderr.log"

Write-Host "[1/4] Starting Python CV Worker (YOLOv8 + ByteTrack + RDD2022) on :8000..." -ForegroundColor Yellow
$cvProc = Start-Process -FilePath $PyExe `
  -ArgumentList "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", "8000" `
  -WorkingDirectory (Join-Path $RepoRoot "cv_worker") `
  -RedirectStandardOutput $cvOut `
  -RedirectStandardError $cvErr `
  -WindowStyle Hidden `
  -PassThru

# 4. Launch ROADSHOW Production Web + Backend + SQLite Server (:3000)
Write-Host "[2/4] Starting ROADSHOW Web + API + SQLite Server on :3000..." -ForegroundColor Yellow
$tsxBin = Join-Path $RepoRoot "node_modules\.bin\tsx.cmd"
$cmdWrap = "set NODE_ENV=production&& set ROADSHADOW_DATA_DIR=$DataRoot&& set CV_SERVICE_URL=http://127.0.0.1:8000&& `"$tsxBin`" server.ts"
$webProc = Start-Process -FilePath "cmd.exe" `
  -ArgumentList "/c", $cmdWrap `
  -WorkingDirectory $RepoRoot `
  -RedirectStandardOutput $webOut `
  -RedirectStandardError $webErr `
  -WindowStyle Hidden `
  -PassThru

@{
  startedAt = (Get-Date).ToString("o")
  cvPid = $cvProc.Id
  webPid = $webProc.Id
  mode = "production"
} | ConvertTo-Json | Set-Content -Path $PidFile -Encoding UTF8

# 5. Wait for both services to pass /api/health
Write-Host "[3/4] Waiting for Backend + CV Worker + Gemini health verification..." -ForegroundColor Yellow
$healthy = $false
$lastHealth = $null
for ($i = 0; $i -lt 35; $i++) {
  Start-Sleep -Seconds 1
  try {
    $h = Invoke-RestMethod -Uri "http://127.0.0.1:3000/api/health" -TimeoutSec 3
    if ($h.status -eq "ok" -and $h.cvWorker.workerReachable -eq $true) {
      $lastHealth = $h
      $healthy = $true
      break
    }
  } catch {}
}

if (-not $healthy) {
  Write-Error "ROADSHOW did not pass health check within 35s. Check logs in $LogsDir"
}

$localUrl = if ($DemoRoute) { "http://127.0.0.1:3000/demo" } else { "http://127.0.0.1:3000" }
$publicUrl = $null

# 6. Start Cloudflare Fast Public Tunnel
if (-not $NoTunnel) {
  Write-Host "[4/4] Starting Cloudflare Fast Public HTTPS Tunnel..." -ForegroundColor Yellow
  try {
    $t = Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:3000/api/system/tunnel/start" `
      -Headers @{ "x-roadshadow-demo-mode" = "true"; "x-roadshadow-demo-role" = "ADMINISTRATOR" } `
      -TimeoutSec 15
    if ($t.tunnel.publicUrl) {
      $publicUrl = $t.tunnel.publicUrl
    }
  } catch {}
}

Write-Host ""
Write-Host "=====================================================" -ForegroundColor Green
Write-Host "  ROADSHOW IS LIVE!" -ForegroundColor Green
Write-Host "  Local Site   : $localUrl" -ForegroundColor Green
Write-Host "  Demo Direct  : http://127.0.0.1:3000/demo" -ForegroundColor Green
if ($publicUrl) {
  Write-Host "  Public HTTPS : $publicUrl" -ForegroundColor Green
}
Write-Host "  CV Worker    : Ready ($($lastHealth.cvWorker.device))" -ForegroundColor Green
Write-Host "  Gemini AI    : Configured=$($lastHealth.geminiConfigured)" -ForegroundColor Green
Write-Host "=====================================================" -ForegroundColor Green

if (-not $NoBrowser) {
  Start-Process (Join-Path $DemoDir "LIVE_DEMO_PANEL.html")
  Start-Process $localUrl
}
