"""ByteTrack multi-object tracking wrapper built on Ultralytics YOLOv8 + ByteTrack."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Dict, List, Optional

import numpy as np
import torch
from ultralytics.trackers.track import TRACKER_MAP
from ultralytics.utils import IterableSimpleNamespace, YAML
from ultralytics.utils.checks import check_yaml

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
        frame_rate: float = 30.0,
    ) -> None:
        self.model = get_yolo_model(model_path)
        self.conf_threshold = conf_threshold
        self.iou_threshold = iou_threshold
        self.tracker_config = resolve_tracker_config(tracker_config)
        self.min_track_length = max(2, int(min_track_length))
        self.frame_rate = int(round(frame_rate)) if frame_rate and frame_rate >= 1 else 30

        mps_avail = hasattr(torch.backends, "mps") and torch.backends.mps.is_available()
        if device_preference == "cuda" and torch.cuda.is_available():
            self.device = "0"
        elif device_preference == "mps" and mps_avail:
            self.device = "mps"
        elif device_preference == "cpu":
            self.device = "cpu"
        elif torch.cuda.is_available():
            self.device = "0"
        elif mps_avail:
            self.device = "mps"
        else:
            self.device = "cpu"

        self.use_half = self.device == "0"
        self.raw_observations: Dict[int, List[TrackedObservation]] = {}
        self.class_votes: Dict[int, Dict[str, float]] = {}
        self._tracker: Optional[Any] = None
        self._use_batch_tracker = False
        self._init_batch_tracker()

    def _init_batch_tracker(self) -> None:
        try:
            yaml_path = check_yaml(self.tracker_config)
            cfg_dict = YAML.load(yaml_path)
            cfg = IterableSimpleNamespace(**cfg_dict)
            cfg.device = self.device
            tracker_type = str(getattr(cfg, "tracker_type", "")).lower()
            with_reid = bool(getattr(cfg, "with_reid", False))
            if tracker_type in TRACKER_MAP and not with_reid:
                self._tracker = TRACKER_MAP[tracker_type](args=cfg)
                self._use_batch_tracker = True
        except Exception:
            self._tracker = None
            self._use_batch_tracker = False

    def _record_tracks_for_frame(
        self,
        raw_rows: List[tuple[float, float, float, float, int, float, int]],
        frame_bgr: np.ndarray,
        frame_number: int,
        timestamp_sec: float,
        orig_width: int,
        orig_height: int,
    ) -> List[TrackedObservation]:
        h_proc, w_proc = frame_bgr.shape[:2]
        scale_x = float(orig_width) / float(max(1, w_proc))
        scale_y = float(orig_height) / float(max(1, h_proc))

        frame_obs: List[TrackedObservation] = []
        seen_ids_in_frame = set()

        for x1_p, y1_p, x2_p, y2_p, raw_id, conf, cls_id in raw_rows:
            if raw_id in seen_ids_in_frame:
                continue
            seen_ids_in_frame.add(raw_id)

            cls_label = map_coco_class(cls_id)
            if cls_label is None:
                continue

            x1 = max(0.0, min(float(orig_width), x1_p * scale_x))
            y1 = max(0.0, min(float(orig_height), y1_p * scale_y))
            x2 = max(x1, min(float(orig_width), x2_p * scale_x))
            y2 = max(y1, min(float(orig_height), y2_p * scale_y))

            w_px = x2 - x1
            h_px = y2 - y1
            if w_px < 2.0 or h_px < 2.0:
                continue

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

    def process_batch(
        self,
        frames_bgr: List[np.ndarray],
        frame_numbers: List[int],
        timestamps_sec: List[float],
        orig_width: int,
        orig_height: int,
    ) -> List[List[TrackedObservation]]:
        """Run batched YOLOv8 detection + stateful ByteTrack sequentially across frames."""
        if not frames_bgr:
            return []

        if not self._use_batch_tracker or self._tracker is None:
            out: List[List[TrackedObservation]] = []
            predict_kwargs: Dict[str, Any] = {
                "persist": True,
                "tracker": self.tracker_config,
                "conf": self.conf_threshold,
                "iou": self.iou_threshold,
                "classes": list(TARGET_COCO_CLASSES),
                "device": self.device,
                "verbose": False,
            }
            if self.use_half:
                predict_kwargs["half"] = True
            for fb, fnum, ts in zip(frames_bgr, frame_numbers, timestamps_sec):
                results = self.model.track(source=fb, **predict_kwargs)
                rows: List[tuple[float, float, float, float, int, float, int]] = []
                if results and results[0].boxes is not None and len(results[0].boxes) > 0:
                    boxes = results[0].boxes
                    if boxes.id is not None:
                        xyxy = boxes.xyxy.cpu().numpy()
                        confs = boxes.conf.cpu().numpy()
                        clss = boxes.cls.cpu().numpy()
                        ids = boxes.id.cpu().numpy()
                        for i in range(len(xyxy)):
                            rows.append((
                                float(xyxy[i][0]), float(xyxy[i][1]),
                                float(xyxy[i][2]), float(xyxy[i][3]),
                                int(ids[i]), float(confs[i]), int(clss[i]),
                            ))
                out.append(self._record_tracks_for_frame(rows, fb, fnum, ts, orig_width, orig_height))
            return out

        batch_kwargs: Dict[str, Any] = {
            "source": frames_bgr,
            "batch": len(frames_bgr),
            "conf": self.conf_threshold,
            "iou": self.iou_threshold,
            "classes": list(TARGET_COCO_CLASSES),
            "device": self.device,
            "verbose": False,
        }
        if self.use_half:
            batch_kwargs["half"] = True
        pred_results = self.model.predict(**batch_kwargs)

        out = []
        for res, fb, fnum, ts in zip(pred_results, frames_bgr, frame_numbers, timestamps_sec):
            boxes = res.boxes
            if boxes is None:
                continue
            det = boxes.cpu().numpy()
            tracks = self._tracker.update(det, fb)
            rows: List[tuple[float, float, float, float, int, float, int]] = []
            if tracks is not None and len(tracks) > 0:
                for t in tracks:
                    rows.append((
                        float(t[0]), float(t[1]), float(t[2]), float(t[3]),
                        int(t[4]), float(t[5]), int(t[6]),
                    ))
            out.append(self._record_tracks_for_frame(rows, fb, fnum, ts, orig_width, orig_height))
        return out

    def process_frame(
        self,
        frame_bgr: np.ndarray,
        frame_number: int,
        timestamp_sec: float,
        orig_width: int,
        orig_height: int,
    ) -> List[TrackedObservation]:
        """Run YOLOv8 detection + ByteTrack on a single frame and return current observations."""
        res = self.process_batch([frame_bgr], [frame_number], [timestamp_sec], orig_width, orig_height)
        return res[0] if res else []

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
