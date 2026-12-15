# ROADSHOW 3.0 — Local & Team Setup Guide

**Stack:** Node.js + Express + React 19 + Vite 8 + Three.js + SQLite WAL + Optional Python YOLOv8/ByteTrack CV Worker (`cv_worker`)

---

## 1. Prerequisites
- **Node.js** `>= 20.x` (`npm` included)
- **Python** `3.10+` (for optional local YOLOv8/ByteTrack CV Worker video processing)
- **FFmpeg** (for local clip transcoding & evidence frame extraction)

---

## 2. Node.js Frontend + Express API Setup

```bash
cd ROADSHOW--main
npm install --legacy-peer-deps
```

Build and start the unified production-ready server (`http://localhost:3000`):

```bash
npm run build
npm run start
```

Or run in development mode with live Vite HMR:

```bash
npm run dev
```

*(Data automatically persists in SQLite WAL under `ROADSHADOW_DATA/database/roadshadow.db` — including 3D scenes and Validation Lab ground truth across restarts.)*

---

## 3. Optional Python Computer Vision Worker Setup (`cv_worker/`)

```bash
cd cv_worker
python -m venv .venv
# Windows:
.venv\Scripts\activate
pip install -r requirements.txt
uvicorn main:app --host 127.0.0.1 --port 8000
```

Configure `CV_SERVICE_URL=http://127.0.0.1:8000` in `.env` (optional; never commit `.env`).

---

## 4. Verification Commands

```bash
# TypeScript type-check
npm run lint

# Full unit & persistence integration test suite (65 tests)
npm test

# Production bundle build
npm run build

# Python CV worker tests
python -m unittest discover -s cv_worker -p "*test*.py"
```
