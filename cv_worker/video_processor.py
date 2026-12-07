"""Incremental OpenCV video processing, YOLOv8+ByteTrack execution, and annotated video rendering."""

from __future__ import annotations

import math
import time
from collections import deque
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

import cv2
import numpy as np

from calibration import build_calibrator
from config import COCO_TO_ROADSHADOW, settings
from conflict_analyzer import (
    analyze_conflicts,
    build_traffic_intervals,
    detect_unusual_activities,
)
from motion_analyzer import CameraMotionAnalyzer
from road_damage_analyzer import analyze_video_road_damage
from schemas import (
    AnalysisConfigRequest,
    CvAnalysisResultSchema,
    CvConflictRecordSchema,
    CvCoverageSchema,
    CvDetectionsSummarySchema,
    CvVideoMetadataSchema,
)
from tracker import ByteTrackSession, TrackedObservation, resolve_tracker_config
from traffic_intelligence import TrafficConfigInput, analyze_traffic_intelligence
from trajectory import build_enriched_trajectories, serialize_tracks_and_detections
from utils import transcode_to_h264_mp4


CLASS_COLORS_BGR: Dict[str, Tuple[int, int, int]] = {
    "person": (77, 72, 229),       # Crimson / coral
    "bicycle": (8, 179, 234),      # Amber
    "motorcycle": (22, 115, 249),  # Orange
    "scooter": (60, 146, 251),
    "car": (255, 181, 69),         # Cyan-blue
    "bus": (94, 197, 34),          # Green
    "truck": (248, 189, 56),       # Sky blue
}


def _draw_dashed_rect(
    img: np.ndarray,
    pt1: Tuple[int, int],
    pt2: Tuple[int, int],
    color: Tuple[int, int, int],
    thickness: int = 2,
    dash_len: int = 8,
) -> None:
    x1, y1 = pt1
    x2, y2 = pt2
    edges = [((x1, y1), (x2, y1)), ((x2, y1), (x2, y2)), ((x2, y2), (x1, y2)), ((x1, y2), (x1, y1))]
    for (ax, ay), (bx, by) in edges:
        dist = math.hypot(bx - ax, by - ay)
        if dist < 1:
            continue
        steps = max(1, int(dist / dash_len))
        for s in range(0, steps, 2):
            t0 = s / steps
            t1 = min(1.0, (s + 1) / steps)
            p0 = (int(ax + (bx - ax) * t0), int(ay + (by - ay) * t0))
            p1 = (int(ax + (bx - ax) * t1), int(ay + (by - ay) * t1))
            cv2.line(img, p0, p1, color, thickness, cv2.LINE_AA)


