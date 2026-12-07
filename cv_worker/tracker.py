"""ByteTrack multi-object tracking wrapper built on Ultralytics YOLOv8 + ByteTrack."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional

import numpy as np
import torch

from config import TARGET_COCO_CLASSES, settings
from detector import get_yolo_model, map_coco_class


@dataclass
class TrackedObservation:
    """Single tracked detection at one video frame."""

    frame_number: int
    timestamp_sec: float
    track_id: str
    object_class: str
    confidence: float
    # Normalized [0..1] bounding box top-left x, y, width, height
    x_norm: float
    y_norm: float
    w_norm: float
    h_norm: float
    # Pixel bounding box top-left x, y, width, height in original video coordinates
    x_px: float
    y_px: float
    w_px: float
    h_px: float


def resolve_tracker_config(tracker_type_or_cfg: Optional[str]) -> str:
    val = (tracker_type_or_cfg or settings.tracker_config).strip().lower()
    mapping = {
        "bytetrack": "bytetrack.yaml",
        "botsort": "botsort.yaml",
        "ocsort": "ocsort.yaml",
    }
    if val in mapping:
        return mapping[val]
    return tracker_type_or_cfg or settings.tracker_config


class ByteTrackSession:
    """
    Incremental frame-by-frame YOLOv8 + multi-object tracker (ByteTrack / BoT-SORT / OC-SORT).
    Maintains persistent IDs, class voting, and minimum track length pruning.
    """

    def __init__(
        self,
        model_path: Optional[str] = None,
        conf_threshold: float = settings.default_conf_threshold,
        iou_threshold: float = settings.default_iou_threshold,
        tracker_config: str = settings.tracker_config,
        min_track_length: int = settings.default_min_track_length,
        device_preference: str = "auto",
    ) -> None:
        self.model = get_yolo_model(model_path)
        self.conf_threshold = conf_threshold
        self.iou_threshold = iou_threshold
        self.tracker_config = resolve_tracker_config(tracker_config)
        self.min_track_length = max(2, int(min_track_length))
        if device_preference == "cuda" and torch.cuda.is_available():
            self.device = "0"
        elif device_preference == "cpu":
            self.device = "cpu"
        else:
            self.device = "0" if torch.cuda.is_available() else "cpu"
        self.raw_observations: Dict[int, List[TrackedObservation]] = {}
        self.class_votes: Dict[int, Dict[str, float]] = {}

    def process_frame(
        self,
        frame_bgr: np.ndarray,
        frame_number: int,
        timestamp_sec: float,
        orig_width: int,
        orig_height: int,
    ) -> List[TrackedObservation]:
        """Run YOLOv8 detection + ByteTrack on a single frame and return current observations."""
        results = self.model.track(
            source=frame_bgr,
            persist=True,
            tracker=self.tracker_config,
            conf=self.conf_threshold,
            iou=self.iou_threshold,
            classes=list(TARGET_COCO_CLASSES),
            device=self.device,
            verbose=False,
        )
        if not results:
            return []

        res = results[0]
        boxes = res.boxes
        if boxes is None or len(boxes) == 0:
            return []

        h_proc, w_proc = frame_bgr.shape[:2]
        scale_x = float(orig_width) / float(max(1, w_proc))
        scale_y = float(orig_height) / float(max(1, h_proc))

        xyxy = boxes.xyxy.cpu().numpy()
        confs = boxes.conf.cpu().numpy()
        clss = boxes.cls.cpu().numpy()
        ids = boxes.id.cpu().numpy() if boxes.id is not None else None

        if ids is None:
            return []

        frame_obs: List[TrackedObservation] = []
        seen_ids_in_frame = set()

        for idx in range(len(xyxy)):
            raw_id = int(ids[idx])
            if raw_id in seen_ids_in_frame:
                continue
            seen_ids_in_frame.add(raw_id)

            cls_label = map_coco_class(int(clss[idx]))
            if cls_label is None:
                continue

            conf = float(confs[idx])
            x1_p, y1_p, x2_p, y2_p = [float(v) for v in xyxy[idx]]
            x1 = max(0.0, min(float(orig_width), x1_p * scale_x))
            y1 = max(0.0, min(float(orig_height), y1_p * scale_y))
            x2 = max(x1, min(float(orig_width), x2_p * scale_x))
            y2 = max(y1, min(float(orig_height), y2_p * scale_y))

            w_px = x2 - x1
            h_px = y2 - y1
            if w_px < 2.0 or h_px < 2.0:
                continue

            # Vote for dominant object class per track ID weighted by confidence
            votes = self.class_votes.setdefault(raw_id, {})
            votes[cls_label] = votes.get(cls_label, 0.0) + conf

            track_code = f"TRK-{raw_id:04d}"
            obs = TrackedObservation(
                frame_number=int(frame_number),
                timestamp_sec=round(float(timestamp_sec), 4),
                track_id=track_code,
                object_class=cls_label,
                confidence=round(conf, 4),
                x_norm=round(x1 / max(1.0, float(orig_width)), 5),
                y_norm=round(y1 / max(1.0, float(orig_height)), 5),
                w_norm=round(w_px / max(1.0, float(orig_width)), 5),
                h_norm=round(h_px / max(1.0, float(orig_height)), 5),
                x_px=round(x1, 2),
                y_px=round(y1, 2),
                w_px=round(w_px, 2),
                h_px=round(h_px, 2),
            )
            self.raw_observations.setdefault(raw_id, []).append(obs)
            frame_obs.append(obs)

        return frame_obs

    def finalize_tracks(self) -> Dict[str, List[TrackedObservation]]:
        """
        Filter out noisy tracks shorter than min_track_length, unify object_class by confidence-weighted
        majority vote, and ensure strictly chronological non-duplicate frames per track.
        """
        valid_tracks: Dict[str, List[TrackedObservation]] = {}
        for raw_id, obs_list in self.raw_observations.items():
            # Deduplicate by frame_number
            by_frame: Dict[int, TrackedObservation] = {}
            for o in obs_list:
                prev = by_frame.get(o.frame_number)
                if prev is None or o.confidence > prev.confidence:
                    by_frame[o.frame_number] = o

            ordered = [by_frame[k] for k in sorted(by_frame.keys())]
            if len(ordered) < self.min_track_length:
                continue

            votes = self.class_votes.get(raw_id, {})
            dominant_class = (
                max(votes.items(), key=lambda kv: kv[1])[0]
                if votes
                else ordered[0].object_class
            )

            for o in ordered:
                o.object_class = dominant_class

            valid_tracks[ordered[0].track_id] = ordered

        return valid_tracks
