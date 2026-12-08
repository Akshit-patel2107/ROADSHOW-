"""FastAPI Computer Vision Worker for ROADSHADOW 2.0 (YOLOv8 + ByteTrack + TTC/PET)."""

from __future__ import annotations

import json
import secrets
import shutil
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Optional

import cv2
import torch
from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse

import config  # noqa: E402,F401 - sets YOLO_CONFIG_DIR before importing detector/ultralytics
from calibration import build_calibrator
from config import COCO_TO_ROADSHADOW, settings
from schemas import (
    AnalysisConfigRequest,
    CalibrationConfig,
    CalibrationValidationResult,
    CvAnalysisResultSchema,
    CvJobStatusResponse,
)
from video_processor import process_video_pipeline


app = FastAPI(
    title="ROADSHADOW 2.0 CV Worker",
    version="2.0.0",
    description="YOLOv8 + ByteTrack multi-object tracking, trajectory kinematics, homography calibration, and TTC/PET conflict engine.",
)

EXECUTOR = ThreadPoolExecutor(max_workers=1)
JOBS_LOCK = threading.Lock()
JOB_STORE: Dict[str, Dict[str, Any]] = {}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def verify_api_key(x_api_key: Optional[str] = Header(default=None)) -> None:
    if not settings.api_key:
        return
    if not x_api_key or not secrets.compare_digest(x_api_key.strip(), settings.api_key):
        raise HTTPException(status_code=401, detail="Invalid or missing CV worker API key.")


def _update_job(job_id: str, **updates: Any) -> None:
    with JOBS_LOCK:
        if job_id in JOB_STORE:
            JOB_STORE[job_id].update(updates)
            JOB_STORE[job_id]["updated_at"] = _now_iso()


def _is_cancelled(job_id: str) -> bool:
    with JOBS_LOCK:
        return JOB_STORE.get(job_id, {}).get("status") == "cancelled"


def _run_job_worker(job_id: str, video_path: Path, job_dir: Path, config: AnalysisConfigRequest) -> None:
    t0 = time.perf_counter()
    _update_job(job_id, status="processing", progress=5, stage_message="Starting YOLOv8 + ByteTrack pipeline...")

    def on_progress(pct: int, msg: str, proc_f: int, total_f: int) -> None:
        _update_job(
            job_id,
            progress=pct,
            stage_message=msg,
            processed_frames=proc_f,
            total_frames=total_f,
            processing_time_ms=int((time.perf_counter() - t0) * 1000),
        )

    def on_metrics(metrics: Dict[str, Any]) -> None:
        updates: Dict[str, Any] = {
            "processing_time_ms": int((time.perf_counter() - t0) * 1000),
        }
        for key in ("processing_fps", "eta_seconds", "device_used", "stage_timings"):
            if key in metrics:
                updates[key] = metrics[key]
        _update_job(job_id, **updates)

    try:
        result = process_video_pipeline(
            job_id=job_id,
            video_path=video_path,
            job_dir=job_dir,
            config=config,
            progress_cb=on_progress,
            cancel_check=lambda: _is_cancelled(job_id),
            metrics_cb=on_metrics,
        )
        if _is_cancelled(job_id):
            return

        result_path = job_dir / "result.json"
        result_path.write_text(result.model_dump_json(by_alias=True, indent=2), encoding="utf-8")

        fps_label = f"{result.processing_fps:.1f} FPS · " if result.processing_fps else ""
        print(
            f"[CV_WORKER] job={job_id} device={result.device_used or 'cpu'} "
            f"fps={result.processing_fps or 0:.2f} total_ms={result.processing_time_ms} "
            f"timings={result.stage_timings}",
            flush=True,
        )

        _update_job(
            job_id,
            status="completed",
            progress=100,
            stage_message=f"Completed ({fps_label}{result.detections_summary.unique_tracks} tracks, {len(result.conflicts)} conflicts).",
            processed_frames=result.video_metadata.processed_frames,
            total_frames=result.video_metadata.total_frames,
            processing_time_ms=result.processing_time_ms,
            processing_fps=result.processing_fps,
            eta_seconds=0.0,
            device_used=result.device_used,
            stage_timings=result.stage_timings,
            warnings=result.warnings,
            result_path=str(result_path),
        )
    except Exception as exc:
        if _is_cancelled(job_id):
            return
        _update_job(
            job_id,
            status="failed",
            progress=0,
            stage_message="CV video processing failed.",
            processing_time_ms=int((time.perf_counter() - t0) * 1000),
            error=str(exc)[:600],
        )


