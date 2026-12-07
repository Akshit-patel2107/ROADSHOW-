"""Advanced Traffic Intelligence & Vehicle Behaviour Analysis Engine (Phase 3).

Builds directly atop ROADSHOW's YOLOv8 + ByteTrack + CameraMotionAnalyzer tracks without
altering or weakening existing collision verification.

Implements:
  - Unique deduplicated vehicle counting (track-level + configurable counting lines & virtual zones)
  - Occupancy & spacing-based traffic density estimation (LOW / MODERATE / HIGH / VERY HIGH)
  - Temporal congestion detection distinguishing temporary signal-queue stops from persistent queues
  - Strictly direction-configured wrong-way movement detection (requires corridor config)
  - Calibration-honest sudden braking & abnormal maneuver summaries
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Tuple

from config import MOTORIZED_CLASSES, VULNERABLE_CLASSES
from motion_analyzer import CameraMotionSummary
from trajectory import EnrichedTrack, KinematicPoint


def _ccw(ax: float, ay: float, bx: float, by: float, cx: float, cy: float) -> float:
    return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)


def _segments_intersect_with_dir(
    p1: Tuple[float, float],
    p2: Tuple[float, float],
    l1: Tuple[float, float],
    l2: Tuple[float, float],
) -> Optional[str]:
    """Check if trajectory segment p1->p2 crosses line l1->l2 and return crossing side."""
    d1 = _ccw(l1[0], l1[1], l2[0], l2[1], p1[0], p1[1])
    d2 = _ccw(l1[0], l1[1], l2[0], l2[1], p2[0], p2[1])
    if d1 == 0.0 and d2 == 0.0:
        return None
    if d1 * d2 > 0:
        return None
    d3 = _ccw(p1[0], p1[1], p2[0], p2[1], l1[0], l1[1])
    d4 = _ccw(p1[0], p1[1], p2[0], p2[1], l2[0], l2[1])
    if d3 * d4 > 0:
        return None
    return "Inbound / Forward" if d1 < 0 and d2 >= 0 else "Outbound / Reverse"


def _point_in_poly(x: float, y: float, poly: Sequence[Tuple[float, float]]) -> bool:
    n = len(poly)
    if n < 3:
        return False
    inside = False
    j = n - 1
    for i in range(n):
        xi, yi = poly[i]
        xj, yj = poly[j]
        if ((yi > y) != (yj > y)) and (x < (xj - xi) * (y - yi) / (yj - yi + 1e-9) + xi):
            inside = not inside
        j = i
    return inside


def _percentile(vals: Sequence[float], q: float) -> float:
    if not vals:
        return 0.0
    s = sorted(vals)
    idx = max(0, min(len(s) - 1, int(round((q / 100.0) * (len(s) - 1)))))
    return float(s[idx])


@dataclass
class TrafficConfigInput:
    counting_lines: List[Dict[str, Any]] = field(default_factory=list)
    counting_zones: List[Dict[str, Any]] = field(default_factory=list)
    expected_direction_deg: Optional[float] = None
    expected_flow_label: Optional[str] = None
    density_low_max: int = 4
    density_moderate_max: int = 10
    density_high_max: int = 18


def _angle_deg_to_unit(deg: float) -> Tuple[float, float]:
    rad = math.radians(deg)
    return math.cos(rad), math.sin(rad)


def analyze_traffic_intelligence(
    enriched_tracks: Dict[str, EnrichedTrack],
    raw_track_count: int,
    frame_width: int,
    frame_height: int,
    duration_sec: float,
    is_calibrated: bool,
    camera_summary: Optional[CameraMotionSummary] = None,
    traffic_config: Optional[TrafficConfigInput] = None,
    near_miss_events: Optional[Sequence[Any]] = None,
) -> Dict[str, Any]:
    """Compute Phase 3 traffic analytics strictly from persistent ByteTrack telemetry."""
    cfg = traffic_config or TrafficConfigInput()
    sc = max(0.65, max(frame_width, frame_height) / 1280.0)
    duration = max(0.0, float(duration_sec))

    # Separate vehicle tracks vs pedestrian/VRU tracks cleanly (COCO supported vocabulary)
    vehicle_tracks: List[EnrichedTrack] = []
    pedestrian_tracks: List[EnrichedTrack] = []
    counts_by_class: Dict[str, int] = {}
    counts_by_direction: Dict[str, int] = {}

    for tr in enriched_tracks.values():
        counts_by_class[tr.object_class] = counts_by_class.get(tr.object_class, 0) + 1
        counts_by_direction[tr.direction_label] = counts_by_direction.get(tr.direction_label, 0) + 1
        if tr.object_class == "person":
            pedestrian_tracks.append(tr)
        else:
            vehicle_tracks.append(tr)

    total_unique_vehicles = len(vehicle_tracks)
    total_unique_pedestrians = len(pedestrian_tracks)

    # Track continuity / ID-fragmentation assessment
    short_discarded = max(0, int(raw_track_count) - len(enriched_tracks))
    frag_ratio = short_discarded / max(1, int(raw_track_count)) if raw_track_count > 0 else 0.0
    identity_complete = frag_ratio < 0.45 and not (camera_summary and camera_summary.regime == "moving_dashcam")
    identity_note = (
        "ByteTrack IDs (TRK-XXXX) are temporary video tracking handles, not permanent real-world vehicle identities."
    )
    if not identity_complete:
        identity_note += (
            f" Vehicle counts are marked POTENTIALLY INCOMPLETE ({short_discarded} short/fragmented tracklet(s) dropped"
            + ("; moving camera perspective shifts framing)." if camera_summary and camera_summary.is_moving_camera else ").")
        )

    # Default horizontal & vertical virtual screenlines if caller passed none
    lines = list(cfg.counting_lines) if cfg.counting_lines else [
        {"id": "line_mid_horizontal", "label": "Mid-corridor crossline", "p1": (0.10, 0.60), "p2": (0.90, 0.60)},
    ]

    line_counts: List[Dict[str, Any]] = []
    for ln in lines:
        lid = str(ln.get("id", "line"))
        label = str(ln.get("label", lid))
        p1 = tuple(ln.get("p1", (0.1, 0.6)))
        p2 = tuple(ln.get("p2", (0.9, 0.6)))
        crossed_ids = set()
        by_dir: Dict[str, int] = {}
        by_cls: Dict[str, int] = {}
        for tr in vehicle_tracks:
            if tr.track_id in crossed_ids or len(tr.points) < 2:
                continue
            for idx in range(1, len(tr.points)):
                a = tr.points[idx - 1]
                b = tr.points[idx]
                pa_n = (a.smooth_gx_px / max(1, frame_width), a.smooth_gy_px / max(1, frame_height))
                pb_n = (b.smooth_gx_px / max(1, frame_width), b.smooth_gy_px / max(1, frame_height))
                side = _segments_intersect_with_dir(pa_n, pb_n, p1, p2)  # type: ignore[arg-type]
                if side is not None:
                    crossed_ids.add(tr.track_id)
                    by_dir[side] = by_dir.get(side, 0) + 1
                    by_cls[tr.object_class] = by_cls.get(tr.object_class, 0) + 1
                    break
        line_counts.append(
            {
                "line_id": lid,
                "label": label,
                "unique_crossings": len(crossed_ids),
                "by_direction": by_dir,
                "by_class": by_cls,
            }
        )

    # Virtual zone entry/exit counts
    zone_counts: List[Dict[str, Any]] = []
    for zn in cfg.counting_zones:
        zid = str(zn.get("id", "zone"))
        zlabel = str(zn.get("label", zid))
        poly = zn.get("polygon", [])
        if len(poly) < 3:
            continue
        entered = set()
        exited = set()
        for tr in vehicle_tracks:
            was_in = False
            for idx, p in enumerate(tr.points):
                cx_n = p.smooth_gx_px / max(1, frame_width)
                cy_n = p.smooth_gy_px / max(1, frame_height)
                is_in = _point_in_poly(cx_n, cy_n, poly)
                if is_in and (idx == 0 or not was_in):
                    entered.add(tr.track_id)
                if (not is_in) and idx > 0 and was_in:
                    exited.add(tr.track_id)
                was_in = is_in
        zone_counts.append(
            {
                "zone_id": zid,
                "label": zlabel,
                "unique_entered": len(entered),
                "unique_exited": len(exited),
            }
        )

    # Frame/time-slice density & occupancy series (5s intervals for <=10min, 60s for longer)
    step_sec = 5.0 if duration <= 600.0 else 60.0
    num_bins = max(1, int(math.ceil(max(1.0, duration) / step_sec)))
    if num_bins > 120:
        step_sec = max(60.0, math.ceil(duration / 120.0))
        num_bins = max(1, int(math.ceil(duration / step_sec)))

    density_timeline: List[Dict[str, Any]] = []
    peak_concurrent = 0
    peak_occ = 0.0

    for b_idx in range(num_bins):
        t0 = b_idx * step_sec
        t1 = min(max(step_sec, duration), (b_idx + 1) * step_sec)
        active_veh = set()
        active_ped = set()
        occ_samples: List[float] = []

        # Sample points per second within bin to estimate average road occupancy
        sample_ts = [t0 + k * max(0.5, step_sec / 5.0) for k in range(5) if t0 + k * max(0.5, step_sec / 5.0) <= t1]
        if not sample_ts:
            sample_ts = [t0]

        for st in sample_ts:
            area_sum = 0.0
            for tr in enriched_tracks.values():
                pts_near = [p for p in tr.points if abs(p.timestamp_sec - st) <= 0.6]
                if not pts_near:
                    continue
                if tr.object_class == "person":
                    active_ped.add(tr.track_id)
                else:
                    active_veh.add(tr.track_id)
                    p0 = pts_near[0]
                    area_sum += p0.w_norm * p0.h_norm
            occ_samples.append(min(1.0, area_sum))

        mean_occ = round(sum(occ_samples) / max(1, len(occ_samples)), 4)
        cnt_v = len(active_veh)
        peak_concurrent = max(peak_concurrent, cnt_v)
        peak_occ = max(peak_occ, mean_occ)

        if cnt_v >= cfg.density_high_max or mean_occ >= 0.34:
            dens_lbl = "VERY HIGH"
        elif cnt_v >= cfg.density_moderate_max or mean_occ >= 0.20:
            dens_lbl = "HIGH"
        elif cnt_v >= cfg.density_low_max or mean_occ >= 0.08:
            dens_lbl = "MODERATE"
        else:
            dens_lbl = "LOW"

        density_timeline.append(
            {
                "start_sec": round(t0, 1),
                "end_sec": round(t1, 1),
                "active_vehicles": cnt_v,
                "active_pedestrians": len(active_ped),
                "occupancy_ratio": mean_occ,
                "density_level": dens_lbl,
            }
        )

    level_rank = {"LOW": 1, "MODERATE": 2, "HIGH": 3, "VERY HIGH": 4}
    overall_density = max(
        (d["density_level"] for d in density_timeline),
        key=lambda lv: level_rank.get(str(lv), 0),
        default="LOW",
    )

    # Temporal Congestion Detection (sliding 1s grid across video duration)
    congestion_events: List[Dict[str, Any]] = []
    if duration >= 4.0 and len(vehicle_tracks) >= 3:
        slow_floor = 26.0 * sc
        sec_steps = [float(s) for s in range(0, int(math.ceil(duration)) + 1)]
        congested_secs: List[Tuple[float, int, float]] = []
        for t in sec_steps:
            slow_tracks = 0
            all_moving_region = 0
            occ_t = 0.0
            for tr in vehicle_tracks:
                pts = [p for p in tr.points if abs(p.timestamp_sec - t) <= 0.65]
                if not pts:
                    continue
                p_mid = pts[len(pts) // 2]
                all_moving_region += 1
                occ_t += p_mid.w_norm * p_mid.h_norm
                if (p_mid.speed_px_s or 0.0) < slow_floor:
                    slow_tracks += 1
            if slow_tracks >= 3 and (slow_tracks / max(1, all_moving_region)) >= 0.55:
                congested_secs.append((t, slow_tracks, min(1.0, occ_t)))

        # Group contiguous seconds into queue windows
        windows: List[List[Tuple[float, int, float]]] = []
        for item in congested_secs:
            if not windows or (item[0] - windows[-1][-1][0]) > 2.0:
                windows.append([item])
            else:
                windows[-1].append(item)

        for idx_w, win in enumerate(windows, start=1):
            t_start = win[0][0]
            t_end = win[-1][0]
            win_dur = max(1.0, t_end - t_start + 1.0)
            if win_dur < 5.0:
                continue
            max_q = max(x[1] for x in win)
            mean_q = round(sum(x[1] for x in win) / len(win), 1)
            # Check if queue clearly released shortly after t_end (signal cycle vs persistent jam)
            released_cleanly = False
            if duration >= t_end + 4.0:
                resumed = 0
                checked = 0
                for tr in vehicle_tracks:
                    later = [p for p in tr.points if t_end + 0.5 <= p.timestamp_sec <= t_end + 4.5]
                    if later:
                        checked += 1
                        if _percentile([p.speed_px_s or 0.0 for p in later], 50.0) >= 44.0 * sc:
                            resumed += 1
                if checked >= 2 and (resumed / checked) >= 0.5:
                    released_cleanly = True

            if duration < 14.0:
                c_status = "Possible Queue / Short Clip"
                reason = f"Queue of ~{mean_q} slow/stopped vehicles persisted for {win_dur:.1f}s (clip <14s too short to separate signal stop from sustained jam)."
            elif released_cleanly and win_dur <= 18.0:
                c_status = "Temporary Signal / Junction Stop"
                reason = f"Queue of up to {max_q} vehicles paused for {win_dur:.1f}s and discharged smoothly afterwards."
            else:
                c_status = "Persistent Congestion"
                reason = f"Sustained slow/queued flow (~{mean_q} active vehicles, peak {max_q}) remained impeded across {win_dur:.1f}s."

            congestion_events.append(
                {
                    "id": f"cong_{idx_w}",
                    "status": c_status,
                    "start_timestamp_sec": round(t_start, 2),
                    "end_timestamp_sec": round(t_end, 2),
                    "duration_sec": round(win_dur, 1),
                    "estimated_queue_size": max_q,
                    "confidence": round(min(0.92, 0.55 + 0.05 * max_q), 2),
                    "reason": reason,
                }
            )

    # Direction-Gated Wrong-Way Detection (Section 3.5)
    wrong_way_events: List[Dict[str, Any]] = []
    if cfg.expected_direction_deg is None:
        wrong_way_status = "REQUIRES_DIRECTION_CONFIG"
        wrong_way_note = (
            "Wrong-way movement detection requires an explicitly configured expected corridor direction for this camera; no left-to-right assumption is applied."
        )
    else:
        wrong_way_status = "ACTIVE"
        exp_vx, exp_vy = _angle_deg_to_unit(float(cfg.expected_direction_deg))
        exp_lbl = cfg.expected_flow_label or f"{cfg.expected_direction_deg:.0f}° configured corridor"
        for tr in vehicle_tracks:
            if len(tr.points) < 10:
                continue
            dx = tr.points[-1].smooth_gx_px - tr.points[0].smooth_gx_px
            dy = tr.points[-1].smooth_gy_px - tr.points[0].smooth_gy_px
            disp = math.hypot(dx, dy)
            if disp < 35.0 * sc:
                continue
            dot = (dx / disp) * exp_vx + (dy / disp) * exp_vy
            if dot <= -0.55:  # > 123 deg opposite expected flow
                ang = round(math.degrees(math.acos(max(-1.0, min(1.0, dot)))), 1)
                wrong_way_events.append(
                    {
                        "id": f"ww_{tr.track_id}",
                        "track_id": tr.track_id,
                        "object_class": tr.object_class,
                        "expected_direction": exp_lbl,
                        "observed_direction": tr.direction_label,
                        "opposition_deg": ang,
                        "timestamp_sec": round(tr.points[len(tr.points) // 2].timestamp_sec, 2),
                        "confidence": round(min(0.94, tr.avg_confidence), 3),
                        "explanation": f"{tr.object_class} ({tr.track_id}) moved {ang}° opposite configured flow '{exp_lbl}' across {disp:.0f}px net displacement.",
                    }
                )
        wrong_way_note = f"Evaluated against configured corridor flow '{exp_lbl}'."

    # Calibration-honest Sudden Braking & Abrupt Trajectory Candidates (Section 3.6)
    sudden_braking_events: List[Dict[str, Any]] = []
    abrupt_maneuver_events: List[Dict[str, Any]] = []
    for tr in vehicle_tracks:
        pts = tr.points
        if len(pts) < 10:
            continue
        best_decel = 0.0
        best_pt: Optional[KinematicPoint] = None
        for idx in range(3, len(pts) - 3):
            p = pts[idx]
            decel = -(p.accel_m_s2 if (is_calibrated and p.accel_m_s2 is not None) else ((p.accel_px_s2 or 0.0) / (40.0 * sc)))
            if decel > best_decel:
                best_decel = decel
                best_pt = p
        if best_pt is not None and best_decel >= 3.2:
            pre = _percentile([float(x.speed_px_s or 0.0) for x in pts if best_pt.timestamp_sec - 1.2 <= x.timestamp_sec < best_pt.timestamp_sec], 50.0)
            post = _percentile([float(x.speed_px_s or 0.0) for x in pts if best_pt.timestamp_sec < x.timestamp_sec <= best_pt.timestamp_sec + 1.2], 50.0)
            if pre >= 42.0 * sc and ((pre - post) / max(1e-6, pre)) >= 0.42:
                sudden_braking_events.append(
                    {
                        "id": f"brk_{tr.track_id}_{best_pt.frame_number}",
                        "track_id": tr.track_id,
                        "object_class": tr.object_class,
                        "timestamp_sec": round(best_pt.timestamp_sec, 2),
                        "frame_number": best_pt.frame_number,
                        "label": "Calibrated hard braking" if is_calibrated else "Sudden apparent deceleration (uncalibrated)",
                        "drop_pct": round(((pre - post) / pre) * 100.0, 1),
                        "confidence": round(tr.avg_confidence, 3),
                        "note": "Hard braking candidate alone does not indicate an accident.",
                    }
                )
        if tr.evasive_maneuver_detected:
            mid_p = pts[len(pts) // 2]
            abrupt_maneuver_events.append(
                {
                    "id": f"mnv_{tr.track_id}_{mid_p.frame_number}",
                    "track_id": tr.track_id,
                    "object_class": tr.object_class,
                    "timestamp_sec": round(mid_p.timestamp_sec, 2),
                    "frame_number": mid_p.frame_number,
                    "label": "Abrupt trajectory shift" if is_calibrated else "Possible abrupt apparent manoeuvre (uncalibrated)",
                    "confidence": round(tr.avg_confidence, 3),
                }
            )

    nm_list = list(near_miss_events or [])
    return {
        "total_unique_vehicles": total_unique_vehicles,
        "total_unique_pedestrians": total_unique_pedestrians,
        "counts_by_class": counts_by_class,
        "counts_by_direction": counts_by_direction,
        "identity_completeness": {
            "complete": identity_complete,
            "discarded_short_tracklets": short_discarded,
            "fragmentation_ratio": round(frag_ratio, 3),
            "note": identity_note,
        },
        "counting_lines": line_counts,
        "virtual_zones": zone_counts,
        "overall_density_level": overall_density,
        "peak_concurrent_vehicles": peak_concurrent,
        "peak_occupancy_ratio": round(peak_occ, 4),
        "density_timeline": density_timeline,
        "congestion_events": congestion_events,
        "wrong_way_status": wrong_way_status,
        "wrong_way_note": wrong_way_note,
        "wrong_way_events": wrong_way_events,
        "sudden_braking_events": sudden_braking_events,
        "abrupt_maneuver_events": abrupt_maneuver_events,
        "near_miss_count": len(nm_list),
        "measurement_disclaimer": (
            "Calibrated metric kinematics enabled via validated planar homography."
            if is_calibrated
            else "Camera is uncalibrated: pixel displacement is not real-world speed; sudden braking and trajectory shifts reflect apparent image-plane motion only."
        ),
    }
