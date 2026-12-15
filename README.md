# ROADSHOW 3.0

**AI-Powered Road Safety Intelligence, 3D Conflict Fingerprints & Evidence Operations Platform**  
*SEE THE RISK BEFORE THE CRASH.*

Developed by **Akshit Patel & Shrey Patel** for the **IIT Madras Hackathon | National-Level Competition Build**.

See also: [Architecture](./ROADSHOW_3_0_ARCHITECTURE.md) · [Features](./ROADSHOW_3_0_FEATURE_DOCUMENTATION.md) · [Test Report](./ROADSHOW_3_0_TEST_REPORT.md) · [Known Limitations](./ROADSHOW_3_0_KNOWN_LIMITATIONS.md) · [Demo Guide](./ROADSHOW_3_0_DEMO_GUIDE.md) · [Setup Guide](./ROADSHOW_3_0_SETUP_GUIDE.md)

---

## Key Capabilities & New Features

| Capability | Description |
|---|---|
| **AI Video Intelligence & 8-Section PDF** | Offline-first `ROADSHADOW AI VIDEO SUMMARY` generating Executive Summary, Video Overview, Major Incidents (confidence separated from severity), Clickable Chronological Timeline, Safety Analysis, Unusual Activity Report, Deduplicated Traffic Statistics (interval/hourly), Automated Recommendations, and downloadable **8-section PDF / CSV / JSON / Annotated MP4** exports. |
| **YOLOv8 + ByteTrack + Surrogate Physics** | Local FastAPI CV worker decoding full videos frame-by-frame (`chunks_processed` + `complete_coverage` tracking) with TTC, PET, closing speed, trajectory convergence, cautious `'Possible collision'` / `'Suspected accident'` flags (requiring human verification), and 4+ point planar homography calibration. |
| **Neutral Unusual Activity Engine** | Separately flags counter-flow outliers, stationary corridor obstructions (`>= 4s`), pedestrian gatherings (`>= 4`), and optional restricted-zone entries using neutral wording with human-review tags and linked FFmpeg evidence screenshots. |
| **Local-First Hybrid Storage (`ROADSHADOW_DATA/`)** | Permanent owner-scoped filesystem storage for originals, annotated MP4s, thumbnails, incident clips, reports (`pdf`/`csv`/`json`), evidence frames, SQLite database, logs, and backups — surviving refreshes, logouts, and restarts with disk-full safety guards and path-traversal protection. |
| **Persistent SQLite WAL & Migrations (`v1`–`v3`)** | Node built-in `node:sqlite` (`WAL`, foreign keys `ON`) persisting users (`last_login`), projects, locations, cameras, videos, processing jobs, full analysis & `aiSummary` payloads, conflict events, reports (`report_path`), audit logs, and backup history without dropping data on startup. |
| **Persistent Video Library (`/videos`)** | Searchable, filterable, sortable, paginated gallery showing thumbnails, original filenames, upload timestamps, size, resolution, status, conflict counts, report links, original & annotated downloads, and real disk footprint KPIs. |
| **Backup, Recovery & Optional Cloud Sync (`/system-health`)** | Modular `BackupProvider` architecture (`LocalBackupProvider` via `VACUUM INTO` + SHA-256 verification and optional `S3CompatibleBackupProvider` via AWS SigV4), 20% / 10% free-disk warnings, safe DB restore with pre-restore snapshot, and automated disk reconciliation + FFmpeg thumbnail rebuilding. |
| **Hybrid Authentication & Owner Isolation** | Preserves **Firebase Gmail Sign-In** alongside offline **Local Account (`scrypt`)** login; enforces strict server-side `uid` ownership and HMAC-signed short-lived `mediaToken` streaming across videos, thumbnails, screenshots, analysis JSONs, and reports. |
| **Decision Intelligence Suite** | **Conflict Fingerprints** clustering, **Junction Improvement Lab** (digital twin interventions with calibrated estimates), **Geo Risk Map**, **Analytics & Consultant**, and **Safety Reports**. |

---

## 1. System Architecture (Local-First Hybrid)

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

### `ROADSHADOW_DATA/` Persistent Layout

```text
ROADSHADOW_DATA/
├── videos/
│   ├── originals/         # Permanent uploaded MP4/MOV/WebM/AVI footage (unique IDs + SHA-256)
│   ├── processed/         # Rendered YOLOv8 + ByteTrack annotated H.264 MP4s
│   ├── thumbnails/        # Extracted FFmpeg JPEG video posters (auto-rebuilt on recovery)
│   ├── incident_clips/    # Evidence video slices
│   ├── archived/          # Manually archived originals
│   └── temporary/         # Transient upload staging (cleanable from Storage UI)
├── reports/               # Persisted pdf / csv / json exports
├── evidence/              # Linked incident & unusual-activity screenshot frames
├── database/              # roadshadow.db (SQLite WAL + foreign keys)
├── backups/               # Verified snapshots (manifest.json + VACUUM INTO DB + metadata + reports)
├── exports/               # Download packages
└── logs/                  # System runtime & backup logs
```

### Implemented Modules
- **Computer Vision Worker (`/cv_worker/`)**:
  - `detector.py` (YOLOv8 classes), `tracker.py` (ByteTrack persistent IDs), `trajectory.py` (ground-plane contact kinematics, acceleration, evasive shift detection `>= 28°`), `calibration.py` (4+ point RANSAC planar homography with pixel-space fallback), `conflict_analyzer.py` (TTC/PET conflict scoring, cautious `'Possible collision'` candidates, neutral `unusual_activities`, deduplicated `traffic_intervals`), `video_processor.py` (full-video chunked streaming and annotated MP4 rendering).
- **Offline Video Intelligence & Exports (`/src/engine/`)**:
  - `videoIntelligenceSummary.ts` builds all 8 summary sections deterministically from observed CV metrics and optional grounded Gemini commentary (`generatorMode: 'local_deterministic_cv' | 'local_cv_plus_gemini'`).
  - `videoIntelligencePdf.ts` exports multi-page `jsPDF` reports alongside CSV, JSON, and Annotated MP4 downloads.
- **Persistence, Security & Recovery (`/src/server/`)**:
  - `localStorageManager.ts` (configurable storage root outside `dist/`, disk telemetry, path confinement via `resolveConfinedPath`).
  - `sqliteDb.ts` (migrations `v1`, `v2`, `v3`; transactional persistence; job crash recovery).
  - `backupProvider.ts` & `backupManager.ts` (`LocalBackupProvider`, optional `S3CompatibleBackupProvider`, SHA-256 verification, pre-restore snapshot, disk reconciliation & thumbnail rebuild).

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

Open `http://127.0.0.1:3000` in your browser:
- **Video Library**: `http://127.0.0.1:3000/videos`
- **Video Analysis & AI Summary**: `http://127.0.0.1:3000/video-analysis`
- **Storage & Backup Dashboard**: `http://127.0.0.1:3000/system-health`

For detailed migration, backup, and disaster-recovery procedures, see [LOCAL_FIRST_ARCHITECTURE.md](./LOCAL_FIRST_ARCHITECTURE.md).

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