@app.get("/health")
def health() -> Dict[str, Any]:
    device = "cuda" if torch.cuda.is_available() else "cpu"
    return {
        "status": "ok",
        "service": "ROADSHADOW CV Worker",
        "model": f"YOLOv8 ({settings.model_path})",
        "tracker": settings.tracker_config,
        "device": device,
        "opencv_version": cv2.__version__,
        "classes": sorted(set(COCO_TO_ROADSHADOW.values())),
        "defaults": {
            "conf_threshold": settings.default_conf_threshold,
            "iou_threshold": settings.default_iou_threshold,
            "min_track_length": settings.default_min_track_length,
            "sample_stride": settings.default_sample_stride,
        },
        "async_jobs_supported": True,
        "supported_formats": ["video/mp4", "video/quicktime", "video/webm", "video/x-msvideo"],
    }


@app.post("/calibrate/validate", response_model=CalibrationValidationResult, dependencies=[Depends(verify_api_key)])
def validate_calibration_endpoint(
    payload: Dict[str, Any],
) -> CalibrationValidationResult:
    frame_w = int(payload.get("frame_width", 1280))
    frame_h = int(payload.get("frame_height", 720))
    raw_cal = payload.get("calibration") or payload
    cal_cfg = CalibrationConfig.model_validate(raw_cal)
    return build_calibrator(cal_cfg, frame_w, frame_h).validation


@app.post("/analyze", status_code=202, dependencies=[Depends(verify_api_key)])
async def analyze_video(
    video: UploadFile = File(...),
    config_json: Optional[str] = Form(default=None),
) -> Dict[str, Any]:
    filename = Path(video.filename or "upload.mp4").name
    ext = Path(filename).suffix.lower()
    if ext not in {".mp4", ".mov", ".avi", ".webm"}:
        raise HTTPException(status_code=400, detail=f"Unsupported video extension '{ext}'. Use MP4, MOV, AVI, or WebM.")

    try:
        config = (
            AnalysisConfigRequest.model_validate_json(config_json)
            if config_json and config_json.strip()
            else AnalysisConfigRequest()
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid config_json: {exc}") from exc

    job_id = f"cvjob_{int(time.time() * 1000)}_{secrets.token_hex(4)}"
    job_dir = settings.jobs_dir / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    input_path = job_dir / f"input{ext}"

    total_written = 0
    try:
        with input_path.open("wb") as out_f:
            while True:
                chunk = await video.read(1024 * 1024)
                if not chunk:
                    break
                total_written += len(chunk)
                if total_written > settings.max_upload_bytes:
                    raise HTTPException(status_code=413, detail="Video exceeds CV worker max upload size.")
                out_f.write(chunk)
    except HTTPException:
        input_path.unlink(missing_ok=True)
        raise
    except Exception as exc:
        input_path.unlink(missing_ok=True)
        raise HTTPException(status_code=500, detail=f"Failed to store incoming video: {exc}") from exc

    if total_written == 0:
        input_path.unlink(missing_ok=True)
        raise HTTPException(status_code=400, detail="Uploaded video file is empty.")

    now = _now_iso()
    with JOBS_LOCK:
        JOB_STORE[job_id] = {
            "job_id": job_id,
            "status": "queued",
            "progress": 2,
            "stage_message": "Queued for YOLOv8 + ByteTrack processing...",
            "processed_frames": 0,
            "total_frames": 0,
            "processing_time_ms": 0,
            "error": None,
            "warnings": [],
            "created_at": now,
            "updated_at": now,
            "job_dir": str(job_dir),
            "result_path": None,
        }

    EXECUTOR.submit(_run_job_worker, job_id, input_path, job_dir, config)
    return {"job_id": job_id, "status": "queued"}


@app.post("/analyze-local", status_code=202, dependencies=[Depends(verify_api_key)])
async def analyze_local_video(payload: Dict[str, Any]) -> Dict[str, Any]:
    """Zero-copy local filesystem handoff when Express and CV worker run on the same host."""
    if not settings.allow_local_paths:
        raise HTTPException(status_code=403, detail="Local path handoff is disabled on this CV worker.")
    raw_path = str(payload.get("file_path") or "").strip()
    if not raw_path:
        raise HTTPException(status_code=400, detail="Missing file_path.")
    video_path = Path(raw_path).resolve()
    ext = video_path.suffix.lower()
    if ext not in {".mp4", ".mov", ".avi", ".webm"}:
        raise HTTPException(status_code=400, detail=f"Unsupported video extension '{ext}'.")
    if not video_path.exists() or not video_path.is_file():
        raise HTTPException(status_code=404, detail="Local video file not found.")
    size_bytes = video_path.stat().st_size
    if size_bytes <= 0:
        raise HTTPException(status_code=400, detail="Local video file is empty.")
    if size_bytes > settings.max_upload_bytes:
        raise HTTPException(status_code=413, detail="Video exceeds CV worker max upload size.")

    raw_cfg = payload.get("config")
    try:
        config = AnalysisConfigRequest.model_validate(raw_cfg) if isinstance(raw_cfg, dict) else AnalysisConfigRequest()
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid config: {exc}") from exc

    job_id = f"cvjob_{int(time.time() * 1000)}_{secrets.token_hex(4)}"
    job_dir = settings.jobs_dir / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    now = _now_iso()
    with JOBS_LOCK:
        JOB_STORE[job_id] = {
            "job_id": job_id,
            "status": "queued",
            "progress": 2,
            "stage_message": "Queued (zero-copy local handoff) for YOLOv8 + ByteTrack...",
            "processed_frames": 0,
            "total_frames": 0,
            "processing_time_ms": 0,
            "processing_fps": None,
            "eta_seconds": None,
            "device_used": None,
            "stage_timings": None,
            "error": None,
            "warnings": [],
            "created_at": now,
            "updated_at": now,
            "job_dir": str(job_dir),
            "result_path": None,
        }

    EXECUTOR.submit(_run_job_worker, job_id, video_path, job_dir, config)
    return {"job_id": job_id, "status": "queued"}


@app.get("/jobs/{job_id}", response_model=CvJobStatusResponse, dependencies=[Depends(verify_api_key)])
def get_job_status(job_id: str) -> CvJobStatusResponse:
    with JOBS_LOCK:
        job = JOB_STORE.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="CV job not found.")
        return CvJobStatusResponse(**{k: v for k, v in job.items() if k in CvJobStatusResponse.model_fields})