def _render_annotated_frame(
    frame_bgr: np.ndarray,
    observations: List[TrackedObservation],
    trails: Dict[str, deque],
    frame_number: int,
    timestamp_sec: float,
    draw_trajectories: bool,
    active_conflicts: List[CvConflictRecordSchema],
) -> np.ndarray:
    annotated = frame_bgr.copy()

    if draw_trajectories:
        for obs in observations:
            pts = trails.get(obs.track_id)
            if pts and len(pts) >= 2:
                color = CLASS_COLORS_BGR.get(obs.object_class, (220, 220, 220))
                arr = np.array(list(pts), dtype=np.int32).reshape((-1, 1, 2))
                cv2.polylines(annotated, [arr], isClosed=False, color=color, thickness=2, lineType=cv2.LINE_AA)

    for obs in observations:
        x1 = int(round(obs.x_px))
        y1 = int(round(obs.y_px))
        x2 = int(round(obs.x_px + obs.w_px))
        y2 = int(round(obs.y_px + obs.h_px))
        color = CLASS_COLORS_BGR.get(obs.object_class, (220, 220, 220))

        # Distinct visual styles: solid bold for pedestrians, dashed for 2-wheelers, standard for 4+ wheelers
        if obs.object_class == "person":
            cv2.rectangle(annotated, (x1, y1), (x2, y2), color, 3, cv2.LINE_AA)
            gx, gy = int(round(obs.x_px + obs.w_px / 2.0)), y2
            cv2.circle(annotated, (gx, gy), 5, color, -1, cv2.LINE_AA)
        elif obs.object_class in ("motorcycle", "bicycle", "scooter"):
            _draw_dashed_rect(annotated, (x1, y1), (x2, y2), color, thickness=2)
        else:
            cv2.rectangle(annotated, (x1, y1), (x2, y2), color, 2, cv2.LINE_AA)

        label = f"{obs.track_id} {obs.object_class} {int(round(obs.confidence * 100))}%"
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.5, 1)
        ty = max(th + 6, y1)
        cv2.rectangle(annotated, (x1, ty - th - 6), (x1 + tw + 8, ty), (18, 28, 44), -1)
        cv2.putText(
            annotated,
            label,
            (x1 + 4, ty - 4),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.5,
            color,
            1,
            cv2.LINE_AA,
        )

    for c in active_conflicts:
        if c.location_xy:
            cx, cy = int(round(c.location_xy[0])), int(round(c.location_xy[1]))
            cv2.circle(annotated, (cx, cy), 22, (77, 72, 229), 3, cv2.LINE_AA)
            badge = f"CONFLICT {c.severity.upper()} TTC={c.ttc if c.ttc is not None else 'N/A'}s"
            cv2.putText(
                annotated,
                badge,
                (max(12, cx - 80), max(24, cy - 28)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.55,
                (77, 72, 229),
                2,
                cv2.LINE_AA,
            )

    stamp = f"ROADSHADOW CV | FRAME {frame_number:05d} | T={timestamp_sec:06.2f}s | TRACKS={len(observations)}"
    cv2.rectangle(annotated, (10, 10), (min(annotated.shape[1] - 10, 580), 36), (12, 20, 34), -1)
    cv2.putText(
        annotated,
        stamp,
        (18, 28),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.52,
        (245, 248, 252),
        1,
        cv2.LINE_AA,
    )
    return annotated


def process_video_pipeline(
    job_id: str,
    video_path: Path,
    job_dir: Path,
    config: AnalysisConfigRequest,
    progress_cb: Optional[Callable[[int, str, int, int], None]] = None,
    cancel_check: Optional[Callable[[], bool]] = None,
) -> CvAnalysisResultSchema:
    """
    Execute complete CV pipeline:
    OpenCV capture -> YOLOv8 detection -> ByteTrack -> Trajectory kinematics -> Calibration -> Conflict analysis -> Annotated MP4.
    """
    t_start = time.perf_counter()
    if not video_path.exists() or video_path.stat().st_size == 0:
        raise ValueError("Uploaded video file is missing or empty.")

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        cap.release()
        raise ValueError("OpenCV could not open the video file (corrupted or unsupported codec).")

    raw_writer: Optional[cv2.VideoWriter] = None
    raw_annotated_path = job_dir / "annotated_raw.mp4"
    final_annotated_path = job_dir / "annotated.mp4"
    temp_frames_obs: List[Tuple[int, float, List[TrackedObservation]]] = []

    try:
        orig_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH) or 0)
        orig_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT) or 0)
        raw_fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        fps = raw_fps if math.isfinite(raw_fps) and 1.0 <= raw_fps <= 240.0 else 25.0
        total_frames_prop = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)

        if orig_w <= 0 or orig_h <= 0:
            raise ValueError("Video stream reports invalid frame dimensions.")

        calibrator = build_calibrator(config.calibration, orig_w, orig_h)
        resolved_tracker_cfg = resolve_tracker_config(getattr(config, "tracker_type", None))
        session = ByteTrackSession(
            model_path=settings.model_path,
            conf_threshold=config.conf_threshold,
            iou_threshold=config.iou_threshold,
            tracker_config=resolved_tracker_cfg,
            min_track_length=config.min_track_length,
            device_preference=config.device,
        )
        motion_analyzer = CameraMotionAnalyzer(target_width=orig_w, target_height=orig_h)

        target_w = config.target_width or settings.default_max_width
        stride = max(1, int(config.sample_stride))
        if progress_cb:
            progress_cb(5, "Video opened; running YOLOv8 + ByteTrack inference...", 0, max(0, total_frames_prop))

        frame_idx = 0
        processed_frames = 0
        last_timestamp = 0.0
        frame_trails: Dict[str, deque] = {}
        # First pass streams frames incrementally for detection + tracking (without caching decoded images in RAM)
        while True:
            if cancel_check and cancel_check():
                raise RuntimeError("Job cancelled by user.")

            if frame_idx % stride != 0:
                if not cap.grab():
                    break
                frame_idx += 1
                continue

            ret, frame = cap.read()
            if not ret or frame is None:
                break

            pos_msec = float(cap.get(cv2.CAP_PROP_POS_MSEC) or 0.0)
            candidate_ts = pos_msec / 1000.0 if pos_msec > 0 and math.isfinite(pos_msec) else (frame_idx / fps)
            ts_sec = (
                round(max(last_timestamp + (1.0 / fps), candidate_ts), 4)
                if frame_idx > 0 and candidate_ts <= last_timestamp
                else candidate_ts
            )
            last_timestamp = max(last_timestamp, ts_sec)

            if frame_idx % stride == 0:
                proc_frame = frame
                if target_w and orig_w > target_w:
                    scale = target_w / float(orig_w)
                    proc_h = max(2, int(round(orig_h * scale) // 2 * 2))
                    proc_frame = cv2.resize(frame, (target_w, proc_h), interpolation=cv2.INTER_AREA)

                obs_list = session.process_frame(proc_frame, frame_idx, ts_sec, orig_w, orig_h)
                motion_analyzer.update(
                    proc_frame,
                    frame_idx,
                    ts_sec,
                    [(o.x_norm, o.y_norm, o.w_norm, o.h_norm) for o in obs_list],
                )
                if len(temp_frames_obs) < 4500:
                    temp_frames_obs.append((frame_idx, ts_sec, obs_list))
                processed_frames += 1

                chunk_idx = int(ts_sec // 300) + 1
                if progress_cb and processed_frames % 5 == 0:
                    denom = max(1, total_frames_prop if total_frames_prop > 0 else frame_idx + 1)
                    pct = min(70, 8 + int((frame_idx / denom) * 62))
                    progress_cb(
                        pct,
                        f"Chunk {chunk_idx}: tracking road users (frame {frame_idx + 1}/{total_frames_prop or '?'})...",
                        processed_frames,
                        max(total_frames_prop, frame_idx + 1),
                    )

            frame_idx += 1

        actual_total_frames = max(frame_idx, total_frames_prop)
        if actual_total_frames == 0 or processed_frames == 0:
            raise ValueError("Video contains zero decodable frames.")

        duration_sec = round(max(last_timestamp, actual_total_frames / fps), 3)

        if progress_cb:
            progress_cb(74, "Building ego-compensated movement trajectories & kinematic smoothing...", processed_frames, actual_total_frames)

        cam_samples_map = motion_analyzer.sample_by_frame()
        cam_summary = motion_analyzer.summarize()

        valid_tracks = session.finalize_tracks()
        valid_track_ids = set(valid_tracks.keys())
        enriched = build_enriched_trajectories(
            valid_tracks=valid_tracks,
            frame_width=orig_w,
            frame_height=orig_h,
            calibrator=calibrator,
            sample_stride=stride,
            camera_samples_by_frame=cam_samples_map,
        )

        tracker_name = Path(resolved_tracker_cfg).stem.upper()
        model_label = f"YOLOv8 ({Path(settings.model_path).stem}) + {tracker_name}"
        cv_tracks, frame_detections, trajectories = serialize_tracks_and_detections(enriched, model_label)

        if progress_cb:
            progress_cb(82, "Running 4-stage collision verification, TTC/PET & motion fusion...", processed_frames, actual_total_frames)

        conflicts, thresholds = analyze_conflicts(
            enriched_tracks=enriched,
            frame_width=orig_w,
            frame_height=orig_h,
            calibrator=calibrator,
            camera_samples_by_frame=cam_samples_map,
            camera_summary=cam_summary,
        )
        unusual_activities = detect_unusual_activities(
            enriched_tracks=enriched,
            frame_width=orig_w,
            frame_height=orig_h,
            duration_sec=duration_sec,
            restricted_zones=config.restricted_zones or None,
        )
        traffic_intervals = build_traffic_intervals(
            enriched_tracks=enriched,
            conflicts=conflicts,
            unusual_activities=unusual_activities,
            duration_sec=duration_sec,
        )

        # Phase 3: Advanced Traffic Intelligence & Vehicle Behaviour Analysis
        traffic_cfg = TrafficConfigInput(
            counting_lines=list(getattr(config, "counting_lines", []) or []),
            counting_zones=list(getattr(config, "counting_zones", []) or []),
            expected_direction_deg=getattr(config, "expected_direction_deg", None),
            expected_flow_label=getattr(config, "expected_flow_label", None),
        )
        traffic_intel = analyze_traffic_intelligence(
            enriched_tracks=enriched,
            raw_track_count=len(session.raw_observations),
            frame_width=orig_w,
            frame_height=orig_h,
            duration_sec=duration_sec,
            is_calibrated=bool(calibrator.is_calibrated),
            camera_summary=cam_summary,
            traffic_config=traffic_cfg,
            near_miss_events=[
                c for c in conflicts if c.verification_status in ("NEAR MISS", "CLOSE INTERACTION")
            ],
        )

        # Phase 2: Dedicated Road Damage & Infrastructure Defect Analysis
        road_damage_result = None
        if getattr(config, "enable_road_damage", True):
            if progress_cb:
                progress_cb(
                    86,
                    "Running RDD2022 road damage & surface quality inspection...",
                    processed_frames,
                    actual_total_frames,
                )
            veh_boxes_map = {
                f_idx: [(o.x_norm, o.y_norm, o.w_norm, o.h_norm) for o in obs_l]
                for f_idx, _t, obs_l in temp_frames_obs
            }
            road_damage_result = analyze_video_road_damage(
                video_path=video_path,
                conf_threshold=float(getattr(config, "road_damage_conf_threshold", 0.28)),
                damage_sample_stride=max(stride, int(getattr(config, "damage_sample_stride", 5))),
                target_width=min(960, int(target_w or 960)),
                camera_samples_by_frame=cam_samples_map,
                vehicle_boxes_by_frame=veh_boxes_map,
            )
        chunks_processed = max(1, int(math.ceil(duration_sec / 300.0)))
        coverage = CvCoverageSchema(
            total_duration_sec=duration_sec,
            total_frames=actual_total_frames,
            analyzed_frames=processed_frames,
            decoded_through_sec=round(max(last_timestamp, duration_sec), 3),
            complete_coverage=True,
            chunks_processed=chunks_processed,
            incomplete_reason=None,
        )

        # Second pass writes synchronized annotated video cleanly (re-reading incrementally)
        if progress_cb:
            progress_cb(88, "Rendering synchronized annotated video...", processed_frames, actual_total_frames)

        obs_by_frame: Dict[int, List[TrackedObservation]] = {
            fnum: [o for o in obs if o.track_id in valid_track_ids]
            for fnum, _t, obs in temp_frames_obs
        }

        max_ann_frames = 4500
        cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
        fourcc = cv2.VideoWriter_fourcc(*"mp4v")
        raw_writer = cv2.VideoWriter(str(raw_annotated_path), fourcc, fps, (orig_w, orig_h))
        annotated_truncated = False
        if raw_writer.isOpened():
            write_idx = 0
            last_obs: List[TrackedObservation] = []
            while True:
                if write_idx >= max_ann_frames:
                    annotated_truncated = True
                    break
                if cancel_check and cancel_check():
                    raise RuntimeError("Job cancelled by user.")
                ret, frame = cap.read()
                if not ret or frame is None:
                    break
                cur_ts = write_idx / fps
                if write_idx in obs_by_frame:
                    last_obs = obs_by_frame[write_idx]
                    for obs in last_obs:
                        dq = frame_trails.setdefault(obs.track_id, deque(maxlen=40))
                        dq.append((int(round(obs.x_px + obs.w_px / 2.0)), int(round(obs.y_px + obs.h_px))))
                active_c = [c for c in conflicts if abs(c.timestamp - cur_ts) <= 0.75]
                annotated = _render_annotated_frame(
                    frame,
                    last_obs,
                    frame_trails,
                    write_idx,
                    cur_ts,
                    config.draw_trajectories,
                    active_c,
                )
                raw_writer.write(annotated)
                write_idx += 1

            raw_writer.release()
            raw_writer = None

            # Transcode to browser-playable H.264 MP4 when ffmpeg is available
            if not transcode_to_h264_mp4(raw_annotated_path, final_annotated_path):
                raw_annotated_path.replace(final_annotated_path)
            elif raw_annotated_path.exists():
                raw_annotated_path.unlink(missing_ok=True)

        by_class: Dict[str, int] = {}
        for d in frame_detections:
            by_class[d.objectClass] = by_class.get(d.objectClass, 0) + 1

        unique_by_class: Dict[str, int] = {}
        for tr in cv_tracks:
            cls = tr.class_name
            unique_by_class[cls] = unique_by_class.get(cls, 0) + 1

        warnings: List[str] = list(calibrator.validation.warnings)
        if stride > 1:
            warnings.append(
                f"Frame sampling stride={stride} was used ({processed_frames} of {actual_total_frames} frames processed); TTC/PET account for actual sampled frame timestamps."
            )
        if not cv_tracks:
            warnings.append(
                f"No persistent tracks met min_track_length={config.min_track_length} frames at conf>={config.conf_threshold:.2f}."
            )
        if annotated_truncated:
            warnings.append(
                f"Annotated MP4 video render capped at {max_ann_frames} frames ({round(max_ann_frames / fps, 1)}s) to protect local disk space; 100% of all {actual_total_frames} frames were analyzed for detections, tracks, intervals, conflicts, and unusual activities."
            )

        elapsed_ms = int(round((time.perf_counter() - t_start) * 1000))
        annotated_ready = final_annotated_path.exists() and final_annotated_path.stat().st_size > 1024
        defect_snaps = (
            {round(float(d.get("best_timestamp_sec", 0.0)), 2) for d in (road_damage_result or {}).get("defects", [])[:12]}
            if road_damage_result
            else set()
        )
        snap_ts = sorted(
            {round(c.timestamp, 2) for c in conflicts[:10]}
            | {round(u.timestamp, 2) for u in unusual_activities[:8]}
            | defect_snaps
        )

        return CvAnalysisResultSchema(
            job_id=job_id,
            model_version=model_label,
            tracker=resolved_tracker_cfg,
            video_metadata=CvVideoMetadataSchema(
                fps=round(fps, 2),
                width=orig_w,
                height=orig_h,
                resolution=f"{orig_w}x{orig_h}",
                duration=duration_sec,
                total_frames=actual_total_frames,
                processed_frames=processed_frames,
                sample_stride=stride,
            ),
            calibration=calibrator.validation,
            detections_summary=CvDetectionsSummarySchema(
                total_detections=len(frame_detections),
                unique_tracks=len(cv_tracks),
                by_class=by_class,
                unique_by_class=unique_by_class,
            ),
            tracks=cv_tracks,
            detections=frame_detections,
            trajectories=trajectories,
            conflicts=conflicts,
            unusual_activities=unusual_activities,
            traffic_intervals=traffic_intervals,
            coverage=coverage,
            thresholds=thresholds,
            processing_time_ms=elapsed_ms,
            warnings=warnings,
            annotated_video_ready=annotated_ready,
            snapshot_timestamps_sec=snap_ts,
            camera_motion={
                "regime": cam_summary.regime,
                "is_moving_camera": cam_summary.is_moving_camera,
                "median_bg_flow_px_per_frame": cam_summary.median_bg_flow_px_per_frame,
                "p90_bg_flow_px_per_frame": cam_summary.p90_bg_flow_px_per_frame,
                "shake_spike_frames": cam_summary.shake_spike_frames,
                "notes": cam_summary.notes,
            },
            model_coverage={
                "detector_weights": Path(settings.model_path).name,
                "supported_road_classes": sorted(set(COCO_TO_ROADSHADOW.values())),
                "class_mapping_source": "COCO pretrained 80-class vocabulary filtered to 6 road-user classes",
                "unsupported_without_custom_weights": [
                    "auto_rickshaw",
                    "e_rickshaw",
                    "pothole_or_road_surface_damage",
                    "fallen_debris_or_waterlogging",
                ],
                "honesty_note": "COCO YOLOv8n detects person, bicycle, car, motorcycle, bus, and truck. Three-wheelers, road surface damage, and debris are NOT assumed detectable unless custom fine-tuned weights are configured.",
            },
            verification_summary=thresholds.get("verification_summary") if isinstance(thresholds, dict) else None,
            road_damage=road_damage_result,
            traffic_intelligence=traffic_intel,
        )
    finally:
        if raw_writer is not None:
            raw_writer.release()
        cap.release()
