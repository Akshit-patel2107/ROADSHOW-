# ROADSHOW — Phase 7 Codebase Inspection & Technical Architecture Report

**Audit Branch:** `phase7/production-release` (branched from `main` `7b5ad34`)  
**Inspected Machine Environment:** Windows 11 ARM64 (`OSArchitecture: Arm64`), Node `v24.18.0` (native ARM64), Python `3.10.22` (`cv_worker/.venv`, x64/AMD64 emulation via `uv`, `torch 2.14.1+cpu`, `ultralytics 8.4.227`, `opencv-python-headless 5.1.0`, `lap 0.13.1`, CUDA unavailable).

---

## 1. Existing Stack & Entry Points Identified
- **Frontend:** React `19.0.1` + TypeScript (`tsc --noEmit`) + Vite `8.3.0` (`vite.config.ts`), Tailwind CSS v4, Recharts `3.11.1`, Leaflet `1.9.4`, `jsPDF 4.2.1`.
- **Web Backend & API Server:** Express `4.21.2` (`server.ts`, `src/server/workspaceRoutes.ts`, `src/server/phase6Routes.ts`) serving both `/api/*` and Vite dev/production SPA (`dist/` when `NODE_ENV=production`).
- **Database:** `node:sqlite` (`DatabaseSync`, WAL mode enabled, foreign keys enabled, Migrations v1–v5 in `src/server/sqliteDb.ts` & `src/server/phase6Store.ts`).
- **File & Evidence Storage:** `LocalFilesystemStorageProvider` (`src/server/localStorageManager.ts`) storing originals, processed videos, thumbnails, PDF/CSV/JSON reports, evidence/inspection images, SQLite DB, and verified SHA-256 backups under `ROADSHADOW_DATA_DIR` (or `/data` in Docker). Optional S3-compatible backup (`src/server/backupProvider.ts`) via env vars.
- **CV Engine:** FastAPI microservice (`cv_worker/main.py`) with YOLOv8n (`yolov8n.pt`), ByteTrack (`bytetrack.yaml`), RDD2022 road damage model (`cv_worker/models/rdd2022_yolov8n.pt`), Stage A–D multi-stage collision verifier (`collision_verifier.py`), and traffic intelligence (`traffic_intelligence.py`).

---

## 2. Codebase Gap Audit Findings (Before Phase 7 Hardening)
1. **Frontend API Base URL (`src/lib/apiClient.ts`):** All calls used relative `/api/...`, preventing split frontend hosting (e.g. Vercel frontend -> separate HTTPS backend API) without `VITE_API_BASE_URL` resolution.
2. **Firebase Boot Check (`src/context/RoadshadowContext.tsx`, `src/components/AuthScreen.tsx`):** Backend uses 100% SQLite scrypt + bearer sessions (`rs_loc_...`) without Firebase, yet client boot initiated `onAuthStateChanged` even when Firebase is unused/unconfigured (`VITE_ENABLE_FIREBASE` flag missing).
3. **`MEDIA_TOKEN_SECRET` Persistence (`server.ts`):** Generated a volatile random secret in RAM on every restart unless `MEDIA_TOKEN_SECRET` env var was explicitly set, causing stored browser `mediaToken` values to fail after restart.
4. **Docker & RDD2022 Weights (`cv_worker/Dockerfile`):** Pre-baked `yolov8n.pt` only; did not include or fetch `models/rdd2022_yolov8n.pt`, which would leave Phase 2 road damage unprovisioned in clean container builds.
5. **Local Windows Launcher & ARM64 Path Hygiene:** Global `python` is absent on this ARM64 laptop; execution requires `cv_worker/.venv/Scripts/python.exe` with `YOLO_CONFIG_DIR` set locally (`cv_worker/.ultralytics`) to prevent `%APPDATA%\Ultralytics\settings.json` permission denials (`WinError 5`). No `start-roadshow.bat` or `stop-roadshow.bat` existed.
6. **External Cloud Hosting Credentials:** `docker`, `vercel`, `railway`, `render`, and `cloudflared` CLIs are not installed, and no cloud hosting API tokens or PostgreSQL/S3 credentials exist in `.env` (`GEMINI_API_KEY` currently holds placeholder `MY_GEMINI_API_KEY`).

---

## 3. Pre-Hardening Feature Classification

| Feature / Subsystem | Pre-Phase 7 Classification | Basis in Inspected Code & Tests |
|---|---|---|
| Frontend UI & Vite Build | **IMPLEMENTED** | Compiles cleanly with `vite build`; needed `VITE_API_BASE_URL` + `vercel.json` for split deploy |
| Node/Express API + SQLite v1–v5 | **IMPLEMENTED** | Verified `57/57` automated tests; needed persistent `MEDIA_TOKEN_SECRET` fallback & `ALLOWED_ORIGINS` env support |
| Phase 1 Stage A–D Accident Verifier | **IMPLEMENTED** | `11/11` CV tests + 25-video eval in repo |
| Phase 2 RDD2022 Road Damage | **IMPLEMENTED** | `4/4` unit tests + RDD2022 labeled metrics; needed Dockerfile weight provisioning |
| Phase 3 Traffic Intelligence | **IMPLEMENTED** | Track-ID counting, occupancy density, congestion queues, direction-gated wrong-way verified |
| Phase 4 Road Risk (`EXPERIMENTAL`) | **IMPLEMENTED** | Strict `INSUFFICIENT DATA` & no-fake-GPS verified in `engine.test.ts` |
| Phase 5 AI Summary, Q&A & PDF | **IMPLEMENTED** | Consistency audit & offline deterministic fallback verified |
| Phase 6 Command Centre, Incidents, Inspections, Orgs | **IMPLEMENTED** | Verified `phase6.test.ts` end-to-end HTTP/SQLite/RBAC suite |
| Local SQLite Backup & Restore | **IMPLEMENTED** | `BackupManager` present; needs live Phase 7 backup/restore E2E verification |
| Local Windows Launcher (`start-roadshow.bat`) | **NOT IMPLEMENTED** | Missing in workspace root; required by Section 9 |
| Live Continuous RTSP Frame Relay | **BLOCKED BY EXTERNAL SERVICE** | TCP probe works; continuous RTSP stream decoder worker not provisioned |
| Gemini Multimodal LLM Narrative | **BLOCKED BY EXTERNAL SERVICE** | Server `.env` has placeholder `MY_GEMINI_API_KEY`; local deterministic summary/Q&A operates standalone |
| Hosted Cloud Deployment (Public Permanent URL) | **BLOCKED BY EXTERNAL SERVICE** | No Vercel/Railway/Render CLI auth, Docker daemon, or paid cloud DB credentials available to assistant |
