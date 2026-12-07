param(
  [switch]$Dev,
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$DataRoot = if ($env:ROADSHADOW_DATA_DIR) { $env:ROADSHADOW_DATA_DIR } else { Join-Path $RepoRoot "ROADSHADOW_DATA" }
$LogsDir = Join-Path $DataRoot "logs"
$PidFile = Join-Path $LogsDir "roadshow.pids.json"

New-Item -ItemType Directory -Force -Path $DataRoot, $LogsDir | Out-Null

Write-Host "=== ROADSHOW Pre-Flight Verification ===" -ForegroundColor Cyan

# 1. Node.js check
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Write-Error "Node.js 20+ not found in PATH. Install Node.js 22+ / 24 LTS first."
}
$nodeVerRaw = (& node -v).Trim()
$nodeMajor = [int](($nodeVerRaw -replace '^v','').Split('.')[0])
if ($nodeMajor -lt 20) {
  Write-Error "Node.js version $nodeVerRaw detected; Node 20+ is required for SQLite WAL runtime."
}
Write-Host "[OK] Node.js $nodeVerRaw ($([System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture))" -ForegroundColor Green

# 2. npm dependencies check
if (-not (Test-Path (Join-Path $RepoRoot "node_modules"))) {
  Write-Host "[INFO] Installing Node dependencies..." -ForegroundColor Yellow
  Push-Location $RepoRoot
  & npm.cmd install
  if ($LASTEXITCODE -ne 0) { Pop-Location; Write-Error "npm install failed." }
  Pop-Location
}

# 3. Python CV venv + AI dependencies check
$PyExe = Join-Path $RepoRoot "cv_worker\.venv\Scripts\python.exe"
if (-not (Test-Path $PyExe)) {
  Write-Error "Python virtual environment missing at $PyExe. Create it with x64 Python 3.10 + pip install -r cv_worker/requirements.txt."
}
$env:YOLO_CONFIG_DIR = Join-Path $RepoRoot "cv_worker\.ultralytics"
New-Item -ItemType Directory -Force -Path $env:YOLO_CONFIG_DIR | Out-Null

$pyCheck = & $PyExe -c "import torch, ultralytics, cv2, lap, fastapi; print(f'py_ok torch={torch.__version__} ultralytics={ultralytics.__version__} cv2={cv2.__version__}')" 2>&1
if ($LASTEXITCODE -ne 0) {
  Write-Error "Python CV dependency check failed: $pyCheck"
}
Write-Host "[OK] Python CV stack: $pyCheck" -ForegroundColor Green

# 4. Model weights check
$YoloPath = Join-Path $RepoRoot "cv_worker\yolov8n.pt"
$RddPath = Join-Path $RepoRoot "cv_worker\models\rdd2022_yolov8n.pt"
if (-not (Test-Path $YoloPath)) {
  Write-Error "Missing base vehicle detection weights: $YoloPath"
}
if (-not (Test-Path $RddPath)) {
  Write-Warning "Road damage model missing at $RddPath — Phase 2 road damage inspection will be unavailable until downloaded."
} else {
  Write-Host "[OK] AI Weights present (yolov8n.pt + rdd2022_yolov8n.pt)" -ForegroundColor Green
}

# 5. Disk space check (>= 512 MB)
$driveLetter = (Split-Path -Qualifier $DataRoot).TrimEnd(':')
$driveInfo = Get-PSDrive -Name $driveLetter
$freeMb = [math]::Round($driveInfo.Free / 1MB, 1)
if ($freeMb -lt 512) {
  Write-Error "Insufficient disk space on ${driveLetter}: ($freeMb MB free, minimum 512 MB recommended)."
}
Write-Host "[OK] Disk space check on ${driveLetter}: $freeMb MB free" -ForegroundColor Green

# 6. Production frontend build check
if (-not $Dev) {
  $distHtml = Join-Path $RepoRoot "dist\index.html"
  if (-not (Test-Path $distHtml)) {
    Write-Host "[INFO] Building production frontend bundle (dist/)..." -ForegroundColor Yellow
    Push-Location $RepoRoot
    & npm.cmd run build
    if ($LASTEXITCODE -ne 0) { Pop-Location; Write-Error "Frontend production build failed." }
    Pop-Location
  }
  Write-Host "[OK] Production dist/ bundle verified" -ForegroundColor Green
}

# Stop previously tracked ROADSHOW PIDs if still alive
if (Test-Path $PidFile) {
  try {
    $prev = Get-Content $PidFile -Raw | ConvertFrom-Json
    foreach ($p in @($prev.cvPid, $prev.webPid)) {
      if ($p -and (Get-Process -Id $p -ErrorAction SilentlyContinue)) {
        Stop-Process -Id $p -Force -ErrorAction SilentlyContinue
      }
    }
  } catch {}
}

$cvOut = Join-Path $LogsDir "cv_worker.stdout.log"
$cvErr = Join-Path $LogsDir "cv_worker.stderr.log"
$webOut = Join-Path $LogsDir "web_server.stdout.log"
$webErr = Join-Path $LogsDir "web_server.stderr.log"

Write-Host "[START] Launching Python CV Worker on 127.0.0.1:8000..." -ForegroundColor Cyan
$cvProc = Start-Process -FilePath $PyExe `
  -ArgumentList "-m", "uvicorn", "main:app", "--host", "127.0.0.1", "--port", "8000" `
  -WorkingDirectory (Join-Path $RepoRoot "cv_worker") `
  -RedirectStandardOutput $cvOut `
  -RedirectStandardError $cvErr `
  -WindowStyle Hidden `
  -PassThru

$webEnvMode = if ($Dev) { "development" } else { "production" }
Write-Host "[START] Launching ROADSHOW Web & SQLite Server ($webEnvMode) on http://127.0.0.1:3000..." -ForegroundColor Cyan
$tsxBin = Join-Path $RepoRoot "node_modules\.bin\tsx.cmd"
$cmdWrap = "set NODE_ENV=$webEnvMode&& set ROADSHADOW_DATA_DIR=$DataRoot&& set CV_SERVICE_URL=http://127.0.0.1:8000&& `"$tsxBin`" server.ts"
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
  mode = $webEnvMode
} | ConvertTo-Json | Set-Content -Path $PidFile -Encoding UTF8

# 7. Health verification gate before opening browser
$healthy = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Seconds 1
  try {
    $h = Invoke-RestMethod -Uri "http://127.0.0.1:3000/api/health" -TimeoutSec 3
    if ($h.status -eq "ok" -and $h.cvWorker.workerReachable -eq $true) {
      $healthy = $true
      break
    }
  } catch {}
}

if (-not $healthy) {
  Write-Error "ROADSHOW failed health check within 30s. Inspect logs in $LogsDir"
}

Write-Host "[READY] ROADSHOW is healthy at http://127.0.0.1:3000 (CV Worker connected)." -ForegroundColor Green
if (-not $NoBrowser) {
  Start-Process "http://127.0.0.1:3000"
}
