"""Dedicated Road Damage & Infrastructure Defect Detection Pipeline for ROADSHOW (Phase 2).

Uses an independent road-damage detector (YOLOv8n trained on RDD2022) rather than the
COCO traffic object detector, combined with:
  - Per-frame image quality & visibility assessment (low light, blur, glare, shake, occlusion)
  - Road-region filtering excluding sky/horizon and moving vehicle bounding boxes
  - Camera-motion-compensated spatial/temporal duplicate defect association
  - Strict separation between detection confidence and qualitative visual severity
"""

from __future__ import annotations

import math
import threading
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple

import cv2
import numpy as np
import torch
from ultralytics import YOLO

import config  # noqa: E402,F401 - ensures YOLO_CONFIG_DIR is configured
from motion_analyzer import CameraMotionSample


BASE_DIR = Path(__file__).resolve().parent
DEFAULT_ROAD_DAMAGE_MODEL = BASE_DIR / "models" / "rdd2022_yolov8n.pt"

RDD2022_CATEGORY_CODES: Dict[str, str] = {
    "longitudinal_crack": "D00",
    "transverse_crack": "D10",
    "alligator_crack": "D20",
    "pothole": "D40",
}

RDD2022_DISPLAY_LABELS: Dict[str, str] = {
    "longitudinal_crack": "Longitudinal crack (D00)",
    "transverse_crack": "Transverse crack (D10)",
    "alligator_crack": "Alligator crack (D20)",
    "pothole": "Pothole (D40)",
}

UNSUPPORTED_DEFECT_CATEGORIES: List[str] = [
    "waterlogging",
    "road_debris",
    "broken_road_edges",
    "damaged_road_markings",
]

_DAMAGE_MODEL_LOCK = threading.Lock()
_CACHED_DAMAGE_MODELS: Dict[str, YOLO] = {}


def get_road_damage_model(model_path: Optional[str] = None) -> Tuple[Optional[YOLO], str]:
    """Load and cache the RDD2022 YOLOv8 model safely without falling back to vehicle COCO weights."""
    candidate = Path(model_path) if model_path else DEFAULT_ROAD_DAMAGE_MODEL
    if not candidate.exists():
        return None, str(candidate)
    resolved = str(candidate.resolve())
    with _DAMAGE_MODEL_LOCK:
        if resolved not in _CACHED_DAMAGE_MODELS:
            _CACHED_DAMAGE_MODELS[resolved] = YOLO(resolved)
        return _CACHED_DAMAGE_MODELS[resolved], resolved


@dataclass
class FrameQualityAssessment:
    frame_number: int
    timestamp_sec: float
    quality_status: str  # "suitable" | "degraded" | "insufficient"
    suitability_score: float
    brightness_mean: float
    blur_laplacian_var: float
    glare_fraction: float
    shadow_contrast_fraction: float
    vehicle_occlusion_fraction: float
    flags: List[str] = field(default_factory=list)


@dataclass
class DefectObservation:
    frame_number: int
    timestamp_sec: float
    category: str
    rdd_code: str
    confidence: float
    x_norm: float
    y_norm: float
    w_norm: float
    h_norm: float
    quality_status: str
    quality_flags: List[str] = field(default_factory=list)


@dataclass
class GroupedRoadDefect:
    defect_id: str
    category: str
    rdd_code: str
    display_label: str
    first_timestamp_sec: float
    last_timestamp_sec: float
    best_timestamp_sec: float
    best_frame_number: int
    observation_count: int
    peak_confidence: float
    mean_confidence: float
    x_norm: float
    y_norm: float
    w_norm: float
    h_norm: float
    area_ratio: float
    in_driving_path: bool
    severity: str  # "LOW" | "MODERATE" | "HIGH" | "CRITICAL" | "UNKNOWN"
    severity_reason: str
    verification_status: str  # "Candidate - Requires Inspection" | "Recurring Observation" | "Uncertain - Degraded Visibility"
    quality_flags: List[str] = field(default_factory=list)
    evidence_frame_numbers: List[int] = field(default_factory=list)
    requires_human_inspection: bool = True


