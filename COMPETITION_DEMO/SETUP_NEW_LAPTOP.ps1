param(
  [switch]$SkipCloudflared,
  [switch]$SkipTests
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot

Write-Host "=========================================================" -ForegroundColor Cyan
Write-Host "  ROADSHOW - One-Click Setup for This Laptop" -ForegroundColor Cyan
Write-Host "=========================================================" -ForegroundColor Cyan

# 1. Check Node.js 20+
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Write-Error "Node.js 20+ is not installed. Download LTS from https://nodejs.org/ first."
}
$nodeVer = (& node -v).Trim()
$nodeMajor = [int](($nodeVer -replace '^v','').Split('.')[0])
if ($nodeMajor -lt 20) {
  Write-Error "Node.js $nodeVer found, but Node 20+ is required."
}
Write-Host "[OK] Node.js $nodeVer ($([System.Runtime.InteropServices.RuntimeInformation]::OSArchitecture))" -ForegroundColor Green

# 2. Find Python 3.10 - 3.12
$pyCmd = Get-Command python -ErrorAction SilentlyContinue
if (-not $pyCmd) { $pyCmd = Get-Command python3 -ErrorAction SilentlyContinue }
if (-not $pyCmd) {
  Write-Error "Python 3.10-3.12 (64-bit) is not installed. Download from https://www.python.org/downloads/ (check 'Add python.exe to PATH')."
}
$pyVer = (& $pyCmd.Source -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}.{sys.version_info.micro}')").Trim()
Write-Host "[OK] Python $pyVer ($($pyCmd.Source))" -ForegroundColor Green

# 3. Install Node packages freshly for this CPU architecture (compiles better-sqlite3 cleanly)
Push-Location $RepoRoot
Write-Host "[1/6] Installing Node dependencies (npm ci)..." -ForegroundColor Yellow
& npm.cmd ci
if ($LASTEXITCODE -ne 0) {
  Write-Host "[INFO] Retrying with npm install..." -ForegroundColor Yellow
  & npm.cmd install
  if ($LASTEXITCODE -ne 0) { Pop-Location; Write-Error "npm install failed." }
}

# 4. Create Python virtual environment & install CV worker dependencies
$VenvDir = Join-Path $RepoRoot "cv_worker\.venv"
$VenvPy = Join-Path $VenvDir "Scripts\python.exe"
if (-not (Test-Path $VenvPy)) {
  Write-Host "[2/6] Creating isolated Python venv at cv_worker\.venv..." -ForegroundColor Yellow
  & $pyCmd.Source -m venv $VenvDir
  if ($LASTEXITCODE -ne 0) { Pop-Location; Write-Error "Failed to create Python venv." }
}

Write-Host "[3/6] Installing Python YOLOv8 + ByteTrack + OpenCV + FastAPI packages..." -ForegroundColor Yellow
& $VenvPy -m pip install --upgrade pip
& $VenvPy -m pip install -r (Join-Path $RepoRoot "cv_worker\requirements.txt")
if ($LASTEXITCODE -ne 0) { Pop-Location; Write-Error "pip install -r cv_worker/requirements.txt failed." }

# 5. Ensure AI weights exist
$YoloWt = Join-Path $RepoRoot "cv_worker\yolov8n.pt"
$RddDir = Join-Path $RepoRoot "cv_worker\models"
$RddWt = Join-Path $RddDir "rdd2022_yolov8n.pt"
$env:YOLO_CONFIG_DIR = Join-Path $RepoRoot "cv_worker\.ultralytics"
New-Item -ItemType Directory -Force -Path $env:YOLO_CONFIG_DIR, $RddDir | Out-Null

if (-not (Test-Path $YoloWt)) {
  Write-Host "[4/6] Downloading YOLOv8n base weights..." -ForegroundColor Yellow
  & $VenvPy -c "from ultralytics import YOLO; YOLO('yolov8n.pt')"
  if (Test-Path (Join-Path $RepoRoot "yolov8n.pt")) {
    Move-Item (Join-Path $RepoRoot "yolov8n.pt") $YoloWt -Force
  }
}
if (-not (Test-Path $RddWt)) {
  Write-Host "[4/6] Downloading RDD2022 road damage weights..." -ForegroundColor Yellow
  Invoke-WebRequest -Uri "https://huggingface.co/dronefreak/rdd2022-yolov8n/resolve/main/best.pt" -OutFile $RddWt -UseBasicParsing
}
Write-Host "[OK] AI Model weights verified." -ForegroundColor Green

# 6. Ensure .env exists
$EnvFile = Join-Path $RepoRoot ".env"
$EnvEx = Join-Path $RepoRoot ".env.example"
if (-not (Test-Path $EnvFile) -and (Test-Path $EnvEx)) {
  Copy-Item $EnvEx $EnvFile
  Write-Warning "Created .env from .env.example — paste your GEMINI_API_KEY in .env if you want Gemini AI enabled."
}

# 7. Build production frontend dist/
Write-Host "[5/6] Building production frontend bundle (vite build)..." -ForegroundColor Yellow
& npm.cmd run build
if ($LASTEXITCODE -ne 0) { Pop-Location; Write-Error "Frontend build failed." }

# 8. Optional verification tests & cloudflared install
if (-not $SkipTests) {
  Write-Host "[6/6] Running verification checks..." -ForegroundColor Yellow
  & npm.cmd run lint
  if ($LASTEXITCODE -ne 0) { Pop-Location; Write-Error "TypeScript check failed." }
  Push-Location (Join-Path $RepoRoot "cv_worker")
  & $VenvPy -m unittest test_cv_worker test_phase2_phase3
  Pop-Location
}

if (-not $SkipCloudflared) {
  $cfExists = (Get-Command cloudflared -ErrorAction SilentlyContinue) -or (Test-Path "C:\Program Files (x86)\cloudflared\cloudflared.exe") -or (Test-Path "C:\Program Files\cloudflared\cloudflared.exe")
  if (-not $cfExists) {
    $winget = Join-Path $env:LOCALAPPDATA "Microsoft\WindowsApps\winget.exe"
    if (Test-Path $winget) {
      Write-Host "[OPT] Installing cloudflared for fast public HTTPS demo URLs..." -ForegroundColor Yellow
      & $winget install --id Cloudflare.cloudflared -e --accept-source-agreements --accept-package-agreements --silent
    }
  }
}

Pop-Location
Write-Host ""
Write-Host "=========================================================" -ForegroundColor Green
Write-Host "  SETUP COMPLETE ON THIS LAPTOP!" -ForegroundColor Green
Write-Host "  Run: .\COMPETITION_DEMO\LAUNCH_DEMO.bat" -ForegroundColor Green
Write-Host "  Or open folder in VS Code and press Ctrl + Shift + B" -ForegroundColor Green
Write-Host "=========================================================" -ForegroundColor Green
