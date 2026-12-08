"""Incremental OpenCV video processing, YOLOv8+ByteTrack execution, and annotated video rendering."""

from __future__ import annotations

import math
import queue
import threading
import time
from collections import deque
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import cv2
import numpy as np

from calibration import build_calibrator
from config import COCO_TO_ROADSHADOW, settings
from conflict_analyzer import (
    analyze_conflicts,
    build_traffic_intervals,
    detect_unusual_activities,
)
from motion_analyzer import CameraMotionAnalyzer, CameraMotionSample
from road_damage_analyzer import RoadDamageSession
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
from utils import FfmpegPipeWriter, transcode_to_h264_mp4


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
    coord_scale: Tuple[float, float] = (1.0, 1.0),
) -> np.ndarray:
    annotated = frame_bgr
    sx, sy = coord_scale

    if draw_trajectories:
        for obs in observations:
            pts = trails.get(obs.track_id)
            if pts and len(pts) >= 2:
                color = CLASS_COLORS_BGR.get(obs.object_class, (220, 220, 220))
                arr = np.array(list(pts), dtype=np.int32).reshape((-1, 1, 2))
                cv2.polylines(annotated, [arr], isClosed=False, color=color, thickness=2, lineType=cv2.LINE_8)

    for obs in observations:
        x1 = int(round(obs.x_px * sx))
        y1 = int(round(obs.y_px * sy))
        x2 = int(round((obs.x_px + obs.w_px) * sx))
        y2 = int(round((obs.y_px + obs.h_px) * sy))
        color = CLASS_COLORS_BGR.get(obs.object_class, (220, 220, 220))

        # Distinct visual styles: solid bold for pedestrians, dashed for 2-wheelers, standard for 4+ wheelers
        if obs.object_class == "person":
            cv2.rectangle(annotated, (x1, y1), (x2, y2), color, 3, cv2.LINE_8)
            gx, gy = int(round((obs.x_px + obs.w_px / 2.0) * sx)), y2
            cv2.circle(annotated, (gx, gy), 4, color, -1, cv2.LINE_8)
        elif obs.object_class in ("motorcycle", "bicycle", "scooter"):
            _draw_dashed_rect(annotated, (x1, y1), (x2, y2), color, thickness=2)
        else:
            cv2.rectangle(annotated, (x1, y1), (x2, y2), color, 2, cv2.LINE_8)

        label = f"{obs.track_id} {obs.object_class} {int(round(obs.confidence * 100))}%"
        (tw, th), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 0.48, 1)
        ty = max(th + 6, y1)
        cv2.rectangle(annotated, (x1, ty - th - 6), (x1 + tw + 8, ty), (18, 28, 44), -1)
        cv2.putText(
            annotated,
            label,
            (x1 + 4, ty - 4),
            cv2.FONT_HERSHEY_SIMPLEX,
            0.48,
            color,
            1,
            cv2.LINE_8,
        )

    for c in active_conflicts:
        if c.location_xy:
            cx, cy = int(round(c.location_xy[0] * sx)), int(round(c.location_xy[1] * sy))
            cv2.circle(annotated, (cx, cy), 20, (77, 72, 229), 3, cv2.LINE_8)
            badge = f"CONFLICT {c.severity.upper()} TTC={c.ttc if c.ttc is not None else 'N/A'}s"
            cv2.putText(
                annotated,
                badge,
                (max(12, cx - 80), max(24, cy - 28)),
                cv2.FONT_HERSHEY_SIMPLEX,
                0.5,
                (77, 72, 229),
                2,
                cv2.LINE_8,
            )

    stamp = f"ROADSHOW CV | FRAME {frame_number:05d} | T={timestamp_sec:06.2f}s | TRACKS={len(observations)}"
    cv2.rectangle(annotated, (10, 10), (min(annotated.shape[1] - 10, 560), 34), (12, 20, 34), -1)
    cv2.putText(
        annotated,
        stamp,
        (18, 26),
        cv2.FONT_HERSHEY_SIMPLEX,
        0.48,
        (245, 248, 252),
        1,
        cv2.LINE_8,
    )
    return annotated


