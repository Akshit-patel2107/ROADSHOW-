# ROADSHADOW 2.0

**AI Road Safety Intelligence & Junction Improvement Platform**  
*See the Risk Before the Accident.*

Developed by **TEAM ADIT** (**Akshit Patel** & **Shah Darshil**) for the **i-Hack Ideathon | IIT Bombay**.

---

## 1. System Architecture

ROADSHADOW 2.0 is a full-stack road-safety video intelligence platform combining real computer vision tracking, surrogate near-miss physics, recurring pattern clustering, transparent junction engineering simulations, and optional Gemini explanation layers.

```
┌───────────────────────────┐      HTTP / JSON / XHR      ┌──────────────────────────────┐
│  React 19 + TypeScript    │ ◄─────────────────────────► │  Node.js + Express (server.ts)│
│  Vite + Tailwind CSS      │   /api/uploads, /api/jobs   │  Multer + FFmpeg probing     │
│  Interactive Canvas + PDF │   /api/calibration, /api/ai │  Firebase RS256 Auth verify  │
└─────────────┬─────────────┘                             └──────────────┬───────────────┘
              │                                                          │ Multipart + Poll
              ▼                                                          ▼
┌───────────────────────────┐                             ┌──────────────────────────────┐
│  Firebase Auth + Firestore│                             │  Python CV Worker (/cv_worker)│
│  RBAC + Security Rules    │                             │  FastAPI + OpenCV + YOLOv8   │
│  (firestore.rules)        │                             │  ByteTrack + Homography      │
└───────────────────────────┘                             │  TTC / PET Conflict Engine   │
                                                          └──────────────────────────────┘
```

### Key Implemented Modules
- **Python Computer Vision Worker (`/cv_worker/`)**:
  - **YOLOv8 Detection** (`detector.py`): Detects `person`, `bicycle`, `car`, `motorcycle`, `bus`, and `truck` (`conf=0.30`, `iou=0.45` configurable).
  - **ByteTrack Tracking** (`tracker.py`): Persistent track IDs (`TRK-0001`, ...), confidence-weighted class voting, duplicate frame removal, and minimum track length filtering (`10` frames default).
  - **Trajectory Kinematics** (`trajectory.py`): Bottom-center ground-plane contact approximation, light 3-point causal smoothing, timestamp-accurate pixel speeds (`px/s`), accelerations, evasive heading-shift detection (`>= 28°`), and occlusion-gap protection.
  - **Camera Calibration** (`calibration.py`): Supports **Mode A (Uncalibrated Pixel Space)** and **Mode B (Calibrated 4+ Point Planar Homography)** with RANSAC, condition-number checks, metric reprojection error, and automatic fallback to pixel space if points are invalid or collinear.
  - **Conflict & Near-Miss Engine** (`conflict_analyzer.py`): Computes mathematically validated **Time-to-Collision (TTC)** and **Post-Encroachment Time (PET)**, rejects receding/static overlaps and routine parallel following, classifies severity (`low`, `moderate`, `high`, `critical`), and stores full per-event evidence.
  - **Annotated Video Rendering** (`video_processor.py`): Produces synchronized MP4 output (`+faststart` H.264 when FFmpeg is available) with distinct bounding-box styles for pedestrians, two-wheelers, and four-wheelers, trajectory trails, and conflict callouts.
- **Express Backend (`server.ts`)**:
  - Validates uploaded MP4/MOV/WebM videos via `ffprobe` / `ffmpeg`, generates JPEG thumbnails, enforces owner-scoped job access and rate limits, dispatches async jobs to `CV_SERVICE_URL` or Two-Stage Gemini AI, serves annotated MP4s (`/api/uploads/annotated/:fileName`) and full disk-persisted analysis JSON (`/api/analyses/:videoId`), and proxies calibration checks (`/api/calibration/validate`).
- **Frontend Experience (`/src/pages/`)**:
  - **Upload Video (`/upload`)**: Engine selector (`CV_SERVICE` / `GEMINI_AI`), YOLOv8 + ByteTrack parameters, interactive 4+ point road-plane calibration picker, live job progress, and persistent job history.
  - **Video Analysis (`/video-analysis/:videoId`)**: Aspect-ratio-accurate canvas bounding-box & trajectory overlay, toggleable **Interactive Overlay** vs **Annotated MP4** player, per-track visibility filtering & telemetry inspection, conflict timeline markers, `-2.5s / +2.5s` replay, and full metrics summary.
  - **Conflict Events (`/events`)**: Filter by severity, validation status, conflict type, road-user class, time range, and source (`Real` vs `Demo`), plus human validation without overwriting `originalConflictType`.
  - **Conflict Fingerprints (`/fingerprints`)**: Groups recurring conflicts by location, time window, road-user pairing, and spatial zone (`calibrated_meters` or `image_space_zone`), showing single observations separately.
  - **Junction Improvement Lab (`/improvement-lab`)**: Interactive 7-intervention IRC sandbox with live SVG schematic and `SIMULATION ESTIMATE` caveats anchored to observed site conflicts.
  - **Automated Safety Reports (`/reports`)**: Generates multi-section municipal PDF (`jsPDF`), CSV, JSON, and Print reports covering video metadata, CV configuration, calibration status, TTC/PET observations, fingerprints, Improvement Lab estimates, recommendations, and technical limitations.

