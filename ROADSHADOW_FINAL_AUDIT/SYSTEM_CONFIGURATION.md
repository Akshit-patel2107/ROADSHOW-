# ROADSHADOW 2.0 — Verified System & Runtime Configuration

Audit Timestamp: `2026-12-06T11:46:43.314Z`

## Host Machine Hardware & OS (Observed)
- **Operating System**: Windows (win32 10.0.26300 / arm64)
- **CPU**: Snapdragon(R) X - X126100 - Qualcomm(R) Oryon(TM) CPU (8 logical cores)
- **Physical RAM**: 15.60 GB
- **Disk Space (ROADSHADOW Storage Root)**: 952.68 GB total, 751.57 GB free

## Backend, Frontend & Persistence Stack
- **Node.js Runtime**: v24.18.0
- **Frontend**: React 19.0.1, Vite 8.3.0, TypeScript 7.0.2, Recharts 3.11.1, Leaflet 1.9.4, jsPDF 4.2.1
- **Backend**: Express 4.21.2 (`http://127.0.0.1:3000`), Multer 2.5.0, Zod 4.6.7
- **Database**: Embedded SQLite in **WAL** mode (`ROADSHADOW_DATA/database/roadshadow.db`), `PRAGMA foreign_keys = ON`, `PRAGMA integrity_check = OK`
- **Local Storage Root**: `ROADSHADOW_DATA/` (originals, processed MP4s, thumbnails, evidence frames, reports, backups, temporary chunks)
- **CV Service Timeout**: `CV_SERVICE_TIMEOUT_MS = 1800000 ms` (30 min max) + `CV_SERVICE_STALL_TIMEOUT_MS = 180000 ms` stall watchdog + orphan job cancel
- **Optional Cloud Backup (S3)**: `BACKUP_ENABLED = false` (unconfigured in local audit -> `NOT TESTED`)
- **Gemini AI Summary**: `geminiConfigured = false` (deterministic factual narrative active offline without fabricated cloud claims)

## Computer Vision Worker (`http://127.0.0.1:8000`)
- **Python**: 3.10.22 (`cv_worker/.venv`)
- **Detector**: Ultralytics `8.4.227` — **YOLOv8n** (`cv_worker/yolov8n.pt`, `6,549,796` bytes) on **CPU** (`torch 2.14.1+cpu`, CUDA available: `false`)
- **Classes Monitored**: `0: person`, `1: bicycle`, `2: car`, `3: motorcycle`, `5: bus`, `7: truck`
- **Tracker**: ByteTrack (`cv_worker/bytetrack.yaml`, `lapx 0.13.1`, `scipy 1.15.3`)
- **Video Processing / Rendering**: OpenCV `5.1.0.95`, `imageio-ffmpeg 0.8.2`, monotonic frame timestamps, H.264/MP4 annotated video export
