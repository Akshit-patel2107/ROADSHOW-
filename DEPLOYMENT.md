# ROADSHOW — Production Deployment, Local Launch & Disaster Recovery Guide

ROADSHOW consists of two stateful/compute services:
1. **Web + API + SQLite WAL Server (`roadshow-web`, port `3000`)** — [Dockerfile](Dockerfile)
2. **Python YOLOv8n + ByteTrack + RDD2022 CV Worker (`cv-worker`, port `8000`)** — [cv_worker/Dockerfile](cv_worker/Dockerfile)

> **Why do free hosts like Vercel / Render Free fail with HTTP 502 or OOM errors?**  
> - **Vercel / Netlify:** Static/serverless only — no persistent SQLite disk and cannot run PyTorch/YOLOv8/FFmpeg.  
> - **Render Free:** Caps RAM at **512 MB** with no persistent disk, which immediately OOM-crashes PyTorch + YOLOv8 (`cv-worker`).  
> - **Use one of the genuinely free ($0) full-stack options below instead.**

---

## Option Free-1 — 100% Free Cloud All-in-One Docker: Hugging Face Spaces (16 GB RAM, 2 vCPU, No Card)

Deploy **everything** (`roadshow-web` + SQLite + built React app + `cv_worker` YOLOv8n/ByteTrack/RDD2022) inside one free 16 GB RAM container using [`Dockerfile.allinone`](Dockerfile.allinone):
1. Create a new **Space** on Hugging Face -> choose **Docker** -> **CPU basic (2 vCPU, 16 GB RAM, Free)**.
2. Copy [`Dockerfile.allinone`](Dockerfile.allinone) to `Dockerfile` in your Space (or set up a Space `README.md` frontmatter with `sdk: docker` and `app_port: 7860`) and push this repo.
3. Add Space **Secrets / Variables** in Space Settings (optional but recommended):
   - `GEMINI_API_KEY`: your Gemini AI Studio key
   - `MEDIA_TOKEN_SECRET`: random 64-char hex string
   - `VITE_ENABLE_FIREBASE`: `false`
4. Your full-stack public URL (`https://<your-username>-<space-name>.hf.space`) serves every feature with **0 OOM errors**.  
   *(Note: HF free Space `/data` resets if the Space sleeps/rebuilds — download/restore backups in **System Health -> Local Backups**, or attach a free 10 GB Cloudflare R2 bucket via `BACKUP_ENABLED=true`.)*

---

## Option Free-2 — $0 Forever Self-Hosted Live Public Link (Cloudflare Tunnel + Your Laptop / Free Oracle VM)

1. Start ROADSHOW locally using `start-roadshow.bat` (`:8000` CV worker + `:3000` web/SQLite).
2. Install Cloudflare's free CLI once on Windows:
   ```powershell
   winget install Cloudflare.cloudflared
   ```
3. Either open **System Health -> Remote Access -> Start Quick Tunnel** for an instant `https://....trycloudflare.com` URL, OR run a free Cloudflare Named Tunnel (`cloudflared tunnel run ...`) for a permanent custom domain URL with full SSD SQLite persistence and $0 hosting fees.

*(Same command `docker compose up -d --build` also runs 24/7 at $0/month on an **Oracle Cloud Always Free ARM VM** with 24 GB RAM & 200 GB persistent disk.)*

---

## Option A — Managed PaaS Hosting on Railway or Render (Paid Plans for Disk + RAM)

### Render (Blueprint Ready via `render.yaml`)
1. Connect GitHub repository `Akshit-patel2107/ROADSHOW-` on Render -> **New Blueprint** (automatically reads `render.yaml`).
2. `render.yaml` deploys:
   - `roadshow-cv-worker` (`cv_worker/Dockerfile`, bakes `yolov8n.pt` + `models/rdd2022_yolov8n.pt`, exposes `/health`)
   - `roadshow-web` (`Dockerfile`, persistent 20 GB disk mounted at `/data`, sets `ROADSHADOW_DATA_DIR=/data` and `CV_SERVICE_URL`)