def assess_frame_quality(
    frame_bgr: np.ndarray,
    frame_number: int,
    timestamp_sec: float,
    cam_sample: Optional[CameraMotionSample] = None,
    vehicle_boxes_norm: Optional[Sequence[Tuple[float, float, float, float]]] = None,
) -> FrameQualityAssessment:
    """Assess brightness, blur, glare, harsh shadows, camera shake, and vehicle road occlusion."""
    h, w = frame_bgr.shape[:2]
    gray = cv2.cvtColor(frame_bgr, cv2.COLOR_BGR2GRAY)
    # Inspect lower 70% where road pavement primarily resides
    road_roi = gray[int(0.30 * h) :, :] if h >= 20 else gray

    brightness = float(np.mean(road_roi))
    lap_var = float(cv2.Laplacian(road_roi, cv2.CV_64F).var())
    glare_frac = float(np.mean(road_roi >= 245))
    dark_frac = float(np.mean(road_roi <= 32))
    bright_frac = float(np.mean(road_roi >= 175))
    shadow_contrast = min(dark_frac, bright_frac) * 2.0

    # Estimate how much of the lower driving zone [y: 0.45..0.95] is occluded by dynamic vehicles
    occlusion_frac = 0.0
    if vehicle_boxes_norm:
        occ_area = 0.0
        for xn, yn, wn, hn in vehicle_boxes_norm:
            ix1 = max(0.05, xn)
            iy1 = max(0.45, yn)
            ix2 = min(0.95, xn + wn)
            iy2 = min(0.95, yn + hn)
            if ix2 > ix1 and iy2 > iy1:
                occ_area += (ix2 - ix1) * (iy2 - iy1)
        occlusion_frac = min(1.0, occ_area / (0.90 * 0.50))

    flags: List[str] = []
    penalty = 0.0

    if min(w, h) < 360:
        flags.append("low_resolution")
        penalty += 0.25
    if brightness < 48.0:
        flags.append("low_lighting")
        penalty += 0.42
    elif brightness > 225.0:
        flags.append("overexposed")
        penalty += 0.28
    if lap_var < 42.0:
        flags.append("motion_blur")
        penalty += 0.36
    if glare_frac > 0.14:
        flags.append("glare_or_wet_reflection")
        penalty += 0.24
    if shadow_contrast > 0.28:
        flags.append("harsh_shadows")
        penalty += 0.16
    if cam_sample is not None and cam_sample.flow_magnitude_px >= 6.5:
        flags.append("camera_shake")
        penalty += 0.22
    if occlusion_frac >= 0.55:
        flags.append("heavy_vehicle_occlusion")
        penalty += 0.28

    suitability = round(max(0.0, min(1.0, 1.0 - penalty)), 3)
    if suitability < 0.45 or ("low_lighting" in flags and "motion_blur" in flags):
        q_status = "insufficient"
    elif penalty > 0.18:
        q_status = "degraded"
    else:
        q_status = "suitable"

    return FrameQualityAssessment(
        frame_number=frame_number,
        timestamp_sec=round(timestamp_sec, 3),
        quality_status=q_status,
        suitability_score=suitability,
        brightness_mean=round(brightness, 1),
        blur_laplacian_var=round(lap_var, 1),
        glare_fraction=round(glare_frac, 3),
        shadow_contrast_fraction=round(shadow_contrast, 3),
        vehicle_occlusion_fraction=round(occlusion_frac, 3),
        flags=flags,
    )


def _norm_iou(b1: Tuple[float, float, float, float], b2: Tuple[float, float, float, float]) -> float:
    x1 = max(b1[0], b2[0])
    y1 = max(b1[1], b2[1])
    x2 = min(b1[0] + b1[2], b2[0] + b2[2])
    y2 = min(b1[1] + b1[3], b2[1] + b2[3])
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    if inter <= 0.0:
        return 0.0
    union = max(1e-7, b1[2] * b1[3] + b2[2] * b2[3] - inter)
    return inter / union


