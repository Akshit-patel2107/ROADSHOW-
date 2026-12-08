param(
  [string]$TargetDir = "C:\ROADSHOW_PORTABLE",
  [switch]$IncludeData = $true,
  [switch]$IncludeEnv = $true
)

$ErrorActionPreference = "Stop"
$RepoRoot = Split-Path -Parent $PSScriptRoot

Write-Host "=========================================================" -ForegroundColor Cyan
Write-Host "  ROADSHOW - Creating Clean Transfer Package" -ForegroundColor Cyan
Write-Host "  Source : $RepoRoot"
Write-Host "  Target : $TargetDir"
Write-Host "=========================================================" -ForegroundColor Cyan

# Stop running ROADSHOW processes first so SQLite WAL checkpoints cleanly before copy
& (Join-Path $PSScriptRoot "vs_code_stop.ps1")

New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null

$excludeDirs = @(
  "node_modules",
  "dist",
  ".venv",
  "__pycache__",
  ".ultralytics",
  "jobs_data",
  "cv_cache",
  "temporary",
  "logs"
)
if (-not $IncludeData) {
  $excludeDirs += "ROADSHADOW_DATA"
}

$excludeFiles = @()
if (-not $IncludeEnv) {
  $excludeFiles += ".env"
}

$roboArgs = @(
  $RepoRoot,
  $TargetDir,
  "/E",
  "/R:1",
  "/W:1",
  "/NFL",
  "/NDL",
  "/XD"
) + $excludeDirs

if ($excludeFiles.Count -gt 0) {
  $roboArgs += "/XF"
  $roboArgs += $excludeFiles
}

& robocopy @roboArgs | Out-Null
# robocopy exit codes 0..7 mean success (1=copied, 2=extra, 4=mismatched, etc.)
if ($LASTEXITCODE -gt 7) {
  Write-Error "robocopy failed with exit code $LASTEXITCODE"
}

Write-Host ""
Write-Host "[OK] Clean portable bundle created at: $TargetDir" -ForegroundColor Green
Write-Host "Next steps on the OTHER person's laptop:" -ForegroundColor Yellow
Write-Host "  1. Copy '$TargetDir' onto their laptop (e.g. C:\ROADSHOW)."
Write-Host "  2. Make sure Node.js 20+ and Python 3.10/3.11/3.12 (64-bit) are installed."
Write-Host "  3. Right-click PowerShell -> run inside that folder:"
Write-Host "       .\COMPETITION_DEMO\SETUP_NEW_LAPTOP.ps1"
Write-Host "  4. Double-click COMPETITION_DEMO\LAUNCH_DEMO.bat (or open in VS Code -> Ctrl+Shift+B)."
