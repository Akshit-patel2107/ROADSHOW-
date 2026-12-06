"""YOLOv8 model loader and class-mapping helper."""

from __future__ import annotations

import threading
from typing import Optional

from ultralytics import YOLO

from config import COCO_TO_ROADSHADOW, TARGET_COCO_CLASSES, settings


_MODEL_LOCK = threading.Lock()
_CACHED_MODELS: dict[str, YOLO] = {}


def get_yolo_model(model_path: Optional[str] = None) -> YOLO:
    """Load and cache the Ultralytics YOLOv8 model thread-safely."""
    resolved = model_path or settings.model_path
    with _MODEL_LOCK:
        if resolved not in _CACHED_MODELS:
            _CACHED_MODELS[resolved] = YOLO(resolved)
        return _CACHED_MODELS[resolved]


def map_coco_class(class_id: int) -> Optional[str]:
    """Map COCO class index to ROADSHADOW road-user label."""
    return COCO_TO_ROADSHADOW.get(int(class_id))


__all__ = ["get_yolo_model", "map_coco_class", "TARGET_COCO_CLASSES"]
