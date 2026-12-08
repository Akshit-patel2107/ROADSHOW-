"""Configuration settings for the ROADSHADOW 2.0 Python CV Worker."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Dict, Tuple


BASE_DIR = Path(__file__).resolve().parent
os.environ.setdefault("YOLO_CONFIG_DIR", str(BASE_DIR / ".ultralytics"))


@dataclass(frozen=True)
class CvWorkerSettings:
    """Runtime settings loaded from environment variables with safe defaults."""

    host: str = os.getenv("CV_WORKER_HOST", "127.0.0.1")
    port: int = int(os.getenv("CV_WORKER_PORT", "8000"))
    api_key: str = os.getenv("CV_SERVICE_API_KEY", "").strip()
    model_path: str = os.getenv(
        "CV_MODEL_PATH",
        str(BASE_DIR / "yolov8n.pt") if (BASE_DIR / "yolov8n.pt").exists() else "yolov8n.pt",
    )
    tracker_config: str = os.getenv("CV_TRACKER_CONFIG", "bytetrack.yaml")
    default_conf_threshold: float = float(os.getenv("CV_CONF_THRESHOLD", "0.30"))
    default_iou_threshold: float = float(os.getenv("CV_IOU_THRESHOLD", "0.45"))
    default_min_track_length: int = int(os.getenv("CV_MIN_TRACK_LENGTH", "10"))
    default_sample_stride: int = int(os.getenv("CV_SAMPLE_STRIDE", "1"))
    default_max_width: int = int(os.getenv("CV_MAX_WIDTH", "1280"))
    default_batch_size: int = int(os.getenv("CV_BATCH_SIZE", "8"))
    allow_local_paths: bool = os.getenv("CV_ALLOW_LOCAL_PATHS", "true").strip().lower() in ("1", "true", "yes")
    max_gap_frames_for_kinematics: int = int(os.getenv("CV_MAX_GAP_FRAMES", "5"))
    jobs_dir: Path = Path(os.getenv("CV_JOBS_DIR", str(BASE_DIR / "jobs_data")))
    max_upload_bytes: int = int(os.getenv("CV_MAX_UPLOAD_MB", "512")) * 1024 * 1024
    # Conflict thresholds (image space & calibrated world space)
    proximity_px: float = float(os.getenv("CV_PROXIMITY_PX", "115.0"))
    proximity_m: float = float(os.getenv("CV_PROXIMITY_M", "4.5"))
    min_closing_speed_px_per_s: float = float(os.getenv("CV_MIN_CLOSING_SPEED_PX", "32.0"))
    min_closing_speed_m_per_s: float = float(os.getenv("CV_MIN_CLOSING_SPEED_M", "1.2"))
    max_ttc_s: float = float(os.getenv("CV_MAX_TTC_S", "5.0"))
    max_pet_s: float = float(os.getenv("CV_MAX_PET_S", "4.0"))
    encroachment_radius_px: float = float(os.getenv("CV_ENCROACHMENT_RADIUS_PX", "54.0"))
    encroachment_radius_m: float = float(os.getenv("CV_ENCROACHMENT_RADIUS_M", "2.2"))
    min_convergence_deg: float = float(os.getenv("CV_MIN_CONVERGENCE_DEG", "18.0"))


# COCO class ID -> ROADSHADOW DetectedObjectClass mapping
COCO_TO_ROADSHADOW: Dict[int, str] = {
    0: "person",
    1: "bicycle",
    2: "car",
    3: "motorcycle",
    5: "bus",
    7: "truck",
}

TARGET_COCO_CLASSES: Tuple[int, ...] = tuple(COCO_TO_ROADSHADOW.keys())

VULNERABLE_CLASSES = {"person", "bicycle", "motorcycle", "scooter"}
HEAVY_CLASSES = {"bus", "truck"}
MOTORIZED_CLASSES = {"car", "motorcycle", "scooter", "bus", "truck", "auto_rickshaw"}

settings = CvWorkerSettings()
settings.jobs_dir.mkdir(parents=True, exist_ok=True)