def _is_inside_vehicle_box(
    x: float,
    y: float,
    w: float,
    h: float,
    vehicle_boxes_norm: Optional[Sequence[Tuple[float, float, float, float]]],
) -> bool:
    if not vehicle_boxes_norm:
        return False
    cx = x + w * 0.5
    cy = y + h * 0.5
    for vx, vy, vw, vh in vehicle_boxes_norm:
        # Ignore vehicle roof/body except bottom-most shadow sliver; mainly prevents grill/windshield FPs
        if vx <= cx <= vx + vw and vy <= cy <= vy + vh * 0.92:
            return True
    return False


@dataclass
class _OpenDefectCluster:
    cluster_idx: int
    category: str
    rdd_code: str
    observations: List[DefectObservation] = field(default_factory=list)
    last_x: float = 0.0
    last_y: float = 0.0
    last_w: float = 0.0
    last_h: float = 0.0
    last_frame: int = 0
    last_ts: float = 0.0


class RoadDefectAssociator:
    """Associates repeated frame detections of the same stationary road defect without ByteTrack."""

    def __init__(self, frame_width: int, frame_height: int) -> None:
        self.frame_width = max(1, int(frame_width))
        self.frame_height = max(1, int(frame_height))
        self._clusters: List[_OpenDefectCluster] = []
        self._cum_cam_x_norm: float = 0.0
        self._cum_cam_y_norm: float = 0.0
        self._cluster_cum_pos: Dict[int, Tuple[float, float]] = {}

    def step_camera(self, cam_sample: Optional[CameraMotionSample]) -> None:
        if cam_sample is not None:
            self._cum_cam_x_norm += float(cam_sample.dx_px) / float(self.frame_width)
            self._cum_cam_y_norm += float(cam_sample.dy_px) / float(self.frame_height)

    def add_observation(self, obs: DefectObservation) -> None:
        cx = obs.x_norm + obs.w_norm * 0.5
        cy = obs.y_norm + obs.h_norm * 0.5

        best_cluster: Optional[_OpenDefectCluster] = None
        best_score = -1.0

        for cl in self._clusters:
            if cl.category != obs.category:
                continue
            dt = obs.timestamp_sec - cl.last_ts
            if dt < 0.0 or dt > 2.8:
                continue

            # Shift prior defect location by accumulated background optical flow since cluster's last seen step
            prev_cam_x, prev_cam_y = self._cluster_cum_pos.get(cl.cluster_idx, (0.0, 0.0))
            dx_cam = self._cum_cam_x_norm - prev_cam_x
            dy_cam = self._cum_cam_y_norm - prev_cam_y
            pred_x = cl.last_x + dx_cam
            pred_y = cl.last_y + dy_cam
            pred_cx = pred_x + cl.last_w * 0.5
            pred_cy = pred_y + cl.last_h * 0.5

            iou = _norm_iou((pred_x, pred_y, cl.last_w, cl.last_h), (obs.x_norm, obs.y_norm, obs.w_norm, obs.h_norm))
            dist = math.hypot(cx - pred_cx, cy - pred_cy)
            if iou >= 0.16 or dist <= max(0.085, 0.75 * max(cl.last_w, cl.last_h, obs.w_norm, obs.h_norm)):
                score = iou * 2.0 + max(0.0, 0.12 - dist)
                if score > best_score:
                    best_score = score
                    best_cluster = cl

        if best_cluster is None:
            c_idx = len(self._clusters) + 1
            best_cluster = _OpenDefectCluster(
                cluster_idx=c_idx,
                category=obs.category,
                rdd_code=obs.rdd_code,
            )
            self._clusters.append(best_cluster)

        best_cluster.observations.append(obs)
        best_cluster.last_x = obs.x_norm
        best_cluster.last_y = obs.y_norm
        best_cluster.last_w = obs.w_norm
        best_cluster.last_h = obs.h_norm
        best_cluster.last_frame = obs.frame_number
        best_cluster.last_ts = obs.timestamp_sec
        self._cluster_cum_pos[best_cluster.cluster_idx] = (self._cum_cam_x_norm, self._cum_cam_y_norm)

    def finalize(self, is_single_image: bool = False) -> List[GroupedRoadDefect]:
        grouped: List[GroupedRoadDefect] = []
        for cl in self._clusters:
            obs_list = cl.observations
            if not obs_list:
                continue
            # Filter noisy 1-frame low-confidence glitches in video mode
            best_obs = max(obs_list, key=lambda o: o.confidence)
            if (not is_single_image) and len(obs_list) == 1 and best_obs.confidence < 0.48:
                continue

            peak_conf = round(max(o.confidence for o in obs_list), 3)
            mean_conf = round(sum(o.confidence for o in obs_list) / len(obs_list), 3)
            area_ratio = round(best_obs.w_norm * best_obs.h_norm, 5)
            cx = best_obs.x_norm + best_obs.w_norm * 0.5
            cy = best_obs.y_norm + best_obs.h_norm * 0.5
            in_driving_path = (0.18 <= cx <= 0.82) and (cy >= 0.42)

            all_q_flags = sorted({f for o in obs_list for f in o.quality_flags})
            has_severe_degrade = any(o.quality_status == "insufficient" for o in obs_list) or (
                "motion_blur" in all_q_flags and "low_lighting" in all_q_flags
            )

            severity, sev_reason = _estimate_defect_severity(
                category=cl.category,
                area_ratio=area_ratio,
                in_driving_path=in_driving_path,
                observation_count=len(obs_list),
                has_severe_degrade=has_severe_degrade,
            )

            if has_severe_degrade:
                ver_status = "Uncertain - Degraded Visibility"
            elif len(obs_list) >= 2:
                ver_status = "Recurring Observation - Requires Inspection"
            else:
                ver_status = "Candidate - Requires Inspection"

            grouped.append(
                GroupedRoadDefect(
                    defect_id=f"DEF-{cl.cluster_idx:04d}",
                    category=cl.category,
                    rdd_code=cl.rdd_code,
                    display_label=RDD2022_DISPLAY_LABELS.get(cl.category, cl.category),
                    first_timestamp_sec=round(obs_list[0].timestamp_sec, 3),
                    last_timestamp_sec=round(obs_list[-1].timestamp_sec, 3),
                    best_timestamp_sec=round(best_obs.timestamp_sec, 3),
                    best_frame_number=best_obs.frame_number,
                    observation_count=len(obs_list),
                    peak_confidence=peak_conf,
                    mean_confidence=mean_conf,
                    x_norm=round(best_obs.x_norm, 4),
                    y_norm=round(best_obs.y_norm, 4),
                    w_norm=round(best_obs.w_norm, 4),
                    h_norm=round(best_obs.h_norm, 4),
                    area_ratio=area_ratio,
                    in_driving_path=in_driving_path,
                    severity=severity,
                    severity_reason=sev_reason,
                    verification_status=ver_status,
                    quality_flags=all_q_flags,
                    evidence_frame_numbers=sorted({o.frame_number for o in obs_list})[:5],
                    requires_human_inspection=True,
                )
            )
        return grouped


