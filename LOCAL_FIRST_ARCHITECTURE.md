# ROADSHADOW 2.0 — Local-First Hybrid Architecture & Operations Guide

## 1. Architecture Overview

ROADSHADOW 2.0 runs cleanly offline-first on your local machine without mandatory paid cloud storage or cloud GPUs, while preserving Firebase Google (Gmail) sign-in and supporting optional S3-compatible cloud backups:

- **Primary Media & Evidence Storage (`ROADSHADOW_DATA/`)** — managed by `src/server/localStorageManager.ts` outside `dist/`:
  - `videos/originals/` — permanent user-uploaded traffic videos (atomic staging promotion + SHA-256 checksum + unique video IDs; never auto-deleted).
  - `videos/processed/` — YOLOv8 + ByteTrack annotated H.264 `.mp4` outputs.
  - `videos/thumbnails/` — FFmpeg poster frame `.jpg` thumbnails.
  - `videos/incident_clips/` & `evidence/screenshots/` — extracted incident/unusual-activity evidence frames.
  - `reports/pdf/`, `reports/csv/`, `reports/json/` — exported road-safety reports and `ROADSHADOW AI VIDEO SUMMARY` records.
  - `database/roadshadow.db` — local SQLite WAL database (`node:sqlite` + foreign keys enabled).
  - `backups/` — verified local backup bundles (`manifest.json` + SQLite `VACUUM INTO` snapshot + metadata + reports), plus organized `backups/database/`, `backups/metadata/`, and `backups/reports/`.
  - `logs/` — runtime & backup logs.

- **Local Computer Vision Pipeline (`cv_worker/`)**:
  - FastAPI worker (`cv_worker/main.py`) running local YOLOv8 + ByteTrack + OpenCV homography + TTC/PET conflict scoring + neutral unusual-activity detection + adaptive time-interval statistics.
  - Reads uploaded videos directly from persistent local storage (`ROADSHADOW_DATA/videos/originals/`) and stores completed analysis payloads + offline 8-section `aiSummary` in SQLite.

- **Authentication & User-Wise Library**:
  - **Google (Gmail) Sign-In** (Firebase ID tokens verified server-side via Google public certs in `verifyFirebaseIdToken`) or **Local Account (scrypt + bearer sessions)** (`rs_loc_...`).
  - Authenticated identity (`uid`) is derived solely from verified tokens on the server; frontend requests cannot override `owner_id`.
  - Every user's projects, videos, analyses, conflict events, and reports are scoped to `owner_id` (plus `ADMINISTRATOR` oversight) and secured via HMAC-signed short-lived `mediaToken` parameters for `<video>` / `<img>` streaming.

---

## 2. Environment Variables (`.env`)

Copy `.env.example` to `.env` (never commit `.env` or credentials to GitHub):

```env
STORAGE_MODE="local"
DATABASE_MODE="sqlite"
PROCESSING_MODE="local"
AUTH_MODE="hybrid"
REMOTE_ACCESS="false"

# Optional external/secondary drive location for ROADSHADOW_DATA (e.g. D:\ROADSHADOW_DATA)
ROADSHADOW_DATA_DIR=""

CV_SERVICE_URL="http://127.0.0.1:8000"
CV_SERVICE_API_KEY=""
CV_SERVICE_TIMEOUT_MS="300000"
MAX_UPLOAD_MB="250"

# Optional Cloud Backup (disabled by default; S3 / Cloudflare R2 / MinIO / B2 / Wasabi)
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

## 3. SQLite Database Migrations (`src/server/sqliteDb.ts`)

Migrations run idempotently on server startup (`schema_migrations`) without deleting or resetting existing data:

1. **v1 (`initial_local_first_schema`)**: Core relational tables (`users`, `local_sessions`, `projects`, `locations`, `cameras`, `videos`, `upload_history`, `processing_jobs`, `video_analyses`, `calibration_settings`, `conflict_events`, `recommendations`, `reports`, `notifications`, `storage_metadata`, `app_settings`, `audit_logs`, `backups_history`).
2. **v2 (`video_intelligence_summary_columns`)**: Adds `unusual_activities_json`, `traffic_intervals_json`, `coverage_json`, and `ai_summary_json` on `video_analyses`.
3. **v3 (`hybrid_storage_and_backup_tracking`)**: Adds `users.last_login`, `reports.report_path`, and extended `backups_history` audit columns (`backup_type`, `provider`, `file_count`, `backup_status`, `last_verified_at`, `cloud_object_key`, `error_message`).

---

## 4. Backup, Verification & Disaster Recovery Workflow

- **Create Verified Backup (`BackupManager.createBackup`)**:
  - Uses online consistent SQLite `VACUUM INTO` snapshots (never raw file copies during writes).
  - Computes SHA-256 (`db_sha256`), writes `manifest.json`, copies safe config templates (never `.env`), backs up PDF/CSV/JSON reports, and excludes bulky original videos unless explicitly enabled (`BACKUP_INCLUDE_ORIGINALS=true`).
  - If `BACKUP_ENABLED=true` and `BACKUP_*` credentials are set, uploads & SHA-256 verifies objects with `S3CompatibleBackupProvider` (`AWS4-HMAC-SHA256`) using automatic retry on transient failure. If cloud is unreachable/unconfigured, the local backup remains intact and the dashboard reports the honest cloud error.

- **Restore & Disk Reconciliation (`BackupManager.restoreBackup` / `/system-health`)**:
  1. Verifies backup `manifest.json` SHA-256 checksum and runs `PRAGMA integrity_check` on the snapshot before touching the live DB.
  2. Automatically creates a pre-restore safety snapshot when the live database is readable.
  3. Safely closes active SQLite handles, clears stale `-wal`/`-shm` files, swaps in the verified snapshot, and reopens the database.
  4. Restores backed-up report artifacts under `ROADSHADOW_DATA/reports/`.
  5. Runs **`reconcileLibraryWithDisk()`**: compares every SQLite video row against `ROADSHADOW_DATA/videos/originals/` and `processed/`, flags missing media honestly (never pretends unbacked originals were recovered), and rebuilds missing JPEG thumbnails using FFmpeg whenever originals are present on disk.

---

## 5. Exact Commands to Start ROADSHADOW 2.0 (Windows PowerShell)

1. **Terminal 1 — Local YOLOv8 + ByteTrack Python CV Worker (`127.0.0.1:8000`)**:
   ```powershell
   cd cv_worker
   .\.venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
   ```
2. **Terminal 2 — ROADSHADOW Express API + React/Vite UI (`127.0.0.1:3000`)**:
   ```powershell
   npm.cmd run dev
   ```
3. Open `http://127.0.0.1:3000` in your browser.
4. **Navigate directly to**:
   - **Video Library**: `http://127.0.0.1:3000/videos`
   - **Storage & Backup Dashboard**: `http://127.0.0.1:3000/system-health`
   - **Video Analysis & AI Summary**: `http://127.0.0.1:3000/video-analysis`