3. Set optional production variables in Render Dashboard: `MEDIA_TOKEN_SECRET` (random 64-char hex), `GEMINI_API_KEY` (optional), `APP_URL`, `ALLOWED_ORIGINS`.

### Railway (`railway.json`)
1. Deploy service 1 (`cv-worker`) with Root Directory `/cv_worker` and allocate **2 GB+ RAM**.
2. Deploy service 2 (`roadshow-web`) with Root Directory `/`, attach a **Persistent Volume at `/data`**, set `NODE_ENV=production`, `ROADSHADOW_DATA_DIR=/data`, `AUTH_MODE=local`, `CV_SERVICE_URL=http://<cv-worker-internal>:8000`, and `MEDIA_TOKEN_SECRET`.

---

## Option B — Split Frontend (Vercel) + Backend (Railway / Render)
1. Deploy the backend (`roadshow-web` + `cv-worker`) using Option A (`https://api.your-domain.com`).
2. Deploy the frontend to Vercel (`vercel.json` is pre-configured with SPA rewrites and security headers):
   - Set **Build Env Variable**: `VITE_API_BASE_URL=https://api.your-domain.com` and `VITE_ENABLE_FIREBASE=false`.
3. On the backend (`roadshow-web`), set `ALLOWED_ORIGINS=https://your-app.vercel.app`.

---

## Option C — Docker Compose (Single Linux/Cloud VM with Persistent Volumes)
```bash
docker compose up -d --build
```
Named Docker volumes (`roadshow_data` -> `/data`, `cv_jobs` -> `/app/jobs_data`) preserve SQLite WAL, uploaded videos, annotated videos, evidence images, and backups across container restarts and image upgrades.

---

## Option D — Standalone Local Laptop Operation (Offline-Ready)
### Cross-Platform Support Matrix
| Platform | Status | Notes |
|---|---|---|
| **Windows 10/11 x64** | Supported | Native Node 20+ & Python 3.10+ (`cv_worker/.venv`) |
| **Windows 11 ARM64** | Supported (CPU, x64 Py env) | Run Node 24 ARM64 + `uv`/Python 3.10 x64 `.venv` (`torch 2.14.1+cpu`, `ultralytics 8.4.227`, `opencv 5.1.0`) with `YOLO_CONFIG_DIR` inside `cv_worker/.ultralytics` |
| **Linux x64 / ARM64 (Docker)** | Supported | Official containers use `node:24-slim` + `python:3.10-slim` + FFmpeg |
| **macOS Apple Silicon / Intel** | Supported (CPU/MPS) | Requires Node 20+, `ffmpeg`, Python 3.10 venv with `cv_worker/requirements.txt` |

### Windows One-Click Launcher
- **Start:** Double-click `start-roadshow.bat` (or run `start-roadshow.bat -NoBrowser` in CLI). It verifies Node, Python venv, AI imports, model weights, disk space, builds `dist/`, starts `:8000` & `:3000`, waits for `/api/health` + `cvWorker.workerReachable === true`, and logs to `ROADSHADOW_DATA\logs\`.
- **Stop:** Run `stop-roadshow.bat` (stops only the tracked ROADSHOW PIDs cleanly).

---

## Database Backup, Restoration & Rollback
- **Automated & Manual Backups:** `BackupManager` checkpoints SQLite WAL cleanly via `VACUUM INTO`, computes SHA-256 checksums, archives metadata/reports (plus optional evidence), and stores snapshots inside `ROADSHADOW_DATA/backups/` (and optional S3-compatible bucket via `BACKUP_ENABLED=true`).
- **Restore Procedure:** Open **System Health -> Local Backups -> Verify & Restore** (automatically creates a pre-restore safety snapshot before swapping the SQLite DB cleanly) or call `POST /api/system/backups/:id/restore` as Administrator.
- **Deployment Rollback:** Redeploy the previous container tag / Git commit while keeping the `/data` persistent volume untouched (migrations `v1..v5` are additive and non-destructive).