def _estimate_defect_severity(
    category: str,
    area_ratio: float,
    in_driving_path: bool,
    observation_count: int,
    has_severe_degrade: bool,
) -> Tuple[str, str]:
    """Qualitative visual severity strictly separate from detector probability confidence."""
    if has_severe_degrade or area_ratio < 0.0005:
        return (
            "UNKNOWN",
            "Image quality degradation or minimal pixel footprint prevents reliable structural severity estimation; physical depth/mm is not measured from monocular video.",
        )

    # Structural weight by defect type + visible frame footprint + lane-path exposure
    points = 0
    if category == "pothole":
        points += 3
    elif category == "alligator_crack":
        points += 3
    elif category == "transverse_crack":
        points += 2
    else:
        points += 1

    if area_ratio >= 0.045:
        points += 3
    elif area_ratio >= 0.015:
        points += 2
    elif area_ratio >= 0.004:
        points += 1

    if in_driving_path:
        points += 1
    if observation_count >= 3:
        points += 1

    if points >= 7:
        sev = "CRITICAL"
    elif points >= 5:
        sev = "HIGH"
    elif points >= 3:
        sev = "MODERATE"
    else:
        sev = "LOW"

    reason = (
        f"Qualitative {sev} visual severity from {category} footprint ({area_ratio * 100:.2f}% of frame), "
        f"{'inside' if in_driving_path else 'outside'} central wheel path, across {observation_count} observation(s). "
        "Note: monocular bbox extent only — true pothole depth requires calibrated depth/field inspection."
    )
    return sev, reason