@app.post("/jobs/{job_id}/cancel", response_model=CvJobStatusResponse, dependencies=[Depends(verify_api_key)])
def cancel_job(job_id: str) -> CvJobStatusResponse:
    with JOBS_LOCK:
        job = JOB_STORE.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="CV job not found.")
        if job["status"] in ("completed", "failed"):
            raise HTTPException(status_code=409, detail=f"Cannot cancel job in '{job['status']}' state.")
        job["status"] = "cancelled"
        job["stage_message"] = "Job cancelled by caller."
        job["updated_at"] = _now_iso()
        return CvJobStatusResponse(**{k: v for k, v in job.items() if k in CvJobStatusResponse.model_fields})


@app.get("/jobs/{job_id}/result", response_model=CvAnalysisResultSchema, dependencies=[Depends(verify_api_key)])
def get_job_result(job_id: str) -> Any:
    with JOBS_LOCK:
        job = JOB_STORE.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="CV job not found.")
        status = job["status"]
        result_path = job.get("result_path")
        err = job.get("error")

    if status == "failed":
        raise HTTPException(status_code=500, detail=err or "Job failed.")
    if status != "completed" or not result_path:
        raise HTTPException(status_code=409, detail=f"Job is '{status}', result not ready yet.")

    data = json.loads(Path(result_path).read_text(encoding="utf-8"))
    return data


@app.get("/jobs/{job_id}/annotated-video", dependencies=[Depends(verify_api_key)])
def get_annotated_video(job_id: str) -> FileResponse:
    with JOBS_LOCK:
        job = JOB_STORE.get(job_id)
        if not job:
            raise HTTPException(status_code=404, detail="CV job not found.")
        job_dir = Path(job["job_dir"])

    video_file = job_dir / "annotated.mp4"
    if not video_file.exists():
        raise HTTPException(status_code=404, detail="Annotated video not available for this job.")
    return FileResponse(
        path=str(video_file),
        media_type="video/mp4",
        filename=f"{job_id}_annotated.mp4",
    )


@app.delete("/jobs/{job_id}/files", dependencies=[Depends(verify_api_key)])
def cleanup_job_files(job_id: str) -> Dict[str, Any]:
    with JOBS_LOCK:
        job = JOB_STORE.get(job_id)
        if not job:
            return {"cleaned": False, "reason": "Job not found"}
        if job["status"] in ("queued", "processing"):
            raise HTTPException(status_code=409, detail="Cannot clean up files while job is active.")
        job_dir = Path(job["job_dir"])
    if job_dir.exists() and job_dir.is_dir():
        shutil.rmtree(job_dir, ignore_errors=True)
    return {"cleaned": True, "job_id": job_id}
