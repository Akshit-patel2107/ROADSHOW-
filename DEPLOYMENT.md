# ROADSHOW — Production Deployment, Local Launch & Disaster Recovery Guide

ROADSHOW consists of two stateful/compute services:
1. **Web + API + SQLite WAL Server (`roadshow-web`, port `3000`)** — [Dockerfile](Dockerfile)
2. **Python YOLOv8n + ByteTrack + RDD2022 CV Worker (`cv-worker`, port `8000`)** — [cv_worker/Dockerfile](cv_worker/Dockerfile)

> **Why not serverless Vercel alone for AI processing?**  
> YOLOv8/PyTorch video decoding, FFmpeg processing, ByteTrack tracking, and persistent SQLite WAL storage exceed serverless execution limits and require persistent disk storage. Use Option A, B, or C below.

---

## Option A — Permanent Full-Stack Hosting on Railway or Render (Recommended)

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