def analyze_image_road_damage(
    image_bgr: np.ndarray,
    conf_threshold: float = 0.25,
    model_path: Optional[str] = None,
) -> Dict[str, Any]:
    """Run Phase 2 road damage detection on a single BGR image (for evaluation & inspection)."""
    model, resolved_path = get_road_damage_model(model_path)
    if model is None:
        return {
            "status": "unavailable",
            "reason": f"Road damage model weights not found at {resolved_path}",
            "defects": [],
            "quality": None,
        }

    h, w = image_bgr.shape[:2]
    qual = assess_frame_quality(image_bgr, frame_number=0, timestamp_sec=0.0)
    results = model.predict(source=image_bgr, conf=conf_threshold, verbose=False)
    associator = RoadDefectAssociator(w, h)
    raw_boxes: List[Dict[str, Any]] = []

    if results:
        boxes = results[0].boxes
        if boxes is not None and len(boxes) > 0:
            xyxy = boxes.xyxy.cpu().numpy()
            confs = boxes.conf.cpu().numpy()
            clss = boxes.cls.cpu().numpy()
            names = model.names
            for i in range(len(xyxy)):
                cls_id = int(clss[i])
                cls_name = str(names.get(cls_id, "")).strip().lower()
                if cls_name not in RDD2022_CATEGORY_CODES:
                    continue
                x1, y1, x2, y2 = [float(v) for v in xyxy[i]]
                xn = max(0.0, min(1.0, x1 / max(1, w)))
                yn = max(0.0, min(1.0, y1 / max(1, h)))
                wn = max(0.0, min(1.0 - xn, (x2 - x1) / max(1, w)))
                hn = max(0.0, min(1.0 - yn, (y2 - y1) / max(1, h)))
                conf = float(confs[i])
                associator.add_observation(
                    DefectObservation(
                        frame_number=0,
                        timestamp_sec=0.0,
                        category=cls_name,
                        rdd_code=RDD2022_CATEGORY_CODES[cls_name],
                        confidence=round(conf, 4),
                        x_norm=xn,
                        y_norm=yn,
                        w_norm=wn,
                        h_norm=hn,
                        quality_status=qual.quality_status,
                        quality_flags=qual.flags,
                    )
                )
                raw_boxes.append(
                    {
                        "category": cls_name,
                        "rdd_code": RDD2022_CATEGORY_CODES[cls_name],
                        "confidence": round(conf, 4),
                        "bbox_xyxy": [round(x1, 1), round(y1, 1), round(x2, 1), round(y2, 1)],
                    }
                )

    defects = associator.finalize(is_single_image=True)
    return {
        "status": "ok",
        "model_path": Path(resolved_path).name,
        "supported_categories": list(RDD2022_CATEGORY_CODES.keys()),
        "unsupported_categories": UNSUPPORTED_DEFECT_CATEGORIES,
        "quality": qual.__dict__,
        "raw_boxes": raw_boxes,
        "defects": [d.__dict__ for d in defects],
    }