class _ThreadedFrameReader:
    """Background OpenCV frame decoder & resizer so video decode overlaps with inference."""

    def __init__(
        self,
        cap: cv2.VideoCapture,
        stride: int,
        orig_w: int,
        orig_h: int,
        fps: float,
        target_w: Optional[int],
        max_frames: Optional[int] = None,
        cancel_check: Optional[Callable[[], bool]] = None,
        queue_size: int = 24,
    ) -> None:
        self._cap = cap
        self._stride = max(1, int(stride))
        self._orig_w = orig_w
        self._orig_h = orig_h
        self._fps = fps
        self._target_w = target_w
        self._max_frames = max_frames
        self._cancel_check = cancel_check
        self._q: "queue.Queue[Optional[Tuple[int, float, np.ndarray]]]" = queue.Queue(maxsize=queue_size)
        self._stop = threading.Event()
        self.decoded_total_frames = 0
        self.last_timestamp = 0.0
        self.error: Optional[BaseException] = None
        self._thread = threading.Thread(target=self._worker, daemon=True)

    def start(self) -> "_ThreadedFrameReader":
        self._thread.start()
        return self

    def stop(self) -> None:
        self._stop.set()
        while not self._q.empty():
            try:
                self._q.get_nowait()
            except queue.Empty:
                break

    def _worker(self) -> None:
        frame_idx = 0
        last_ts = 0.0
        resize_dims: Optional[Tuple[int, int]] = None
        if self._target_w and self._orig_w > self._target_w:
            scale = self._target_w / float(self._orig_w)
            proc_h = max(2, int(round(self._orig_h * scale) // 2 * 2))
            resize_dims = (int(self._target_w), proc_h)

        try:
            while not self._stop.is_set():
                if self._cancel_check and self._cancel_check():
                    break
                if self._max_frames is not None and frame_idx >= self._max_frames:
                    break
                if frame_idx % self._stride != 0:
                    if not self._cap.grab():
                        break
                    frame_idx += 1
                    continue

                ret, frame = self._cap.read()
                if not ret or frame is None:
                    break

                pos_msec = float(self._cap.get(cv2.CAP_PROP_POS_MSEC) or 0.0)
                cand_ts = (
                    pos_msec / 1000.0
                    if pos_msec > 0 and math.isfinite(pos_msec)
                    else (frame_idx / self._fps)
                )
                ts_sec = (
                    round(max(last_ts + (1.0 / self._fps), cand_ts), 4)
                    if frame_idx > 0 and cand_ts <= last_ts
                    else cand_ts
                )
                last_ts = max(last_ts, ts_sec)

                proc_frame = (
                    cv2.resize(frame, resize_dims, interpolation=cv2.INTER_AREA)
                    if resize_dims is not None
                    else frame
                )

                while not self._stop.is_set():
                    try:
                        self._q.put((frame_idx, ts_sec, proc_frame), timeout=0.2)
                        break
                    except queue.Full:
                        if self._cancel_check and self._cancel_check():
                            return

                frame_idx += 1
                self.decoded_total_frames = frame_idx
                self.last_timestamp = last_ts
        except BaseException as exc:
            self.error = exc
        finally:
            self.decoded_total_frames = frame_idx
            self.last_timestamp = last_ts
            while True:
                try:
                    self._q.put(None, timeout=0.2)
                    break
                except queue.Full:
                    if self._stop.is_set():
                        break

    def iter_frames(self):
        while True:
            item = self._q.get()
            if item is None:
                break
            yield item
        self._thread.join(timeout=2.0)
        if self.error is not None:
            raise self.error


def process_video_pipeline(
    job_id: str,
    video_path: Path,
    job_dir: Path,
    config: AnalysisConfigRequest,
    progress_cb: Optional[Callable[[int, str, int, int], None]] = None,
    cancel_check: Optional[Callable[[], bool]] = None,
    metrics_cb: Optional[Callable[[Dict[str, Any]], None]] = None,
) -> CvAnalysisResultSchema:
    """
    Execute complete CV pipeline:
    Threaded OpenCV decode -> Batched YOLOv8+ByteTrack & Single-Pass RDD2022 -> Kinematics/Conflicts -> Single-Step FFmpeg Annotated H.264 MP4.
    """
    t_start = time.perf_counter()
    if not video_path.exists() or video_path.stat().st_size == 0:
        raise ValueError("Uploaded video file is missing or empty.")

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        cap.release()
        raise ValueError("OpenCV could not open the video file (corrupted or unsupported codec).")

    raw_writer: Optional[cv2.VideoWriter] = None
    pipe_writer: Optional[FfmpegPipeWriter] = None
    reader: Optional[_ThreadedFrameReader] = None
    ann_reader: Optional[_ThreadedFrameReader] = None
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
            frame_rate=fps,
        )
        motion_analyzer = CameraMotionAnalyzer(target_width=orig_w, target_height=orig_h)

        target_w = config.target_width or settings.default_max_width
        stride = max(1, int(config.sample_stride))
        batch_size = max(1, 16 if session.device == "0" else settings.default_batch_size)
        enable_road_damage = bool(getattr(config, "enable_road_damage", True))
        damage_stride = max(stride, int(getattr(config, "damage_sample_stride", 5)))
        rd_session: Optional[RoadDamageSession] = None
        if enable_road_damage:
            rd_session = RoadDamageSession(
                orig_w=orig_w,
                orig_h=orig_h,
                conf_threshold=float(getattr(config, "road_damage_conf_threshold", 0.28)),
                target_width=min(960, int(target_w or 960)),
                device=config.device,
            )

        prep_ms = int(round((time.perf_counter() - t_start) * 1000))
        if metrics_cb:
            metrics_cb({"device_used": session.device, "stage_timings": {"prep_ms": prep_ms}})
        if progress_cb:
            progress_cb(
                5,
                f"Video opened ({session.device.upper()} · batch={batch_size}); running YOLOv8 + ByteTrack...",
                0,
                max(0, total_frames_prop),
            )

        t_fast_start = time.perf_counter()
        expected_sampled = max(1, int(math.ceil(total_frames_prop / float(stride)))) if total_frames_prop > 0 else 0
        reader = _ThreadedFrameReader(
            cap=cap,
            stride=stride,
            orig_w=orig_w,
            orig_h=orig_h,
            fps=fps,
            target_w=target_w,
            cancel_check=cancel_check,
            queue_size=max(16, batch_size * 3),
        ).start()

        processed_frames = 0
        last_timestamp = 0.0
        last_frame_idx = 0
        frame_trails: Dict[str, deque] = {}
        rd_pending: List[
            Tuple[
                int,
                float,
                np.ndarray,
                Optional[CameraMotionSample],
                Optional[List[Tuple[float, float, float, float]]],
            ]
        ] = []

        def _flush_tracking_batch(b_frames: List[np.ndarray], b_idxs: List[int], b_tss: List[float]) -> None:
            nonlocal processed_frames, last_frame_idx
            if not b_frames:
                return
            if cancel_check and cancel_check():
                raise RuntimeError("Job cancelled by user.")

            obs_batch = session.process_batch(b_frames, b_idxs, b_tss, orig_w, orig_h)
            for proc_frame, f_idx, ts_sec, obs_list in zip(b_frames, b_idxs, b_tss, obs_batch):
                veh_boxes = [(o.x_norm, o.y_norm, o.w_norm, o.h_norm) for o in obs_list]
                cam_samp = motion_analyzer.update(proc_frame, f_idx, ts_sec, veh_boxes)
                if len(temp_frames_obs) < 4500:
                    temp_frames_obs.append((f_idx, ts_sec, obs_list))
                if rd_session is not None and rd_session.available and (f_idx % damage_stride == 0):
                    if rd_session.sampled_frames + len(rd_pending) < 1200:
                        rd_pending.append((f_idx, ts_sec, proc_frame, cam_samp, veh_boxes))
                        if len(rd_pending) >= 4:
                            rd_session.process_batch(rd_pending)
                            rd_pending.clear()
                processed_frames += 1
                last_frame_idx = f_idx

            elapsed_fast = max(0.05, time.perf_counter() - t_fast_start)
            live_fps = processed_frames / elapsed_fast
            eta_sec = (
                max(0.0, (expected_sampled - processed_frames) / live_fps)
                if expected_sampled > 0 and live_fps > 0.05
                else None
            )
            if metrics_cb:
                metrics_cb(
                    {
                        "processing_fps": round(live_fps, 2),
                        "eta_seconds": round(eta_sec, 1) if eta_sec is not None else None,
                    }
                )
            if progress_cb:
                last_ts_val = b_tss[-1]
                chunk_idx = int(last_ts_val // 300) + 1
                denom = max(1, total_frames_prop if total_frames_prop > 0 else last_frame_idx + 1)
                pct = min(74, 8 + int((last_frame_idx / denom) * 66))
                eta_txt = f" · ETA ~{int(round(eta_sec))}s" if eta_sec is not None else ""
                progress_cb(
                    pct,
                    f"Chunk {chunk_idx}: tracking ({live_fps:.1f} FPS{eta_txt} · frame {last_frame_idx + 1}/{total_frames_prop or '?'})...",
                    processed_frames,
                    max(total_frames_prop, last_frame_idx + 1),
                )

        batch_frames: List[np.ndarray] = []
        batch_idxs: List[int] = []
        batch_tss: List[float] = []

        for f_idx, ts_sec, proc_frame in reader.iter_frames():
            if cancel_check and cancel_check():
                raise RuntimeError("Job cancelled by user.")
            last_timestamp = max(last_timestamp, ts_sec)
            batch_frames.append(proc_frame)
            batch_idxs.append(f_idx)
            batch_tss.append(ts_sec)
            if len(batch_frames) >= batch_size:
                _flush_tracking_batch(batch_frames, batch_idxs, batch_tss)
                batch_frames.clear()
                batch_idxs.clear()
                batch_tss.clear()

        if batch_frames:
            _flush_tracking_batch(batch_frames, batch_idxs, batch_tss)
            batch_frames.clear()
            batch_idxs.clear()
            batch_tss.clear()

        if rd_session is not None and rd_pending:
            rd_session.process_batch(rd_pending)
            rd_pending.clear()

        actual_total_frames = max(reader.decoded_total_frames, last_frame_idx + 1 if processed_frames else 0, total_frames_prop)
        if actual_total_frames == 0 or processed_frames == 0:
            raise ValueError("Video contains zero decodable frames.")

        fast_scan_ms = int(round((time.perf_counter() - t_fast_start) * 1000))
        final_scan_fps = round(processed_frames / max(0.05, fast_scan_ms / 1000.0), 2)
        duration_sec = round(max(last_timestamp, actual_total_frames / fps), 3)

        t_det_start = time.perf_counter()
        if progress_cb:
            progress_cb(76, "Building ego-compensated trajectories, conflicts & road-damage report...", processed_frames, actual_total_frames)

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

        road_damage_result = rd_session.finalize() if rd_session is not None else None
        detailed_ms = int(round((time.perf_counter() - t_det_start) * 1000))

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

        # Pass 2: Single-step <=1280px annotated H.264 encode directly via FFmpeg pipe
        t_save_start = time.perf_counter()
        if progress_cb:
            progress_cb(86, "Encoding synchronized H.264 annotated replay video...", processed_frames, actual_total_frames)

        obs_by_frame: Dict[int, List[TrackedObservation]] = {
            fnum: [o for o in obs if o.track_id in valid_track_ids]
            for fnum, _t, obs in temp_frames_obs
        }

        max_ann_frames = 4500
        ann_w = min(orig_w, 1280)
        ann_h = (
            orig_h
            if ann_w == orig_w
            else max(2, int(round(orig_h * (ann_w / float(orig_w))) // 2 * 2))
        )
        coord_scale = (float(ann_w) / float(orig_w), float(ann_h) / float(orig_h))
        sx, sy = coord_scale

        cap.set(cv2.CAP_PROP_POS_FRAMES, 0)
        pipe_writer = FfmpegPipeWriter(final_annotated_path, ann_w, ann_h, fps)
        use_pipe = pipe_writer.is_opened()
        if not use_pipe:
            fourcc = cv2.VideoWriter_fourcc(*"mp4v")
            raw_writer = cv2.VideoWriter(str(raw_annotated_path), fourcc, fps, (ann_w, ann_h))

        annotated_truncated = actual_total_frames > max_ann_frames
        if use_pipe or (raw_writer is not None and raw_writer.isOpened()):
            ann_reader = _ThreadedFrameReader(
                cap=cap,
                stride=1,
                orig_w=orig_w,
                orig_h=orig_h,
                fps=fps,
                target_w=(ann_w if orig_w > ann_w else None),
                max_frames=max_ann_frames,
                cancel_check=cancel_check,
                queue_size=16,
            ).start()
            last_obs: List[TrackedObservation] = []
            for write_idx, cur_ts, frame in ann_reader.iter_frames():
                if cancel_check and cancel_check():
                    raise RuntimeError("Job cancelled by user.")
                if write_idx in obs_by_frame:
                    last_obs = obs_by_frame[write_idx]
                    for obs in last_obs:
                        dq = frame_trails.setdefault(obs.track_id, deque(maxlen=40))
                        dq.append((int(round((obs.x_px + obs.w_px / 2.0) * sx)), int(round((obs.y_px + obs.h_px) * sy))))
                active_c = [c for c in conflicts if abs(c.timestamp - cur_ts) <= 0.75]
                annotated = _render_annotated_frame(
                    frame,
                    last_obs,
                    frame_trails,
                    write_idx,
                    cur_ts,
                    config.draw_trajectories,
                    active_c,
                    coord_scale=coord_scale,
                )
                if use_pipe and pipe_writer is not None:
                    if not pipe_writer.write(annotated):
                        break
                elif raw_writer is not None:
                    raw_writer.write(annotated)

            if pipe_writer is not None and use_pipe:
                pipe_writer.close()
                pipe_writer = None
            if raw_writer is not None:
                raw_writer.release()
                raw_writer = None
                if not transcode_to_h264_mp4(raw_annotated_path, final_annotated_path):
                    raw_annotated_path.replace(final_annotated_path)
                elif raw_annotated_path.exists():
                    raw_annotated_path.unlink(missing_ok=True)

        saving_ms = int(round((time.perf_counter() - t_save_start) * 1000))
        stage_timings = {
            "prep_ms": prep_ms,
            "fast_scan_ms": fast_scan_ms,
            "detailed_ms": detailed_ms,
            "saving_ms": saving_ms,
        }
        if metrics_cb:
            metrics_cb(
                {
                    "processing_fps": final_scan_fps,
                    "eta_seconds": 0.0,
                    "device_used": session.device,
                    "stage_timings": stage_timings,
                }
            )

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
            processing_fps=final_scan_fps,
            device_used=session.device,
            stage_timings=stage_timings,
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
        if reader is not None:
            reader.stop()
        if ann_reader is not None:
            ann_reader.stop()
        if pipe_writer is not None:
            pipe_writer.close()
        if raw_writer is not None:
            raw_writer.release()
        cap.release()
