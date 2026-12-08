# How to Transfer ROADSHOW to Another Laptop Without Errors

## Why You Should NOT Copy `node_modules/` or `cv_worker/.venv/` Directly
- Native binaries like **`better-sqlite3`** (inside `node_modules`) and **PyTorch / Python** (inside `cv_worker/.venv`) are compiled specifically for your laptop's CPU (`ARM64` vs `x64` Intel/AMD). Copying them raw to another laptop with a different CPU or OS causes startup crashes.
- **GitHub (`git clone`) alone** excludes `.gitignore` files: `.env` (your `GEMINI_API_KEY`), `cv_worker/*.pt` model weights (`12.8 MB`), `ROADSHADOW_DATA` (your database & saved videos), and `test_assets/*.mp4`.

Use **Option 1** (USB / Pendrive — transfers EVERYTHING including your saved projects, videos, database & weights) or **Option 2** (Fresh GitHub Clone).

---

## Option 1 — Full Exact Transfer via USB / Pendrive (Recommended)

### Step A — On THIS Laptop (Create Clean Transfer Folder)
Open PowerShell inside `ROADSHOW--main` (or VS Code Terminal) and run:
```powershell
.\COMPETITION_DEMO\CREATE_TRANSFER_BUNDLE.ps1 -TargetDir "E:\ROADSHOW"
```
*(Replace `E:\ROADSHOW` with your USB drive or `C:\ROADSHOW_PORTABLE` if zipping for Drive/Transfer.)*

This cleanly stops ROADSHOW so SQLite isn't locked, skips `node_modules/` and `.venv/`, and copies **all source code + `.env` + `yolov8n.pt` + `rdd2022_yolov8n.pt` + `ROADSHADOW_DATA` + `test_assets/`**.

### Step B — On the OTHER Laptop
1. Copy `ROADSHOW` onto their SSD *(recommend `C:\ROADSHOW` — **NOT inside OneDrive** so syncing never slows scans!)*.
2. Make sure **Node.js 20+ LTS** (`https://nodejs.org/`) and **Python 3.10–3.12 (64-bit, check "Add to PATH")** are installed.
3. Open PowerShell inside `C:\ROADSHOW` and run:
   ```powershell
   powershell -ExecutionPolicy Bypass -File .\COMPETITION_DEMO\SETUP_NEW_LAPTOP.ps1
   ```
   *(This rebuilds `node_modules`, creates their laptop's own `cv_worker\.venv`, builds `dist/`, installs `cloudflared`, and runs verification tests.)*
4. Launch anytime: double-click **`COMPETITION_DEMO\LAUNCH_DEMO.bat`** or open `C:\ROADSHOW` in **VS Code** and press **`Ctrl + Shift + B`**.

---

## Option 2 — Fresh Setup From GitHub (No USB Needed)
On the other laptop:
```powershell
git clone https://github.com/Akshit-patel2107/ROADSHOW-.git C:\ROADSHOW
cd C:\ROADSHOW
powershell -ExecutionPolicy Bypass -File .\COMPETITION_DEMO\SETUP_NEW_LAPTOP.ps1
```
Then copy `.env` (or paste `GEMINI_API_KEY` into `.env`), optionally copy demo videos into `test_assets/`, and double-click `COMPETITION_DEMO\LAUNCH_DEMO.bat`.

---

## Option 3 — Docker Desktop Transfer (Works Identically on Windows / Mac / Linux)
If the other laptop has **Docker Desktop** running:
1. Copy `.env` into the cloned folder.
2. Run:
   ```bash
   docker compose up -d --build
   ```
3. Open `http://localhost:3000`.
