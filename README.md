# ROADSHADOW 2.0

**Predictive Road Safety, Local-First Video Intelligence & Junction Improvement Platform**  
*See the Risk Before the Accident.*

Developed by **TEAM ADIT** (**Akshit Patel** & **Shah Darshil**) for the **i-Hack Ideathon | IIT Bombay**.

---

## 1. System Architecture (Local-First Hybrid)

ROADSHADOW 2.0 is a full-stack, offline-capable road-safety intelligence platform that pairs local **YOLOv8 + ByteTrack** computer vision, **TTC/PET** surrogate safety physics, and an **8-section Offline AI Video Intelligence Summary** with permanent local disk media storage (**`ROADSHADOW_DATA/`**), **SQLite WAL** persistence, hybrid **Gmail (Firebase Auth) / Local Account** authentication, and optional **S3-compatible** cloud backups.

```
┌───────────────────────────┐      HTTP / JSON / HMAC     ┌──────────────────────────────────┐
│  React 19 + TypeScript    │ ◄─────────────────────────► │  Node.js + Express (server.ts)   │
│  Vite + Tailwind CSS      │   /api/uploads, /api/jobs   │  Multer + FFmpeg + Auth Verify   │
│  Video Library + AI PDF   │   /api/workspace, /api/sys  │  Local Backup & Recovery Manager │
└─────────────┬─────────────┘                             └──────────────┬───────────────────┘
              │                                                          │
              ▼                                                          ├──────────────────────┐
┌───────────────────────────┐                             ┌──────────────▼──────────────┐       │
│  Hybrid Auth Layer        │                             │ Python CV Worker (FastAPI)  │       │
│  • Firebase Gmail OAuth   │                             │ • YOLOv8 Detection          │       │
│  • Local scrypt Sessions  │                             │ • ByteTrack Multi-Tracking  │       │
└───────────────────────────┘                             │ • Calibration / Homography  │       │
                                                          │ • TTC / PET / Collision/UA  │       │
                                                          │ • H.264 Annotated MP4       │       │
                                                          └─────────────────────────────┘       │
                                                                                                ▼
                                                          ┌──────────────────────────────────────┐
                                                          │ ROADSHADOW_DATA/ + SQLite WAL DB     │
                                                          │ • videos/ (originals, processed,     │
                                                          │   thumbnails, incident_clips)        │
                                                          │ • reports/ (pdf, csv, json)          │
                                                          │ • database/roadshadow.db (v1–v3)     │
                                                          │ • backups/ + Optional S3 SigV4 Sync  │
                                                          └──────────────────────────────────────┘
```

### Key Implemented Modules
- **Python Computer Vision Worker (`/cv_worker/`)**:
  - **YOLOv8 Detection** (`detector.py`): Detects `person`, `bicycle`, `car`, `motorcycle`, `bus`, and `truck`.
  - **ByteTrack Tracking** (`tracker.py`): Persistent track IDs (`TRK-0001`, ...), confidence-weighted class voting, duplicate frame handling, and track length filtering.
  - **Trajectory Kinematics** (`trajectory.py`): Ground-plane contact points, causal smoothing, timestamp-accurate pixel/metric speeds, abrupt deceleration, and evasive maneuver shifts (`>= 28°`).
  - **Camera Calibration** (`calibration.py`): Supports uncalibrated image space or 4+ point planar homography with RANSAC, condition-number checks, and reprojection error metrics.
  - **Conflict, Collision-Candidate & Unusual Activity Engine** (`conflict_analyzer.py`, `video_processor.py`): Full-video chunked decoding from frame 0 to EOF, **TTC/PET** computation, cautious `'Possible collision'` / `'Suspected accident'` flags requiring human review, neutral `unusual_activities` detection (counter-flow, >= 4s stationary obstructions, pedestrian clusters, optional restricted zones), and deduplicated time-interval/hourly `traffic_intervals`.