class RoadDamageSession:
    """Reusable batched RDD2022 road-damage analyzer so video passes can share decoded frames."""

    def __init__(
        self,
        orig_w: int,
        orig_h: int,
        conf_threshold: float = 0.28,
        target_width: int = 960,
        device: str = "auto",
        model_path: Optional[str] = None,
    ) -> None:
        self.model, self.resolved_path = get_road_damage_model(model_path)
        self.orig_w = int(orig_w)
        self.orig_h = int(orig_h)
        self.conf_threshold = float(conf_threshold)
        self.target_width = int(target_width)
        mps_avail = hasattr(torch.backends, "mps") and torch.backends.mps.is_available()
        if device == "cuda" and torch.cuda.is_available():
            self.device = "0"
        elif device == "mps" and mps_avail:
            self.device = "mps"
        elif device == "cpu":
            self.device = "cpu"
        elif torch.cuda.is_available():
            self.device = "0"
        elif mps_avail:
            self.device = "mps"
        else:
            self.device = "cpu"
        self.use_half = self.device == "0"
        self.associator = RoadDefectAssociator(self.orig_w, self.orig_h)
        self.quality_records: List[FrameQualityAssessment] = []
        self.raw_observations_count = 0
        self.sampled_frames = 0
        self.errored_frames = 0

    @property
    def available(self) -> bool:
        return self.model is not None

    def unavailable_result(self) -> Dict[str, Any]:
        return {
            "status": "unavailable",
            "model_name": "rdd2022_yolov8n (not installed)",
            "supported_categories": list(RDD2022_CATEGORY_CODES.keys()),
            "unsupported_categories": UNSUPPORTED_DEFECT_CATEGORIES,
            "inspection_status": "UNAVAILABLE",
            "reason": f"Road damage weights missing at {self.resolved_path}",
            "sampled_frames": 0,
            "suitable_frames": 0,
            "degraded_frames": 0,
            "insufficient_frames": 0,
            "quality_flags": [],
            "defects": [],
            "counts_by_category": {},
            "counts_by_severity": {},
        }

    def process_batch(
        self,
        samples: Sequence[
            Tuple[
                int,
                float,
                np.ndarray,
                Optional[CameraMotionSample],
                Optional[List[Tuple[float, float, float, float]]],
            ]
        ],
    ) -> None:
        if self.model is None or not samples:
            return

        predict_frames: List[np.ndarray] = []
        predict_meta: List[Tuple[int, float, FrameQualityAssessment, Optional[List[Tuple[float, float, float, float]]]]] = []

        for frame_idx, ts_sec, frame, cam_samp, veh_boxes in samples:
            if self.sampled_frames >= 1200:
                break
            try:
                fh, fw = frame.shape[:2]
                if self.target_width and fw > self.target_width:
                    scale = self.target_width / float(fw)
                    proc_h = max(2, int(round(fh * scale) // 2 * 2))
                    proc_frame = cv2.resize(frame, (self.target_width, proc_h), interpolation=cv2.INTER_AREA)
                else:
                    proc_frame = frame

                self.associator.step_camera(cam_samp)
                qual = assess_frame_quality(
                    proc_frame,
                    frame_number=frame_idx,
                    timestamp_sec=ts_sec,
                    cam_sample=cam_samp,
                    vehicle_boxes_norm=veh_boxes,
                )
                self.quality_records.append(qual)
                self.sampled_frames += 1

                if qual.brightness_mean >= 18.0:
                    predict_frames.append(proc_frame)
                    predict_meta.append((frame_idx, ts_sec, qual, veh_boxes))
            except Exception:
                self.errored_frames += 1

        if not predict_frames:
            return

        try:
            rd_kwargs: Dict[str, Any] = {
                "source": predict_frames,
                "batch": len(predict_frames),
                "conf": self.conf_threshold,
                "imgsz": 640,
                "device": self.device,
                "verbose": False,
            }
            if self.use_half:
                rd_kwargs["half"] = True
            res_list = self.model.predict(**rd_kwargs)
            names = self.model.names
            for res, proc_frame, (frame_idx, ts_sec, qual, veh_boxes) in zip(res_list, predict_frames, predict_meta):
                if res.boxes is None or len(res.boxes) == 0:
                    continue
                ph, pw = proc_frame.shape[:2]
                boxes = res.boxes
                xyxy = boxes.xyxy.cpu().numpy()
                confs = boxes.conf.cpu().numpy()
                clss = boxes.cls.cpu().numpy()
                for b_i in range(len(xyxy)):
                    cls_name = str(names.get(int(clss[b_i]), "")).strip().lower()
                    if cls_name not in RDD2022_CATEGORY_CODES:
                        continue
                    x1, y1, x2, y2 = [float(v) for v in xyxy[b_i]]
                    xn = max(0.0, min(1.0, x1 / max(1, pw)))
                    yn = max(0.0, min(1.0, y1 / max(1, ph)))
                    wn = max(0.0, min(1.0 - xn, (x2 - x1) / max(1, pw)))
                    hn = max(0.0, min(1.0 - yn, (y2 - y1) / max(1, ph)))
                    cy_n = yn + hn * 0.5
                    if cy_n < 0.28:
                        continue
                    if _is_inside_vehicle_box(xn, yn, wn, hn, veh_boxes):
                        continue
                    conf = float(confs[b_i])
                    self.raw_observations_count += 1
                    self.associator.add_observation(
                        DefectObservation(
                            frame_number=frame_idx,
                            timestamp_sec=ts_sec,
                            category=cls_name,
                            rdd_code=RDD2022_CATEGORY_CODES[cls_name],
                            confidence=round(conf, 4),
                            x_norm=xn,
                            y_norm=yn,
                            w_norm=wn,
                            h_norm=hn,
                            quality_status=qual.quality_status,
                            quality_flags=qual.flags,
                        )
                    )
        except Exception:
            self.errored_frames += len(predict_frames)

    def finalize(self) -> Dict[str, Any]:
        if self.model is None:
            return self.unavailable_result()

        grouped_defects = self.associator.finalize(is_single_image=False)
        suitable_cnt = sum(1 for q in self.quality_records if q.quality_status == "suitable")
        degraded_cnt = sum(1 for q in self.quality_records if q.quality_status == "degraded")
        insuff_cnt = sum(1 for q in self.quality_records if q.quality_status == "insufficient")
        all_flags = sorted({f for q in self.quality_records for f in q.flags})

        suitable_frac = suitable_cnt / max(1, len(self.quality_records))
        if len(self.quality_records) == 0:
            inspection_status = "INSUFFICIENT_EVIDENCE"
        elif suitable_frac < 0.25 and insuff_cnt >= max(1, int(0.45 * len(self.quality_records))):
            inspection_status = "LOW_VISIBILITY_INSUFFICIENT_EVIDENCE"
        elif degraded_cnt + insuff_cnt > int(0.5 * len(self.quality_records)):
            inspection_status = "PARTIAL_QUALITY_DEGRADED"
        else:
            inspection_status = "COMPLETED"

        by_cat: Dict[str, int] = {}
        by_sev: Dict[str, int] = {}
        for d in grouped_defects:
            by_cat[d.category] = by_cat.get(d.category, 0) + 1
            by_sev[d.severity] = by_sev.get(d.severity, 0) + 1

        dup_suppressed = max(0, self.raw_observations_count - len(grouped_defects))
        return {
            "status": "ok",
            "model_name": Path(self.resolved_path).name,
            "model_benchmark": "RDD2022 YOLOv8n (D00, D10, D20, D40; AGPL-3.0)",
            "supported_categories": list(RDD2022_CATEGORY_CODES.keys()),
            "unsupported_categories": UNSUPPORTED_DEFECT_CATEGORIES,
            "inspection_status": inspection_status,
            "sampled_frames": self.sampled_frames,
            "suitable_frames": suitable_cnt,
            "degraded_frames": degraded_cnt,
            "insufficient_frames": insuff_cnt,
            "skipped_corrupt_frames": self.errored_frames,
            "raw_defect_observations": self.raw_observations_count,
            "unique_defects": len(grouped_defects),
            "duplicates_grouped": dup_suppressed,
            "quality_flags": all_flags,
            "counts_by_category": by_cat,
            "counts_by_severity": by_sev,
            "defects": [d.__dict__ for d in grouped_defects],
            "limitations_note": (
                "Supports RDD2022 D00/D10/D20/D40 (longitudinal, transverse, alligator cracks, potholes). "
                "Waterlogging, loose debris, broken edges, and faded markings are not covered without dedicated weights. "
                "Monocular bounding boxes cannot measure exact physical depth in centimeters."
            ),
        }


def analyze_video_road_damage(
    video_path: Path,
    conf_threshold: float = 0.28,
    damage_sample_stride: int = 5,
    target_width: int = 960,
    camera_samples_by_frame: Optional[Dict[int, CameraMotionSample]] = None,
    vehicle_boxes_by_frame: Optional[Dict[int, List[Tuple[float, float, float, float]]]] = None,
    model_path: Optional[str] = None,
) -> Dict[str, Any]:
    """Dedicated Phase 2 road-damage pipeline streaming over video frames in batches."""
    model, resolved_path = get_road_damage_model(model_path)
    if model is None:
        return RoadDamageSession(1, 1, conf_threshold=conf_threshold, model_path=model_path).unavailable_result()

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        return {
            "status": "error",
            "model_name": Path(resolved_path).name,
            "supported_categories": list(RDD2022_CATEGORY_CODES.keys()),
            "unsupported_categories": UNSUPPORTED_DEFECT_CATEGORIES,
            "inspection_status": "FAILED",
            "reason": f"Could not open video for road damage pass: {video_path}",
            "sampled_frames": 0,
            "suitable_frames": 0,
            "degraded_frames": 0,
            "insufficient_frames": 0,
            "quality_flags": [],
            "defects": [],
            "counts_by_category": {},
            "counts_by_severity": {},
        }

    try:
        orig_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        orig_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        raw_fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        fps = raw_fps if math.isfinite(raw_fps) and 1.0 <= raw_fps <= 240.0 else 25.0
        if orig_w <= 0 or orig_h <= 0:
            raise ValueError("Invalid video frame geometry.")

        session = RoadDamageSession(
            orig_w=orig_w,
            orig_h=orig_h,
            conf_threshold=conf_threshold,
            target_width=target_width,
            model_path=model_path,
        )
        stride = max(1, int(damage_sample_stride))
        frame_idx = 0
        last_ts = 0.0
        batch: List[Tuple[int, float, np.ndarray, Optional[CameraMotionSample], Optional[List[Tuple[float, float, float, float]]]]] = []

        while session.sampled_frames + len(batch) < 1200:
            if frame_idx % stride != 0:
                if not cap.grab():
                    break
                frame_idx += 1
                continue

            ret, frame = cap.read()
            if not ret or frame is None:
                break

            pos_msec = float(cap.get(cv2.CAP_PROP_POS_MSEC) or 0.0)
            cand_ts = pos_msec / 1000.0 if pos_msec > 0 and math.isfinite(pos_msec) else (frame_idx / fps)
            ts_sec = (
                round(max(last_ts + (1.0 / fps), cand_ts), 4)
                if frame_idx > 0 and cand_ts <= last_ts
                else round(cand_ts, 4)
            )
            last_ts = max(last_ts, ts_sec)

            cam_samp = camera_samples_by_frame.get(frame_idx) if camera_samples_by_frame else None
            veh_boxes = vehicle_boxes_by_frame.get(frame_idx) if vehicle_boxes_by_frame else None
            batch.append((frame_idx, ts_sec, frame, cam_samp, veh_boxes))
            if len(batch) >= 8:
                session.process_batch(batch)
                batch.clear()

            frame_idx += 1

        if batch:
            session.process_batch(batch)
        return session.finalize()
    finally:
        cap.release()