---

## 2. Environment Configuration

Copy `.env.example` to `.env`:

```env
GEMINI_API_KEY=""               # Optional: required only for Gemini explanations / Gemini video mode
APP_URL="http://localhost:3000"
MAX_UPLOAD_MB="250"
GEMINI_SEGMENT_TIMEOUT_MS="45000"

CV_SERVICE_URL="http://127.0.0.1:8000"
CV_SERVICE_API_KEY=""           # Optional shared secret header (X-API-Key)
CV_SERVICE_TIMEOUT_MS="300000"

SUMO_SERVICE_URL=""             # Optional external SUMO micro-simulation worker
```

- **Honest Failure Guarantee**: When `CV_SERVICE_URL` is unreachable, ROADSHADOW reports the worker as unavailable and never substitutes simulated detections or demo conflicts in Real Analysis mode.
- **Standalone CV**: Computer vision detection, tracking, TTC/PET conflict scoring, and annotated MP4 generation continue to work even when `GEMINI_API_KEY` is unset.

---

## 3. Setup & Startup Commands

### A. Python CV Worker (`/cv_worker/`)

On Windows ARM64, PyTorch publishes `win_amd64` wheels; use `uv` with `cpython-3.10.22-windows-x86_64-none` (or standard Python 3.10–3.12 on x64 Linux/Windows):

```bash
cd cv_worker
uv venv .venv --python cpython-3.10.22-windows-x86_64-none
uv pip install --python .venv/Scripts/python.exe --index-url https://download.pytorch.org/whl/cpu torch torchvision
uv pip install --python .venv/Scripts/python.exe -r requirements.txt
```

Start the FastAPI CV worker on port `8000`:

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

Open `http://localhost:3000` in your browser (sign in with Firebase Auth or launch Demonstration Mode).

---

## 4. API Documentation (Express & Python Worker)

### Express (`server.ts`, port `3000`)
- `GET /api/health` — Live status of Python `cvWorker`, `aiVideoEngine`, `sumoAdapter`, and `geminiConfigured`.
- `POST /api/uploads/video` — Authenticated multipart upload with `ffprobe`/`ffmpeg` validation and thumbnail extraction.
- `POST /api/calibration/validate` — Validates 4+ point planar homography via the Python CV worker.
- `POST /api/processing/jobs` — Enqueues async `CV_SERVICE` or `GEMINI_AI` job with detection & calibration config (`202 Accepted`).
- `GET /api/processing/jobs` & `GET /api/processing/jobs/:jobId` — Polls job progress, timings, warnings, and `resultPayload`.
- `POST /api/processing/jobs/:jobId/cancel` & `POST /api/processing/jobs/:jobId/retry` — Cancels or retries jobs.
- `GET /api/analyses/:videoId` — Returns full disk-persisted CV analysis JSON (beyond Firestore document limits).
- `GET /api/uploads/annotated/:fileName` — Serves CV-rendered annotated MP4.
- `POST /api/ai/*` — Grounded Gemini explanation, recommendations, report summary, and analytics query endpoints.

### Python CV Worker (`cv_worker/main.py`, port `8000`)
- `GET /health`
- `POST /calibrate/validate`
- `POST /analyze`
- `GET /jobs/{job_id}`
- `GET /jobs/{job_id}/result`
- `GET /jobs/{job_id}/annotated-video`
- `POST /jobs/{job_id}/cancel`

---

## 5. Testing Commands

```bash
# Python CV worker unit tests
cd cv_worker && .venv/Scripts/python.exe test_cv_worker.py

# TypeScript typecheck, engine unit tests, Firestore rules lint, and production build
npx tsc --noEmit
npx tsx --test src/engine/engine.test.ts src/engine/geminiVideoAnalysis.test.ts src/engine/videoPipelinePlanner.test.ts
npx eslint firestore.rules
npm run build
```

---

## 6. Known Limitations & Troubleshooting

- **2D Ground-Plane Approximation**: Bounding-box bottom-centers approximate road contact. Without 4+ point camera calibration, separations and speeds are image-space estimates (`px`, `px/s`), not physical meters or `km/h`.
- **Planar Homography Scope**: Calibrated mode assumes a flat road plane; vehicles far outside the calibrated polygon or tall vehicle roofs can exhibit perspective distortion.
- **Provisional Risk & Simulation Estimates**: Risk scores (`0–100`) and Junction Improvement Lab deltas (`SIMULATION ESTIMATE`) are decision-support triage tools, not calibrated crash probabilities.
- **CPU Inference Speed**: On CPU-only hosts, use `sampleStride=2` or `targetWidth=640`/`960` on long high-FPS videos for faster turnaround.
