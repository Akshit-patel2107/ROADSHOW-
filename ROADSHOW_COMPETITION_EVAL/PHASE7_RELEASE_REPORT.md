# ROADSHOW — Phase 7 Production Deployment, Stabilization & Release Report

**Release Branch:** `phase7/production-release` -> `main`  
**Release Classification:** **DEVELOPMENT READY** (Local production stack, full-stack container configs, persistence, backup/restore, Windows ARM64/x64 launcher, and automated tests verified; public cloud hosting deployment blocked on external Railway/Render/Vercel account login/credentials).

---

## 1. Hosting & Architecture Summary
- **Recommended Permanent Cloud Architecture:**
  1. **Compute & Storage Backend (`Dockerfile`, `cv_worker/Dockerfile`, `render.yaml`, `railway.json`, `docker-compose.yml`):**
     - `roadshow-web` (`node:24-slim`): Express API gateway + SQLite WAL + static `dist/` SPA + `/data` Persistent Volume mount (`ROADSHADOW_DATA_DIR=/data`).
     - `roadshow-cv-worker` (`python:3.10-slim` + FFmpeg + `torch` + `ultralytics` + `cv2` + `lapx`): Pre-bakes both `yolov8n.pt` (COCO) and `models/rdd2022_yolov8n.pt` (RDD2022 road damage) during Docker build; communicates over private internal service network (`CV_SERVICE_URL`).
  2. **Optional Split Static Frontend (`vercel.json`):**
     - Serves `dist/` globally with SPA rewrite `/(.*) -> /index.html`, connecting to hosted backend via `VITE_API_BASE_URL` and backend `ALLOWED_ORIGINS`.
- **Database & File Persistence:**
  - Single-node / persistent-volume **SQLite WAL** (`node:sqlite`, foreign keys ON, schema migrations `v1..v5`) storing users, sessions, projects, locations, cameras, videos, processing jobs, detections, tracks, conflict events, grouped RDD2022 defects, traffic analytics, experimental risk assessments, incidents, incident history, inspection tasks, inspection findings, notifications, audit logs, and operational reports.
  - Auto-generated persistent HMAC key stored under `ROADSHADOW_DATA/database/.media_secret` (when `MEDIA_TOKEN_SECRET` env var is unset) so media & evidence URLs remain valid across backend restarts.
- **Auth Non-Dependency:**
  - Local SQLite `scrypt` password hashing + bearer sessions operate with **zero dependency on Firebase** (`VITE_ENABLE_FIREBASE` defaults `false`, skipping Firebase SDK initialization and network boot probes).

---

## 2. Hardening, Launchers & Security Improvements
- **Frontend API Resolution (`src/lib/apiClient.ts`):** Added `VITE_API_BASE_URL` support (`resolveApiUrl`), localhost-leak protection on hosted origins, `FIREBASE_AUTH_ENABLED` gating, and HTTP status error formatter (`400/401/403/404/408/413/422/429/502/503/504`).
- **Backend Security Headers & CORS (`server.ts`):** Added `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: strict-origin-when-cross-origin`, production `Strict-Transport-Security`, and `ALLOWED_ORIGINS` env parsing, alongside `.db/.sqlite` direct-download blocking (`403`) and JSON `404` handler for unmatched `/api/*`.
- **Windows Standalone Launcher (`start-roadshow.bat`, `stop-roadshow.bat`, `scripts/launch-roadshow.ps1`):**
  - Verifies Node `>=20`, `cv_worker/.venv`, `torch`/`ultralytics`/`cv2`/`lap` imports with `YOLO_CONFIG_DIR` inside `cv_worker/.ultralytics`, `yolov8n.pt` & `models/rdd2022_yolov8n.pt`, free disk space, builds `dist/` if missing, launches `:8000` & `:3000` in production mode logging to `ROADSHADOW_DATA/logs/`, waits for `/api/health` (`cvWorker.workerReachable === true`), opens browser ONLY when healthy, and stops cleanly by recorded PIDs.

---

## 3. Verification Results (Post-Final-Edit)
- **TypeScript Lint (`npm.cmd run lint`):** Exit 0 (`0` errors).
- **Production Build (`npm.cmd run build`):** `vite build` succeeded (`1.30s`).
- **Full Automated Test Suite (`npm.cmd test`):** `58/58` passed (`0` failed, `0` skipped), including:
  - `src/server/phase6.test.ts` (Phase 6 Incident/Inspection/RBAC/Cross-Org workflows).
  - `src/server/phase7Persistence.test.ts`:
    - Verified user registration, video + incident creation, logout token revocation (`401`), full server shutdown & reboot on the same `ROADSHADOW_DATA_DIR`, persistent `.media_secret` surviving reboot (`200` on evidence screenshot), HTTP `403` on `.db` direct fetch, `nosniff` header, `404` JSON on `/api/does-not-exist`, re-login data retrieval, and real `BackupManager.createBackup` + delete + `restoreBackup` recovery!
- **Python CV Suite (`unittest`):** `15/15` passed (`0.099s`).
- **Live Launcher Verification (`start-roadshow.bat -NoBrowser` -> `stop-roadshow.bat` on Windows 11 ARM64):**
  - Pre-flight passed: Node `v24.18.0 (Arm64)`, Python CV `torch=2.14.1+cpu ultralytics=8.4.227 cv2=5.1.0`, weights verified, `LAUNCH_EXIT=0`, `/api/health` `ok` (`CV_REACHABLE=True`), `/command-centre` SPA status `200` (`XFO=SAMEORIGIN`, `CTO=nosniff`), and `stop-roadshow.bat` terminated both tracked PIDs cleanly.

---

## 4. External Cloud Deployment Blockers (Requires User Action)
No Vercel, Railway, Render, or Docker credentials/CLIs exist in this environment (`docker`, `vercel`, `railway`, `render`, `cloudflared` are not installed/authenticated, and no cloud API keys or paid hosting accounts are provisioned). To publish live on the internet:
1. Log in to **Render** or **Railway** (`Akshit-patel2107/ROADSHOW-` repo) and deploy via `render.yaml` / `railway.json` (or authenticate `vercel` + backend host).
2. Share the generated backend/frontend URLs or connect GitHub auto-deploy to finalize `ALLOWED_ORIGINS` / `VITE_API_BASE_URL` and run live public HTTPS verification.
