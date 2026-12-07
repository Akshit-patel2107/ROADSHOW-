"""Real movement trajectory construction, smoothing, and kinematic estimation."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Tuple

from calibration import GroundPlaneCalibrator
from config import settings
from schemas import (
    BoundingBoxSchema,
    CvTrackPointSchema,
    CvTrackRecordSchema,
    FrameDetectionSchema,
    TrackedTrajectorySchema,
    TrajectoryPositionSchema,
    VelocitySchema,
)
from tracker import TrackedObservation
from utils import safe_float


@dataclass
class KinematicPoint:
    frame_number: int
    timestamp_sec: float
    object_class: str
    confidence: float
    # Normalized bbox
    x_norm: float
    y_norm: float
    w_norm: float
    h_norm: float
    # Pixel bbox & ground-contact point in pixels (bottom-center of bbox)
    x_px: float = 0.0
    y_px: float = 0.0
    w_px: float = 0.0
    h_px: float = 0.0
    gx_px: float = 0.0
    gy_px: float = 0.0
    # Smoothed ground-contact point in pixels
    smooth_gx_px: float = 0.0
    smooth_gy_px: float = 0.0
    # Pixel velocity & acceleration (computed only across short temporal gaps; ego-compensated when moving camera)
    vx_px_s: float = 0.0
    vy_px_s: float = 0.0
    raw_vx_px_s: float = 0.0
    raw_vy_px_s: float = 0.0
    ego_compensated: bool = False
    speed_px_s: Optional[float] = None
    accel_px_s2: Optional[float] = None
    # Calibrated ground-plane world coordinates (meters) & velocity (m/s), if valid
    world_x_m: Optional[float] = None
    world_y_m: Optional[float] = None
    vx_m_s: Optional[float] = None
    vy_m_s: Optional[float] = None
    speed_m_s: Optional[float] = None
    accel_m_s2: Optional[float] = None


@dataclass
class EnrichedTrack:
    track_id: str
    object_class: str
    avg_confidence: float
    points: List[KinematicPoint] = field(default_factory=list)
    median_speed_px_s: Optional[float] = None
    max_speed_px_s: Optional[float] = None
    median_speed_m_s: Optional[float] = None
    direction_label: str = "Stationary"
    evasive_maneuver_detected: bool = False


def _light_causal_smooth(values: List[float], window: int = 3) -> List[float]:
    """
    Light triangular smoothing (window=3) that damps 1-frame bounding-box jitter
    while preserving genuine sudden braking or swerve maneuvers.
    """
    n = len(values)
    if n < 3 or window <= 1:
        return list(values)
    out: List[float] = []
    for i in range(n):
        if i == 0 or i == n - 1:
            out.append(values[i])
        else:
            out.append(0.25 * values[i - 1] + 0.5 * values[i] + 0.25 * values[i + 1])
    return out


def compute_direction_label(points: List[KinematicPoint], frame_width: int, frame_height: int) -> str:
    if len(points) < 2:
        return "Stationary"
    dx_norm = (points[-1].smooth_gx_px - points[0].smooth_gx_px) / max(1.0, float(frame_width))
    dy_norm = (points[-1].smooth_gy_px - points[0].smooth_gy_px) / max(1.0, float(frame_height))
    if math.hypot(dx_norm, dy_norm) <= 0.03:
        return "Stationary"
    if abs(dx_norm) >= abs(dy_norm):
        return "Westbound to Eastbound" if dx_norm > 0 else "Eastbound to Westbound"
    return "Northbound to Southbound" if dy_norm > 0 else "Southbound to Northbound"


def detect_evasive_maneuver(points: List[KinematicPoint]) -> bool:
    """Detect sharp heading shift (>= 28 deg) across meaningful consecutive displacement segments."""
    if len(points) < 5:
        return False
    # Sample every ~2 observations to avoid single-frame bbox jitter false triggers
    step = max(1, len(points) // 20)
    sampled = points[::step]
    if len(sampled) < 3:
        return False
    for i in range(1, len(sampled) - 1):
        p0, p1, p2 = sampled[i - 1], sampled[i], sampled[i + 1]
        dt1 = p1.timestamp_sec - p0.timestamp_sec
        dt2 = p2.timestamp_sec - p1.timestamp_sec
        if dt1 <= 0 or dt2 <= 0 or dt1 > 1.5 or dt2 > 1.5:
            continue
        v1x, v1y = p1.smooth_gx_px - p0.smooth_gx_px, p1.smooth_gy_px - p0.smooth_gy_px
        v2x, v2y = p2.smooth_gx_px - p1.smooth_gx_px, p2.smooth_gy_px - p1.smooth_gy_px
        m1, m2 = math.hypot(v1x, v1y), math.hypot(v2x, v2y)
        if m1 < 8.0 or m2 < 8.0:
            continue
        dot = max(-1.0, min(1.0, (v1x * v2x + v1y * v2y) / (m1 * m2)))
        angle_deg = math.degrees(math.acos(dot))
        if angle_deg >= 28.0:
            return True
    return False


def build_enriched_trajectories(
    valid_tracks: Dict[str, List[TrackedObservation]],
    frame_width: int,
    frame_height: int,
    calibrator: GroundPlaneCalibrator,
    sample_stride: int = 1,
    camera_samples_by_frame: Optional[Dict[int, object]] = None,
) -> Dict[str, EnrichedTrack]:
    """
    Build smoothed trajectories with timestamp-accurate kinematics, optional camera ego-motion
    compensation, and optional calibrated world coordinates.
    Does not fabricate interpolated positions across long occlusion gaps.
    """
    enriched: Dict[str, EnrichedTrack] = {}
    max_frame_gap = max(settings.max_gap_frames_for_kinematics, sample_stride * 4)
    cam_frames_sorted = sorted(camera_samples_by_frame.keys()) if camera_samples_by_frame else []

    for track_id, obs_list in valid_tracks.items():
        if not obs_list:
            continue
        # Bottom-center ground-plane approximation for both pedestrians and vehicles
        raw_gx = [o.x_px + o.w_px / 2.0 for o in obs_list]
        raw_gy = [o.y_px + o.h_px for o in obs_list]
        smooth_gx = _light_causal_smooth(raw_gx)
        smooth_gy = _light_causal_smooth(raw_gy)

        k_points: List[KinematicPoint] = []
        for idx, o in enumerate(obs_list):
            world_pt = calibrator.image_px_to_world_m(smooth_gx[idx], smooth_gy[idx])
            k_points.append(
                KinematicPoint(
                    frame_number=o.frame_number,
                    timestamp_sec=o.timestamp_sec,
                    object_class=o.object_class,
                    confidence=o.confidence,
                    x_norm=o.x_norm,
                    y_norm=o.y_norm,
                    w_norm=o.w_norm,
                    h_norm=o.h_norm,
                    x_px=round(o.x_px, 2),
                    y_px=round(o.y_px, 2),
                    w_px=round(o.w_px, 2),
                    h_px=round(o.h_px, 2),
                    gx_px=round(raw_gx[idx], 2),
                    gy_px=round(raw_gy[idx], 2),
                    smooth_gx_px=round(smooth_gx[idx], 2),
                    smooth_gy_px=round(smooth_gy[idx], 2),
                    world_x_m=world_pt[0] if world_pt else None,
                    world_y_m=world_pt[1] if world_pt else None,
                )
            )

        # Compute velocities across consecutive observations within max_frame_gap
        speeds_px: List[float] = []
        speeds_m: List[float] = []
        for i in range(1, len(k_points)):
            prev = k_points[i - 1]
            curr = k_points[i]
            dt = curr.timestamp_sec - prev.timestamp_sec
            frame_gap = curr.frame_number - prev.frame_number
            if dt <= 1e-4 or frame_gap <= 0 or frame_gap > max_frame_gap:
                continue

            raw_vx = (curr.smooth_gx_px - prev.smooth_gx_px) / dt
            raw_vy = (curr.smooth_gy_px - prev.smooth_gy_px) / dt
            vx = raw_vx
            vy = raw_vy
            ego_comp = False
            if camera_samples_by_frame and cam_frames_sorted:
                # Sum background camera shifts for analyzed frames strictly in (prev.frame_number, curr.frame_number]
                sum_cam_dx = 0.0
                sum_cam_dy = 0.0
                moving_hit = False
                for f_idx in range(prev.frame_number + 1, curr.frame_number + 1):
                    c_samp = camera_samples_by_frame.get(f_idx)
                    if c_samp is not None:
                        sum_cam_dx += float(getattr(c_samp, "dx_px", 0.0))
                        sum_cam_dy += float(getattr(c_samp, "dy_px", 0.0))
                        if bool(getattr(c_samp, "is_moving_camera", False)):
                            moving_hit = True
                if moving_hit:
                    vx = raw_vx - (sum_cam_dx / dt)
                    vy = raw_vy - (sum_cam_dy / dt)
                    ego_comp = True

            spd = math.hypot(vx, vy)
            if math.isfinite(spd):
                curr.raw_vx_px_s = round(raw_vx, 3)
                curr.raw_vy_px_s = round(raw_vy, 3)
                curr.vx_px_s = round(vx, 3)
                curr.vy_px_s = round(vy, 3)
                curr.ego_compensated = ego_comp
                curr.speed_px_s = round(spd, 3)
                speeds_px.append(spd)

                if prev.speed_px_s is not None:
                    curr.accel_px_s2 = round((spd - prev.speed_px_s) / dt, 3)

            if (
                prev.world_x_m is not None
                and prev.world_y_m is not None
                and curr.world_x_m is not None
                and curr.world_y_m is not None
            ):
                mvx = (curr.world_x_m - prev.world_x_m) / dt
                mvy = (curr.world_y_m - prev.world_y_m) / dt
                mspd = math.hypot(mvx, mvy)
                # Reject physically impossible perspective outliers (> 45 m/s = 162 km/h)
                if math.isfinite(mspd) and mspd <= 45.0:
                    curr.vx_m_s = round(mvx, 4)
                    curr.vy_m_s = round(mvy, 4)
                    curr.speed_m_s = round(mspd, 4)
                    speeds_m.append(mspd)
                    if prev.speed_m_s is not None:
                        curr.accel_m_s2 = round((mspd - prev.speed_m_s) / dt, 3)

        if len(k_points) >= 2 and k_points[0].speed_px_s is None and k_points[1].speed_px_s is not None:
            k_points[0].vx_px_s = k_points[1].vx_px_s
            k_points[0].vy_px_s = k_points[1].vy_px_s
            k_points[0].raw_vx_px_s = k_points[1].raw_vx_px_s
            k_points[0].raw_vy_px_s = k_points[1].raw_vy_px_s
            k_points[0].ego_compensated = k_points[1].ego_compensated
            k_points[0].speed_px_s = k_points[1].speed_px_s
            k_points[0].vx_m_s = k_points[1].vx_m_s
            k_points[0].vy_m_s = k_points[1].vy_m_s
            k_points[0].speed_m_s = k_points[1].speed_m_s

        avg_conf = sum(p.confidence for p in k_points) / max(1, len(k_points))
        speeds_px_sorted = sorted(speeds_px)
        median_px = (
            speeds_px_sorted[len(speeds_px_sorted) // 2] if speeds_px_sorted else None
        )
        max_px = max(speeds_px_sorted) if speeds_px_sorted else None

        speeds_m_sorted = sorted(speeds_m)
        median_m = speeds_m_sorted[len(speeds_m_sorted) // 2] if speeds_m_sorted else None

        enriched[track_id] = EnrichedTrack(
            track_id=track_id,
            object_class=obs_list[0].object_class,
            avg_confidence=round(avg_conf, 3),
            points=k_points,
            median_speed_px_s=safe_float(median_px, None, 2),
            max_speed_px_s=safe_float(max_px, None, 2),
            median_speed_m_s=safe_float(median_m, None, 2),
            direction_label=compute_direction_label(k_points, frame_width, frame_height),
            evasive_maneuver_detected=detect_evasive_maneuver(k_points),
        )

    return enriched


def serialize_tracks_and_detections(
    enriched_tracks: Dict[str, EnrichedTrack],
    model_version: str,
) -> Tuple[List[CvTrackRecordSchema], List[FrameDetectionSchema], List[TrackedTrajectorySchema]]:
    """Convert enriched tracks into schemas aligned with ROADSHADOW TypeScript types."""
    cv_tracks: List[CvTrackRecordSchema] = []
    frame_detections: List[FrameDetectionSchema] = []
    trajectories: List[TrackedTrajectorySchema] = []

    for track_id in sorted(enriched_tracks.keys()):
        tr = enriched_tracks[track_id]
        if not tr.points:
            continue

        pts_schema: List[CvTrackPointSchema] = []
        traj_positions: List[TrajectoryPositionSchema] = []

        for p in tr.points:
            pts_schema.append(
                CvTrackPointSchema(
                    frame=p.frame_number,
                    t=round(p.timestamp_sec, 3),
                    x=p.x_norm,
                    y=p.y_norm,
                    w=p.w_norm,
                    h=p.h_norm,
                    ground_x_px=p.smooth_gx_px,
                    ground_y_px=p.smooth_gy_px,
                    world_x_m=p.world_x_m,
                    world_y_m=p.world_y_m,
                    speed_px_per_s=p.speed_px_s,
                    speed_m_per_s=p.speed_m_s,
                    accel_px_per_s2=p.accel_px_s2,
                )
            )
            traj_positions.append(
                TrajectoryPositionSchema(
                    frameNumber=p.frame_number,
                    timestampSec=round(p.timestamp_sec, 3),
                    cx=round(p.x_norm + p.w_norm / 2.0, 4),
                    cy=round(p.y_norm + p.h_norm / 2.0, 4),
                )
            )
            frame_detections.append(
                FrameDetectionSchema(
                    frameNumber=p.frame_number,
                    timestampSec=round(p.timestamp_sec, 3),
                    trackingId=tr.track_id,
                    objectClass=tr.object_class,
                    confidence=p.confidence,
                    bbox=BoundingBoxSchema(
                        x=p.x_norm,
                        y=p.y_norm,
                        w=p.w_norm,
                        h=p.h_norm,
                    ),
                    velocityPxPerSec=VelocitySchema(vx=p.vx_px_s, vy=p.vy_px_s),
                    modelVersion=model_version,
                )
            )

        speed_kmh = (
            round(tr.median_speed_m_s * 3.6, 2)
            if tr.median_speed_m_s is not None
            else None
        )
        cv_tracks.append(
            CvTrackRecordSchema(
                id=tr.track_id,
                **{"class": tr.object_class},
                avg_confidence=tr.avg_confidence,
                trajectory=pts_schema,
                speed_px_per_s=tr.median_speed_px_s,
                max_speed_px_per_s=tr.max_speed_px_s,
                speed_m_per_s=tr.median_speed_m_s,
                speed_kmh=speed_kmh,
                direction_label=tr.direction_label,
                frame_count=len(tr.points),
                evasive_maneuver_detected=tr.evasive_maneuver_detected,
            )
        )
        trajectories.append(
            TrackedTrajectorySchema(
                trackingId=tr.track_id,
                objectClass=tr.object_class,
                firstFrame=tr.points[0].frame_number,
                lastFrame=tr.points[-1].frame_number,
                trackingConfidence=tr.avg_confidence,
                positions=traj_positions,
                directionLabel=tr.direction_label,
            )
        )

    frame_detections.sort(key=lambda d: (d.frameNumber, d.trackingId))
    return cv_tracks, frame_detections, trajectories
