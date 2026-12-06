# ROADSHADOW 2.0 — Python Computer Vision Worker

Real-time / batch road-safety video analysis microservice powered by **FastAPI**, **OpenCV**, **Ultralytics YOLOv8**, and **ByteTrack**.

## Features
- **YOLOv8 Detection**: `person`, `bicycle`, `car`, `motorcycle`, `bus`, `truck` (`conf=0.30`, `iou=0.45` configurable).
- **ByteTrack Multi-Object Tracking**: Persistent IDs, confidence-weighted class voting, minimum track length pruning (`min_track_length=10` default).
- **Trajectory Kinematics**: Ground-plane contact approximation (bounding-box bottom-center), light jitter smoothing, pixel speed (`px/s`), acceleration, evasive swerve detection.
- **Camera Calibration**: Supports **Uncalibrated** (image-space estimates) and **Calibrated** (4+ point planar homography with RANSAC + reprojection error check) modes.
- **Near-Miss & Conflict Engine**: Computes mathematically validated Time-to-Collision (**TTC**), Post-Encroachment Time (**PET**), convergence angles, and multi-signal severity (`low`, `moderate`, `high`, `critical`).
- **Annotated Video Output**: Produces synchronized MP4 with distinct styles for pedestrians vs two-wheelers vs four-wheelers, tracking IDs, trails, and conflict callouts.

## Setup (Local Python / `uv`)

> On Windows ARM64, PyTorch publishes `win_amd64` wheels; use `cpython-3.10-windows-x86_64-none` via `uv`.

```bash
cd cv_worker
uv venv .venv --python cpython-3.10.22-windows-x86_64-none
uv pip install --python .venv/Scripts/python.exe -r requirements.txt
```

## Start Worker

```bash
.venv/Scripts/python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000
```

## Endpoints
- `GET /health` — Worker capabilities, model, tracker, and device.
- `POST /calibrate/validate` — Validate 4+ point ground-plane homography.
- `POST /analyze` — Submit video + JSON config asynchronously (`202 Accepted` + `job_id`).
- `GET /jobs/{job_id}` — Poll status, frame progress, and warnings.
- `GET /jobs/{job_id}/result` — Retrieve structured detections, tracks, trajectories, and conflicts.
- `GET /jobs/{job_id}/annotated-video` — Download synchronized annotated MP4.
- `POST /jobs/{job_id}/cancel` — Cancel an active job.