- **Stage 2 Offline AI Video Summary Engine (`src/engine/videoIntelligenceSummary.ts`, `src/engine/videoIntelligencePdf.ts`)**:
  - Generates the **8-section `ROADSHADOW AI VIDEO SUMMARY`** purely locally without requiring paid external APIs (optional grounded Gemini narrative polish when `GEMINI_API_KEY` is configured):
    1. Executive Summary & Coverage Status  
    2. Video Overview Metadata  
    3. Major Incidents & Confidence/Severity Cards  
    4. Interactive Chronological Event Timeline  
    5. Safety Analysis (Most Concerning Observation)  
    6. Neutral Unusual Activity Report  
    7. Deduplicated Traffic Statistics & Interval/Hourly Density  
    8. Automated Safety Recommendations (with downloadable 8-section **PDF**, **CSV**, **JSON**, and **Annotated MP4** exports).
- **Local-First Storage, SQLite & Backup/Recovery (`src/server/`)**:
  - Permanent owner-scoped disk storage under `ROADSHADOW_DATA/` (configurable via `ROADSHADOW_DATA_DIR` or UI; see [LOCAL_FIRST_ARCHITECTURE.md](file:///./LOCAL_FIRST_ARCHITECTURE.md)).
  - Relational **SQLite WAL** persistence (`src/server/sqliteDb.ts`, migrations `v1`–`v3`) surviving refreshes, logouts, and server restarts.
  - Modular `BackupProvider` architecture (`LocalBackupProvider` using `VACUUM INTO` + SHA-256 verification + optional `S3CompatibleBackupProvider` via `AWS4-HMAC-SHA256`) and automated **Library Reconciliation & Thumbnail Rebuild**.
- **Frontend Pages (`/src/pages/`)**:
  - **Persistent Video Library (`/videos`)**: Search, status filtering, sorting, pagination, thumbnails, disk footprint KPIs, original & annotated playback/downloads, and quick AI PDF export.
  - **Video Analysis (`/video-analysis/:videoId`)**: Interactive bounding-box/trajectory canvas, Annotated MP4 toggle, `ROADSHADOW AI VIDEO SUMMARY` panel with clickable timeline jumps, Evidence Frame Viewer, and threshold audit.
  - **Storage & System Health (`/system-health`)**: Live disk capacity & consumption breakdown, SQLite WAL health, Backup & Restore controls, Optional Cloud Backup status, Missing-File Reconciliation, and optional Cloudflare Quick Tunnel control.
  - **Decision Intelligence Suite**: Conflict Events (`/events`), Conflict Fingerprints (`/fingerprints`), Junction Improvement Lab (`/improvement-lab`), Geo Risk Map (`/risk-map`), Analytics & Consultant (`/analytics`), and Safety Reports (`/reports`).

---

## 2. Environment Configuration

Copy `.env.example` to `.env` (never commit `.env` or secrets):

```env
STORAGE_MODE="local"
DATABASE_MODE="sqlite"
PROCESSING_MODE="local"
AUTH_MODE="hybrid"
REMOTE_ACCESS="false"

# Optional external drive path (e.g. D:\ROADSHADOW_DATA)
ROADSHADOW_DATA_DIR=""

CV_SERVICE_URL="http://127.0.0.1:8000"
CV_SERVICE_API_KEY=""
CV_SERVICE_TIMEOUT_MS="300000"
MAX_UPLOAD_MB="250"

# Optional Gemini narrative layer & SUMO adapter
GEMINI_API_KEY="MY_GEMINI_API_KEY"
SUMO_SERVICE_URL=""

# Optional S3-Compatible Cloud Backup (Disabled by default; local storage is primary)
BACKUP_ENABLED="false"
BACKUP_PROVIDER=""
BACKUP_BUCKET=""
BACKUP_REGION="us-east-1"
BACKUP_ACCESS_KEY=""
BACKUP_SECRET_KEY=""
BACKUP_PREFIX="roadshadow/"
BACKUP_ENDPOINT=""
BACKUP_INCLUDE_ORIGINALS="false"
```

---

## 3. Setup & Startup Commands

### A. Python CV Worker (`/cv_worker/`)

On Windows ARM64, use `uv` with `cpython-3.10.22-windows-x86_64-none` (or standard Python 3.10–3.12 on x64):

```bash
cd cv_worker
uv venv .venv --python cpython-3.10.22-windows-x86_64-none
uv pip install --python .venv/Scripts/python.exe --index-url https://download.pytorch.org/whl/cpu torch torchvision
uv pip install --python .venv/Scripts/python.exe -r requirements.txt
```

Start the Python CV worker on port `8000`:

```bash
cd cv_worker
.venv/Scripts/python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
```

### B. Node.js / Express + React Frontend

```bash
npm install --legacy-peer-deps
npm run build
npm run dev
```

Open `http://127.0.0.1:3000` in your browser. See [LOCAL_FIRST_ARCHITECTURE.md](file:///./LOCAL_FIRST_ARCHITECTURE.md) for SQLite migrations, backup/restore procedures, and S3-compatible configuration details.

---

## 4. API Overview

### Express Backend (`server.ts` + `workspaceRoutes.ts`, port `3000`)
- `GET /api/health` & `GET /api/system/health` — Storage disk breakdown, SQLite WAL status, CV worker status, queue summary, backup history, cloud backup state, and library reconciliation metrics.
- `POST /api/auth/local/register`, `POST /api/auth/local/login`, `POST /api/auth/local/logout`, `GET /api/auth/session` — Local scrypt sessions + Firebase ID token verification.
- `GET /api/workspace/bootstrap` & `POST /api/workspace/videos` — Owner-scoped SQLite hydration and persistent workspace saves.
- `POST /api/uploads/video` — Authenticated upload with disk-space guard, `ffmpeg`/`ffprobe` validation, SHA-256 checksum, permanent archival under `ROADSHADOW_DATA/videos/originals/`, and thumbnail extraction.
- `POST /api/processing/jobs`, `GET /api/processing/jobs/:jobId`, `POST /api/calibration/validate` — Sequential CV job execution & homography validation.
- `GET /api/uploads/files/:fileName`, `/api/uploads/annotated/:fileName`, `/api/uploads/thumbnails/:fileName`, `/api/evidence/screenshots/:fileName`, `/api/analyses/:videoId`, `/api/reports/:reportId/download/:format` — Owner-verified protected media & report streaming via signed `mediaToken`.
- `POST /api/system/backups`, `POST /api/system/backups/:backupId/verify`, `POST /api/system/backups/:backupId/restore`, `POST /api/system/reconcile` — Verified online snapshots (`VACUUM INTO`), SHA-256 verification, safe restore, and disk reconciliation.

---

## 5. Testing Commands

```bash
# Python CV worker unit tests
cd cv_worker && .venv/Scripts/python.exe -m unittest test_cv_worker.py -v

# TypeScript typecheck, full unit/persistence/rules test suite, ESLint, and Vite build
npm run lint
npm test
npx eslint firestore.rules
npm run build
```

---

## 6. Known Limitations

- **2D Ground-Plane Approximation**: Without 4+ point camera calibration, separations and speeds are image-space estimates (`px`, `px/s`) rather than metric `km/h`.
- **Human Verification Required**: Flagged conflicts, `'Possible collision'` candidates, neutral `'Unusual activity'` alerts, and Junction Improvement Lab deltas (`SIMULATION ESTIMATE`) are decision-support triage aids requiring qualified engineering/operator verification.
- **CPU Inference Speed**: On CPU-only hosts, long high-FPS videos run sequentially; configure `sampleStride=2` or `targetWidth=640`/`960` when faster turnaround is needed.
