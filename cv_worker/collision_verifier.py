"""Multi-Stage Road Collision & Interaction Verification Engine for ROADSHOW 2.0.

Solves bounding-box intersection false positives by decoupling overlap/proximity into
four explicit, inspectable stages:

  Stage A: Candidate Pair Identification + Track Continuity / Occlusion / ID-Switch Checks
  Stage B: Relative Trajectory Geometry & Foreshortening-Aware Corridor Analysis
  Stage C: Temporal Motion (Pre / During / Post) & Compensated ROI Motion Impulse
  Stage D: Explainable Multi-Cue Evidence Fusion -> Verification Status & Event Subtype

Verification states strictly separate benign traffic from collisions:
  - NORMAL TRAFFIC       (routine passing/parallel/adjacent oncoming; suppressed from alerts)
  - CLOSE INTERACTION    (tight clearance or pass without crash kinematics)
  - NEAR MISS            (converging conflict or evasive maneuver with safe avoidance)
  - POSSIBLE COLLISION   (physical contact + partial or moderate kinematic disruption)
  - ACCIDENT CANDIDATE   (strong convergence + physical contact + post-impact disruption)
  - UNCERTAIN EVENT      (ambiguous overlap / ID-switch / severe shake / truncated post-window)
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

from config import MOTORIZED_CLASSES, VULNERABLE_CLASSES
from motion_analyzer import CameraMotionSample, CameraMotionSummary, query_roi_motion_energy
from trajectory import EnrichedTrack, KinematicPoint


VERIFICATION_STATUSES = (
    "NORMAL TRAFFIC",
    "CLOSE INTERACTION",
    "NEAR MISS",
    "POSSIBLE COLLISION",
    "ACCIDENT CANDIDATE",
    "UNCERTAIN EVENT",
)


@dataclass
class TrackMotionProfile:
    track_id: str
    object_class: str
    net_displacement_px: float
    path_length_px: float
    max_excursion_px: float
    median_box_w_px: float
    median_box_h_px: float
    median_box_diag_px: float
    median_speed_px_s: float
    is_quasi_stationary: bool


@dataclass
class StageAStability:
    min_track_frames: int
    sudden_birth_near_peak: bool
    sudden_death_near_peak: bool
    occlusion_suspected: bool
    id_switch_suspected: bool
    tiny_box_noise: bool
    stability_score: float
    flags: List[str] = field(default_factory=list)


@dataclass
class StageBGeometry:
    geometry_pattern: str
    event_subtype: str
    heading_convergence_deg: Optional[float]
    relative_speed_px_s: float
    relative_speed_m_s: Optional[float]
    closing_speed_px_s: float
    closing_speed_m_s: Optional[float]
    min_center_sep_px: float
    min_center_sep_m: Optional[float]
    max_bbox_iou: float
    sep_norm_width: float
    sep_norm_height: float
    projected_min_clearance_norm: float
    lateral_overlap_ratio: float
    is_parallel_pass: bool
    is_adjacent_opposite_lane: bool
    is_intersecting_corridor: bool
    has_physical_contact_envelope: bool
    reasons: List[str] = field(default_factory=list)


@dataclass
class StageCTemporal:
    pre_window_s: float
    post_window_s: float
    post_behavior: str  # "smooth_continuation" | "evasive_avoidance" | "abrupt_disruption" | "truncated_or_occluded"
    pre_speed_a_px_s: float
    post_speed_a_px_s: float
    pre_speed_b_px_s: float
    post_speed_b_px_s: float
    speed_drop_ratio_a: float
    speed_drop_ratio_b: float
    heading_deflection_a_deg: float
    heading_deflection_b_deg: float
    post_separation_delta_norm: float
    roi_impulse_ratio: Optional[float]
    roi_peak_energy: Optional[float]
    abrupt_deceleration: bool
    evasive_maneuver: bool
    post_impact_disruption: bool
    reasons: List[str] = field(default_factory=list)


@dataclass
class VerificationVerdict:
    keep_as_event: bool
    verification_status: str
    interaction_tier: str
    event_subtype: str
    conflict_type: str
    severity: str  # "low" | "moderate" | "high" | "critical"
    evidence_score: float
    confidence: float
    evidence_quality: str  # "high" | "moderate" | "low"
    fusion_reasons: List[str]
    suppression_reasons: List[str]
    assumptions: List[str]
    stability: StageAStability
    geometry: StageBGeometry
    temporal: StageCTemporal


def _percentile(values: Sequence[float], q: float) -> float:
    if not values:
        return 0.0
    s = sorted(values)
    idx = max(0, min(len(s) - 1, int(round((q / 100.0) * (len(s) - 1)))))
    return float(s[idx])


def _bbox_iou(a: KinematicPoint, b: KinematicPoint) -> float:
    x1 = max(a.x_px, b.x_px)
    y1 = max(a.y_px, b.y_px)
    x2 = min(a.x_px + a.w_px, b.x_px + b.w_px)
    y2 = min(a.y_px + a.h_px, b.y_px + b.h_px)
    inter = max(0.0, x2 - x1) * max(0.0, y2 - y1)
    if inter <= 0.0:
        return 0.0
    union = max(1e-6, a.w_px * a.h_px + b.w_px * b.h_px - inter)
    return inter / union


def _angle_diff_deg(vx1: float, vy1: float, vx2: float, vy2: float) -> Optional[float]:
    n1 = math.hypot(vx1, vy1)
    n2 = math.hypot(vx2, vy2)
    if n1 < 1e-3 or n2 < 1e-3:
        return None
    cos_a = max(-1.0, min(1.0, (vx1 * vx2 + vy1 * vy2) / (n1 * n2)))
    return math.degrees(math.acos(cos_a))


def build_track_motion_profiles(enriched_tracks: Dict[str, EnrichedTrack]) -> Dict[str, TrackMotionProfile]:
    """Identifies genuinely moving tracks vs parked/stationary jittery bounding boxes."""
    profiles: Dict[str, TrackMotionProfile] = {}
    for tid, tr in enriched_tracks.items():
        pts = tr.points
        if not pts:
            continue
        p0 = pts[0]
        p_end = pts[-1]
        net_disp = math.hypot(p_end.smooth_gx_px - p0.smooth_gx_px, p_end.smooth_gy_px - p0.smooth_gy_px)
        path_len = 0.0
        max_exc = 0.0
        widths: List[float] = []
        heights: List[float] = []
        speeds: List[float] = []
        for idx, pt in enumerate(pts):
            widths.append(pt.w_px)
            heights.append(pt.h_px)
            speeds.append(pt.speed_px_s or 0.0)
            exc = math.hypot(pt.smooth_gx_px - p0.smooth_gx_px, pt.smooth_gy_px - p0.smooth_gy_px)
            if exc > max_exc:
                max_exc = exc
            if idx > 0:
                prev = pts[idx - 1]
                path_len += math.hypot(pt.smooth_gx_px - prev.smooth_gx_px, pt.smooth_gy_px - prev.smooth_gy_px)

        med_w = _percentile(widths, 50.0)
        med_h = _percentile(heights, 50.0)
        med_diag = math.hypot(med_w, med_h)
        med_spd = _percentile(speeds, 50.0)

        # Stationary/parked objects exhibit small YOLO bbox jitter without true translation
        is_quasi_stationary = (
            net_disp < max(14.0, 0.28 * med_diag)
            and max_exc < max(18.0, 0.36 * med_diag)
            and med_spd < 24.0
        )

        profiles[tid] = TrackMotionProfile(
            track_id=tid,
            object_class=tr.object_class,
            net_displacement_px=round(net_disp, 2),
            path_length_px=round(path_len, 2),
            max_excursion_px=round(max_exc, 2),
            median_box_w_px=round(med_w, 2),
            median_box_h_px=round(med_h, 2),
            median_box_diag_px=round(med_diag, 2),
            median_speed_px_s=round(med_spd, 2),
            is_quasi_stationary=is_quasi_stationary,
        )
    return profiles


def assess_stage_a_stability(
    tr_a: EnrichedTrack,
    tr_b: EnrichedTrack,
    prof_a: TrackMotionProfile,
    prof_b: TrackMotionProfile,
    peak_frame: int,
    all_tracks: Dict[str, EnrichedTrack],
    frame_scale: float = 1.0,
) -> StageAStability:
    """Checks track length, occlusion-like bbox jumps, and ID-switch risk around peak interaction."""
    pts_a = tr_a.points
    pts_b = tr_b.points
    min_frames = min(len(pts_a), len(pts_b))
    flags: List[str] = []

    idx_a = min(range(len(pts_a)), key=lambda i: abs(pts_a[i].frame_number - peak_frame))
    idx_b = min(range(len(pts_b)), key=lambda i: abs(pts_b[i].frame_number - peak_frame))

    sudden_birth = idx_a <= 3 or idx_b <= 3
    sudden_death = (len(pts_a) - 1 - idx_a) <= 3 or (len(pts_b) - 1 - idx_b) <= 3
    if sudden_birth:
        flags.append("At least one track appeared immediately before peak overlap.")
    if sudden_death:
        flags.append("At least one track ended immediately after peak overlap.")

    # Bbox area jump check (partial occlusion or detector box merging)
    def _area_jump(pts: Sequence[KinematicPoint], center_idx: int) -> bool:
        areas = [max(1.0, p.w_px * p.h_px) for p in pts]
        med_area = _percentile(areas, 50.0)
        lo = max(0, center_idx - 3)
        hi = min(len(pts), center_idx + 4)
        for p in pts[lo:hi]:
            ratio = (p.w_px * p.h_px) / max(1.0, med_area)
            if ratio > 2.25 or ratio < 0.44:
                return True
        return False

    occlusion_suspected = _area_jump(pts_a, idx_a) or _area_jump(pts_b, idx_b)
    if occlusion_suspected:
        flags.append("Sudden bounding-box area jump detected near peak overlap (possible partial occlusion or merged boxes).")

    # ID-switch heuristic: track dies near peak while another same-class track spawns close by (or vice versa)
    id_switch_suspected = False
    for tr_cand, i_cand in ((tr_a, idx_a), (tr_b, idx_b)):
        c_pts = tr_cand.points
        diag = max(24.0, math.hypot(c_pts[i_cand].w_px, c_pts[i_cand].h_px))
        if (len(c_pts) - 1 - i_cand) <= 4:
            end_pt = c_pts[-1]
            for other_id, other_tr in all_tracks.items():
                if other_id in (tr_a.track_id, tr_b.track_id) or other_tr.object_class != tr_cand.object_class:
                    continue
                o0 = other_tr.points[0]
                if 0 <= (o0.frame_number - end_pt.frame_number) <= 8:
                    dist = math.hypot(o0.smooth_gx_px - end_pt.smooth_gx_px, o0.smooth_gy_px - end_pt.smooth_gy_px)
                    if dist <= 1.2 * diag:
                        id_switch_suspected = True
                        break
        if id_switch_suspected:
            break

    if id_switch_suspected:
        flags.append("Potential tracker ID switch / track handoff detected near interaction peak.")

    tiny_box = min(prof_a.median_box_h_px, prof_b.median_box_h_px) < (26.0 * max(0.65, frame_scale))
    if tiny_box:
        flags.append("Small far-field bounding boxes (<26 px height) reduce geometric accuracy.")

    score = 1.0
    if min_frames < 12:
        score -= 0.15
    if sudden_birth:
        score -= 0.15
    if occlusion_suspected:
        score -= 0.22
    if id_switch_suspected:
        score -= 0.32
    if tiny_box:
        score -= 0.20

    return StageAStability(
        min_track_frames=min_frames,
        sudden_birth_near_peak=sudden_birth,
        sudden_death_near_peak=sudden_death,
        occlusion_suspected=occlusion_suspected,
        id_switch_suspected=id_switch_suspected,
        tiny_box_noise=tiny_box,
        stability_score=round(max(0.05, min(1.0, score)), 3),
        flags=flags,
    )


def _window_velocity(
    pts: Sequence[KinematicPoint],
    center_t: float,
    t_start_offset: float,
    t_end_offset: float,
    prefer_world: bool,
) -> Tuple[float, float, float, int]:
    """Returns (mean_vx, mean_vy, median_speed, count) in [center_t + t_start_offset, center_t + t_end_offset]."""
    t_lo = center_t + t_start_offset
    t_hi = center_t + t_end_offset
    sub = [p for p in pts if t_lo <= p.timestamp_sec <= t_hi]
    if not sub:
        return 0.0, 0.0, 0.0, 0

    if prefer_world and all(p.vx_m_s is not None and p.vy_m_s is not None and p.speed_m_s is not None for p in sub):
        vxs = [float(p.vx_m_s or 0.0) for p in sub]
        vys = [float(p.vy_m_s or 0.0) for p in sub]
        spds = [float(p.speed_m_s or 0.0) for p in sub]
    else:
        vxs = [p.vx_px_s for p in sub]
        vys = [p.vy_px_s for p in sub]
        spds = [float(p.speed_px_s or 0.0) for p in sub]

    return (
        sum(vxs) / len(vxs),
        sum(vys) / len(vys),
        _percentile(spds, 50.0),
        len(sub),
    )


def analyze_stage_b_geometry(
    pa: KinematicPoint,
    pb: KinematicPoint,
    tr_a: EnrichedTrack,
    tr_b: EnrichedTrack,
    prof_a: TrackMotionProfile,
    prof_b: TrackMotionProfile,
    shared_pairs: Sequence[Tuple[KinematicPoint, KinematicPoint]],
    calibrator,
    frame_scale: float = 1.0,
) -> StageBGeometry:
    """Evaluates relative trajectory vectors, corridor alignment, and foreshortening-aware clearance."""
    prefer_world = bool(
        calibrator.is_calibrated
        and pa.world_x_m is not None
        and pb.world_x_m is not None
        and pa.vx_m_s is not None
        and pb.vx_m_s is not None
    )

    if prefer_world:
        ax, ay = float(pa.world_x_m or 0.0), float(pa.world_y_m or 0.0)
        bx, by = float(pb.world_x_m or 0.0), float(pb.world_y_m or 0.0)
        avx, avy = float(pa.vx_m_s or 0.0), float(pa.vy_m_s or 0.0)
        bvx, bvy = float(pb.vx_m_s or 0.0), float(pb.vy_m_s or 0.0)
    else:
        ax, ay = pa.smooth_gx_px, pa.smooth_gy_px
        bx, by = pb.smooth_gx_px, pb.smooth_gy_px
        avx, avy = pa.vx_px_s, pa.vy_px_s
        bvx, bvy = pb.vx_px_s, pb.vy_px_s

    # Use short pre-peak averaged velocities for cleaner direction vector when available
    pre_avx, pre_avy, _, c_a = _window_velocity(tr_a.points, pa.timestamp_sec, -0.5, 0.05, prefer_world)
    pre_bvx, pre_bvy, _, c_b = _window_velocity(tr_b.points, pb.timestamp_sec, -0.5, 0.05, prefer_world)
    if c_a >= 2:
        avx, avy = pre_avx, pre_avy
    if c_b >= 2:
        bvx, bvy = pre_bvx, pre_bvy

    rx, ry = bx - ax, by - ay
    dist = math.hypot(rx, ry)
    rvx, rvy = bvx - avx, bvy - avy
    rel_spd = math.hypot(rvx, rvy)
    close_spd = -(rx * rvx + ry * rvy) / max(dist, 1e-6) if dist > 1e-6 else rel_spd
    theta_deg = _angle_diff_deg(avx, avy, bvx, bvy)

    rel_spd_px = math.hypot(pb.vx_px_s - pa.vx_px_s, pb.vy_px_s - pa.vy_px_s)
    close_spd_px = -(
        (pb.smooth_gx_px - pa.smooth_gx_px) * (pb.vx_px_s - pa.vx_px_s)
        + (pb.smooth_gy_px - pa.smooth_gy_px) * (pb.vy_px_s - pa.vy_px_s)
    ) / max(1e-6, math.hypot(pb.smooth_gx_px - pa.smooth_gx_px, pb.smooth_gy_px - pa.smooth_gy_px))

    min_center_px = min(
        math.hypot(x.smooth_gx_px - y.smooth_gx_px, x.smooth_gy_px - y.smooth_gy_px)
        for x, y in shared_pairs
    )
    max_iou = max(_bbox_iou(x, y) for x, y in shared_pairs)

    min_center_m: Optional[float] = None
    if prefer_world:
        world_dists = [
            math.hypot(float((x.world_x_m or 0.0) - (y.world_x_m or 0.0)), float((x.world_y_m or 0.0) - (y.world_y_m or 0.0)))
            for x, y in shared_pairs
            if x.world_x_m is not None and y.world_x_m is not None
        ]
        if world_dists:
            min_center_m = min(world_dists)

    mean_w = max(20.0, 0.5 * (pa.w_px + pb.w_px))
    mean_h = max(20.0, 0.5 * (pa.h_px + pb.h_px))
    dx_px = abs(pa.smooth_gx_px - pb.smooth_gx_px)
    dy_px = abs(pa.smooth_gy_px - pb.smooth_gy_px)
    sep_norm_w = dx_px / mean_w
    sep_norm_h = dy_px / mean_h

    # Horizontal x-box overlap ratio checks lane alignment / rear-end alignment
    ov_x1 = max(pa.x_px, pb.x_px)
    ov_x2 = min(pa.x_px + pa.w_px, pb.x_px + pb.w_px)
    lat_overlap_ratio = max(0.0, ov_x2 - ov_x1) / max(1.0, min(pa.w_px, pb.w_px))

    # Closest point of approach over [0, 1.5s] projected linearly in trajectory frame
    # Normalize projected clearance by typical vehicle envelope (mean_w in uncalibrated mode, 2.2m calibrated)
    denom = 2.4 if prefer_world else max(mean_w, 0.75 * math.hypot(mean_w, mean_h))
    if rel_spd > 1e-3:
        t_cpa = max(0.0, min(1.5, -(rx * rvx + ry * rvy) / (rel_spd * rel_spd)))
        cpa_dist = math.hypot(rx + rvx * t_cpa, ry + rvy * t_cpa)
    else:
        cpa_dist = dist
    proj_clearance_norm = cpa_dist / max(1e-3, denom)

    # Also compute pixel-based projected lateral clearance at closest pass across observed shared frames
    min_pair = min(
        shared_pairs,
        key=lambda xy: math.hypot(xy[0].smooth_gx_px - xy[1].smooth_gx_px, xy[0].smooth_gy_px - xy[1].smooth_gy_px),
    )
    min_dx = abs(min_pair[0].smooth_gx_px - min_pair[1].smooth_gx_px)
    min_dy = abs(min_pair[0].smooth_gy_px - min_pair[1].smooth_gy_px)
    min_mean_w = max(20.0, 0.5 * (min_pair[0].w_px + min_pair[1].w_px))
    min_mean_h = max(20.0, 0.5 * (min_pair[0].h_px + min_pair[1].h_px))

    reasons: List[str] = []
    vru_involved = (
        prof_a.object_class in VULNERABLE_CLASSES or prof_b.object_class in VULNERABLE_CLASSES
    ) and (
        prof_a.object_class in MOTORIZED_CLASSES or prof_b.object_class in MOTORIZED_CLASSES
    )

    is_stationary_pair = prof_a.is_quasi_stationary or prof_b.is_quasi_stationary
    is_parallel_pass = False
    is_adj_opp = False

    min_spd_scale = 28.0 * max(0.65, frame_scale)
    min_close_scale = 20.0 * max(0.65, frame_scale)
    if is_stationary_pair:
        pattern = "stationary_obstacle_approach"
        reasons.append("Moving road user approaching stationary/stopped object.")
    elif theta_deg is not None and theta_deg <= 26.0:
        # Check lateral lane clearance across shared window to separate adjacent-lane parallel passing from rear-end
        lat_offsets = [
            (xy[1].smooth_gx_px - xy[0].smooth_gx_px) / max(20.0, 0.5 * (xy[0].w_px + xy[1].w_px))
            for xy in shared_pairs
        ]
        sign_flips = any(a * b < 0 for a, b in zip(lat_offsets, lat_offsets[1:]))
        med_abs_lat = _percentile([abs(v) for v in lat_offsets], 50.0)
        if not sign_flips and med_abs_lat >= 0.72 and lat_overlap_ratio < 0.35:
            pattern = "parallel_same_direction"
            is_parallel_pass = True
            reasons.append(
                f"Vehicles move nearly parallel (heading diff {theta_deg:.1f} deg, lateral offset {med_abs_lat:.2f}x vehicle width) — consistent with adjacent-lane passing/overtaking."
            )
        elif rel_spd_px > min_spd_scale and (lat_overlap_ratio >= 0.45 or med_abs_lat < 0.48) and theta_deg <= 12.0 and close_spd_px > min_close_scale:
            pattern = "rear_end_approach"
            reasons.append(
                f"Inline same-direction closing geometry (heading diff {theta_deg:.1f} deg, closing {close_spd_px:.1f} px/s)."
            )
        else:
            pattern = "overtaking_lane_change"
            # Receding or gentle overtaking pass without hard lateral convergence is parallel traffic
            if close_spd_px <= (12.0 * max(0.65, frame_scale)) or (med_abs_lat >= 0.50 and close_spd_px < (45.0 * max(0.65, frame_scale))):
                is_parallel_pass = True
            reasons.append(
                f"Same-direction speed differential / lane-change interaction (heading diff {theta_deg:.1f} deg)."
            )
    elif theta_deg is not None and theta_deg >= 140.0:
        # Opposite directions: first reject receding/diverging pairs moving away from each other
        if close_spd_px <= 5.0 and max_iou < 0.35:
            pattern = "receding_diverging"
            is_adj_opp = True
            reasons.append(
                f"Objects are moving in opposite directions away from each other (closing speed {close_spd_px:.1f} px/s <= 0)."
            )
        elif close_spd_px <= 5.0:
            # Even if initial bboxes touch at frame 0, check whether separation grows over shared frames
            sep0 = math.hypot(
                shared_pairs[0][0].smooth_gx_px - shared_pairs[0][1].smooth_gx_px,
                shared_pairs[0][0].smooth_gy_px - shared_pairs[0][1].smooth_gy_px,
            )
            sep1 = math.hypot(
                shared_pairs[-1][0].smooth_gx_px - shared_pairs[-1][1].smooth_gx_px,
                shared_pairs[-1][0].smooth_gy_px - shared_pairs[-1][1].smooth_gy_px,
            )
            if sep1 > sep0 + 8.0:
                pattern = "receding_diverging"
                is_adj_opp = True
                reasons.append("Objects start overlapping but diverge continuously across observed frames.")
            else:
                pattern = "opposing_head_on"
                reasons.append(
                    f"Opposing head-on converging vectors (angle {theta_deg:.1f} deg, projected clearance {proj_clearance_norm:.2f}x envelope)."
                )
        # Check if truly in the same corridor vs adjacent oncoming lane
        elif proj_clearance_norm >= 0.88 and max_iou < 0.05 and (min_dx / min_mean_w) >= 0.85:
            pattern = "parallel_opposing_lanes"
            is_adj_opp = True
            reasons.append(
                f"Opposing vehicles remain separated laterally across passing window (projected clearance {proj_clearance_norm:.2f}x envelope)."
            )
        else:
            pattern = "opposing_head_on"
            reasons.append(
                f"Opposing head-on converging vectors (angle {theta_deg:.1f} deg, projected clearance {proj_clearance_norm:.2f}x envelope)."
            )
    elif theta_deg is not None and theta_deg >= 48.0:
        pattern = "crossing_intersection"
        reasons.append(f"Intersecting crossing paths (convergence angle {theta_deg:.1f} deg).")
    else:
        pattern = "merging_converging"
        reasons.append(
            f"Oblique merging convergence (angle {theta_deg:.1f} deg)." if theta_deg is not None else "Converging oblique paths."
        )

    is_intersecting = (
        (not is_parallel_pass)
        and (not is_adj_opp)
        and (close_spd_px > 4.0 or (close_spd > 0.25 if prefer_world else False) or max_iou >= 0.15)
        and (proj_clearance_norm <= 1.25 or max_iou > 0.01)
    )

    # Physical footprint contact envelope: either genuine bbox IoU with small bottom-center separation, or tight footprint gap
    if min_center_m is not None:
        footprint_contact = min_center_m <= 1.85 or (max_iou >= 0.10 and min_center_m <= 2.4)
    else:
        footprint_contact = (
            (max_iou >= 0.12 and (min_dx / min_mean_w) <= 0.72 and (min_dy / min_mean_h) <= 0.75)
            or ((min_dx / min_mean_w) <= 0.42 and (min_dy / min_mean_h) <= 0.42)
        )

    # Subtype mapping
    if vru_involved and pattern in ("crossing_intersection", "merging_converging", "stationary_obstacle_approach", "rear_end_approach", "opposing_head_on"):
        subtype = "vru_vehicle_conflict"
    elif pattern == "rear_end_approach":
        subtype = "rear_end_collision"
    elif pattern == "opposing_head_on":
        subtype = "head_on_collision"
    elif pattern == "crossing_intersection":
        subtype = "side_impact_t_bone"
    elif pattern in ("overtaking_lane_change", "merging_converging"):
        subtype = "sideswipe_lane_change"
    elif pattern in ("parallel_same_direction", "parallel_opposing_lanes"):
        subtype = "close_passing_interaction"
    elif pattern == "stationary_obstacle_approach":
        subtype = "stationary_hazard_impact"
    else:
        subtype = "unclassified_interaction"

    return StageBGeometry(
        geometry_pattern=pattern,
        event_subtype=subtype,
        heading_convergence_deg=round(theta_deg, 1) if theta_deg is not None else None,
        relative_speed_px_s=round(rel_spd_px, 2),
        relative_speed_m_s=round(rel_spd, 2) if prefer_world else None,
        closing_speed_px_s=round(close_spd_px, 2),
        closing_speed_m_s=round(close_spd, 2) if prefer_world else None,
        min_center_sep_px=round(min_center_px, 2),
        min_center_sep_m=round(min_center_m, 2) if min_center_m is not None else None,
        max_bbox_iou=round(max_iou, 3),
        sep_norm_width=round(sep_norm_w, 3),
        sep_norm_height=round(sep_norm_h, 3),
        projected_min_clearance_norm=round(proj_clearance_norm, 3),
        lateral_overlap_ratio=round(lat_overlap_ratio, 3),
        is_parallel_pass=is_parallel_pass,
        is_adjacent_opposite_lane=is_adj_opp,
        is_intersecting_corridor=is_intersecting,
        has_physical_contact_envelope=footprint_contact,
        reasons=reasons,
    )


def analyze_stage_c_temporal(
    tr_a: EnrichedTrack,
    tr_b: EnrichedTrack,
    prof_a: TrackMotionProfile,
    prof_b: TrackMotionProfile,
    peak_t: float,
    min_sep_px: float,
    samples_by_frame: Optional[Dict[int, CameraMotionSample]],
    frame_scale: float = 1.0,
) -> StageCTemporal:
    """Inspects [-1.5s, +2.0s] temporal kinematics and background-compensated ROI motion impulse."""
    t0_all = max(tr_a.points[0].timestamp_sec, tr_b.points[0].timestamp_sec)
    t1_all = min(tr_a.points[-1].timestamp_sec, tr_b.points[-1].timestamp_sec)
    pre_win = max(0.0, peak_t - min(tr_a.points[0].timestamp_sec, tr_b.points[0].timestamp_sec))
    post_win = max(0.0, max(tr_a.points[-1].timestamp_sec, tr_b.points[-1].timestamp_sec) - peak_t)

    pre_avx, pre_avy, pre_spd_a, n_pre_a = _window_velocity(tr_a.points, peak_t, -1.4, -0.15, False)
    post_avx, post_avy, post_spd_a, n_post_a = _window_velocity(tr_a.points, peak_t, 0.25, 2.0, False)
    pre_bvx, pre_bvy, pre_spd_b, n_pre_b = _window_velocity(tr_b.points, peak_t, -1.4, -0.15, False)
    post_bvx, post_bvy, post_spd_b, n_post_b = _window_velocity(tr_b.points, peak_t, 0.25, 2.0, False)

    # Fall back to nearest available speed if window edge is tight
    if n_pre_a == 0:
        pre_spd_a = prof_a.median_speed_px_s
    if n_pre_b == 0:
        pre_spd_b = prof_b.median_speed_px_s

    sc = max(0.65, frame_scale)
    # Perspective-invariant moving floor: ~0.32 body-diagonals/sec cleanly preserves far-field
    # highway impacts (PUB-08: small ~75px boxes) while rejecting close-up slow queues (PUB-20/21: >180px boxes).
    min_pre_a = max(18.0 * sc, (0.55 if prof_a.object_class == "person" else 0.32) * prof_a.median_box_diag_px)
    min_pre_b = max(18.0 * sc, (0.55 if prof_b.object_class == "person" else 0.32) * prof_b.median_box_diag_px)
    drop_a = ((pre_spd_a - post_spd_a) / pre_spd_a) if (n_post_a > 0 and pre_spd_a >= 18.0 * sc) else 0.0
    drop_b = ((pre_spd_b - post_spd_b) / pre_spd_b) if (n_post_b > 0 and pre_spd_b >= 18.0 * sc) else 0.0

    defl_a = _angle_diff_deg(pre_avx, pre_avy, post_avx, post_avy) if (n_pre_a > 0 and n_post_a > 0) else None
    defl_b = _angle_diff_deg(pre_bvx, pre_bvy, post_bvx, post_bvy) if (n_pre_b > 0 and n_post_b > 0) else None
    defl_a_deg = defl_a or 0.0
    defl_b_deg = defl_b or 0.0

    # Check whether vehicles separate cleanly after peak_t
    pts_a_after = [p for p in tr_a.points if peak_t + 0.35 <= p.timestamp_sec <= peak_t + 1.8]
    pts_b_after = [p for p in tr_b.points if peak_t + 0.35 <= p.timestamp_sec <= peak_t + 1.8]
    mean_box_diag = max(30.0, 0.5 * (prof_a.median_box_diag_px + prof_b.median_box_diag_px))

    post_sep_delta_norm = 0.0
    if pts_a_after and pts_b_after:
        last_a = pts_a_after[-1]
        last_b = min(pts_b_after, key=lambda p: abs(p.timestamp_sec - last_a.timestamp_sec))
        if abs(last_b.timestamp_sec - last_a.timestamp_sec) <= 0.35:
            post_sep = math.hypot(last_a.smooth_gx_px - last_b.smooth_gx_px, last_a.smooth_gy_px - last_b.smooth_gy_px)
            post_sep_delta_norm = (post_sep - min_sep_px) / mean_box_diag

    # Abrupt deceleration across [-0.6s, +0.9s]
    def _has_abrupt_decel(pts: Sequence[KinematicPoint]) -> bool:
        for p in pts:
            if abs(p.timestamp_sec - peak_t) <= 0.9:
                if p.accel_m_s2 is not None and p.accel_m_s2 <= -2.8:
                    return True
                if p.accel_px_s2 is not None and p.accel_px_s2 <= -95.0 and (p.speed_px_s or 0.0) >= 22.0:
                    return True
        return False

    abrupt_decel = _has_abrupt_decel(tr_a.points) or _has_abrupt_decel(tr_b.points)
    evasive = bool(
        tr_a.evasive_maneuver_detected
        or tr_b.evasive_maneuver_detected
        or max(defl_a_deg, defl_b_deg) >= 26.0
        or abrupt_decel
    )

    # Localized compensated optical-flow energy impulse around peak ROI
    roi_impulse_ratio: Optional[float] = None
    roi_peak_energy: Optional[float] = None
    if samples_by_frame:
        pa_peak = min(tr_a.points, key=lambda p: abs(p.timestamp_sec - peak_t))
        pb_peak = min(tr_b.points, key=lambda p: abs(p.timestamp_sec - peak_t))
        roi_norm = (
            max(0.0, min(pa_peak.x_norm, pb_peak.x_norm) - 0.02),
            max(0.0, min(pa_peak.y_norm, pb_peak.y_norm) - 0.02),
            min(1.0, max(pa_peak.x_norm + pa_peak.w_norm, pb_peak.x_norm + pb_peak.w_norm) + 0.02),
            min(1.0, max(pa_peak.y_norm + pa_peak.h_norm, pb_peak.y_norm + pb_peak.h_norm) + 0.02),
        )
        pre_frames = sorted(
            {p.frame_number for p in tr_a.points + tr_b.points if peak_t - 1.2 <= p.timestamp_sec < peak_t - 0.15}
        )
        peak_frames = sorted(
            {p.frame_number for p in tr_a.points + tr_b.points if peak_t - 0.15 <= p.timestamp_sec <= peak_t + 0.45}
        )
        e_pre = query_roi_motion_energy(samples_by_frame, pre_frames, roi_norm)
        e_peak = query_roi_motion_energy(samples_by_frame, peak_frames, roi_norm)
        roi_peak_energy = e_peak
        if e_pre is not None and e_peak is not None:
            roi_impulse_ratio = round(e_peak / max(2.5, e_pre), 2)

    # Strong disruption without requiring complete stop:
    # Require perspective-normalized pre-impact motion so distant fast cars qualify
    # while close-up slow queue crawling / pedestrian stops do not masquerade as crashes.
    strong_speed_collapse = (
        (not prof_a.is_quasi_stationary and pre_spd_a >= min_pre_a and drop_a >= 0.45 and post_spd_a < 0.55 * pre_spd_a)
        or (not prof_b.is_quasi_stationary and pre_spd_b >= min_pre_b and drop_b >= 0.45 and post_spd_b < 0.55 * pre_spd_b)
    )
    rolling_deflection_disruption = (
        (pre_spd_a >= 0.28 * prof_a.median_box_diag_px and pre_spd_a >= 18.0 * sc and defl_a_deg >= 28.0 and (drop_a >= 0.24 or abrupt_decel))
        or (pre_spd_b >= 0.28 * prof_b.median_box_diag_px and pre_spd_b >= 18.0 * sc and defl_b_deg >= 28.0 and (drop_b >= 0.24 or abrupt_decel))
    )
    post_linger = abs(post_sep_delta_norm) < 0.25 and (
        (pre_spd_a >= min_pre_a and drop_a >= 0.30)
        or (pre_spd_b >= min_pre_b and drop_b >= 0.30)
    )
    # If one participant strongly accelerated away while ROI shows no turbulence spike, it's a pass-by, not collision
    one_accelerated_past = (drop_a <= -0.45 or drop_b <= -0.45) and (roi_impulse_ratio is None or roi_impulse_ratio < 1.65) and (max(drop_a, drop_b) < 0.55)

    post_disruption = bool(
        (not one_accelerated_past)
        and (
            strong_speed_collapse
            or rolling_deflection_disruption
            or (abrupt_decel and post_linger)
        )
    )

    reasons: List[str] = []
    if post_win < 0.35 or (n_post_a == 0 and n_post_b == 0):
        post_behavior = "truncated_or_occluded"
        reasons.append(f"Post-interaction track window is short ({post_win:.2f}s); post-impact outcome is incomplete.")
    elif post_disruption:
        post_behavior = "abrupt_disruption"
        if strong_speed_collapse:
            reasons.append(
                f"Post-interaction speed dropped sharply (Track A drop {max(0.0, drop_a)*100:.0f}%, Track B drop {max(0.0, drop_b)*100:.0f}%)."
            )
        if rolling_deflection_disruption:
            reasons.append(
                f"Sustained post-contact trajectory deflection detected (A: {defl_a_deg:.1f} deg, B: {defl_b_deg:.1f} deg)."
            )
        if post_linger:
            reasons.append("Tracks lingered near interaction point after speed reduction instead of clearing smoothly.")
    elif evasive and post_sep_delta_norm >= 0.15:
        post_behavior = "evasive_avoidance"
        reasons.append("Evasive braking or steering detected with subsequent safe path separation.")
    elif (
        max(drop_a, drop_b) < 0.26
        and max(defl_a_deg, defl_b_deg) < 22.0
        and not abrupt_decel
        and post_sep_delta_norm >= 0.18
    ):
        post_behavior = "smooth_continuation"
        reasons.append(
            f"Both objects continued smoothly past interaction (+{post_sep_delta_norm:.2f}x box separation post-peak without braking or deflection)."
        )
    else:
        post_behavior = "evasive_avoidance" if evasive else "smooth_continuation"
        reasons.append("No major post-interaction collapse or spin observed.")

    if roi_impulse_ratio is not None:
        reasons.append(f"Compensated ROI motion impulse ratio: {roi_impulse_ratio:.2f}x (peak energy {roi_peak_energy:.1f}).")

    _ = (t0_all, t1_all)  # keep bounds clear for debugging
    return StageCTemporal(
        pre_window_s=round(pre_win, 2),
        post_window_s=round(post_win, 2),
        post_behavior=post_behavior,
        pre_speed_a_px_s=round(pre_spd_a, 2),
        post_speed_a_px_s=round(post_spd_a, 2),
        pre_speed_b_px_s=round(pre_spd_b, 2),
        post_speed_b_px_s=round(post_spd_b, 2),
        speed_drop_ratio_a=round(drop_a, 3),
        speed_drop_ratio_b=round(drop_b, 3),
        heading_deflection_a_deg=round(defl_a_deg, 1),
        heading_deflection_b_deg=round(defl_b_deg, 1),
        post_separation_delta_norm=round(post_sep_delta_norm, 3),
        roi_impulse_ratio=roi_impulse_ratio,
        roi_peak_energy=roi_peak_energy,
        abrupt_deceleration=abrupt_decel,
        evasive_maneuver=evasive,
        post_impact_disruption=post_disruption,
        reasons=reasons,
    )


def fuse_stage_d_evidence(
    stability: StageAStability,
    geometry: StageBGeometry,
    temporal: StageCTemporal,
    ttc_s: Optional[float],
    pet_s: Optional[float],
    pair_confidence: float,
    camera_summary: Optional[CameraMotionSummary],
    is_calibrated: bool,
) -> VerificationVerdict:
    """Fuses Stage A/B/C evidence into calibrated verification status & human-readable reasons."""
    fusion_reasons: List[str] = []
    suppression_reasons: List[str] = []
    assumptions: List[str] = []

    if not is_calibrated:
        assumptions.append("Uncalibrated image-space video: distances and speeds are normalized by box scale, not real meters.")
    if camera_summary and camera_summary.is_moving_camera:
        assumptions.append(
            f"Camera motion regime '{camera_summary.regime}' detected; global background optical-flow compensation applied."
        )

    # Hard suppression gates for non-conflict benign visual overlaps
    if geometry.is_parallel_pass and temporal.post_behavior == "smooth_continuation":
        suppression_reasons.append(
            "Parallel same-lane/adjacent-lane overtake with smooth continuation and no post-pass braking or deflection."
        )
        return VerificationVerdict(
            keep_as_event=False,
            verification_status="NORMAL TRAFFIC",
            interaction_tier="Normal traffic",
            event_subtype=geometry.event_subtype,
            conflict_type="Parallel passing / overtake",
            severity="low",
            evidence_score=0.14,
            confidence=round(pair_confidence * 0.85, 3),
            evidence_quality="moderate" if is_calibrated else "low",
            fusion_reasons=[],
            suppression_reasons=suppression_reasons,
            assumptions=assumptions,
            stability=stability,
            geometry=geometry,
            temporal=temporal,
        )

    if geometry.is_adjacent_opposite_lane and temporal.post_behavior == "smooth_continuation":
        suppression_reasons.append(
            "Opposing traffic in adjacent lane cleared smoothly with safe lateral offset."
        )
        return VerificationVerdict(
            keep_as_event=False,
            verification_status="NORMAL TRAFFIC",
            interaction_tier="Normal traffic",
            event_subtype=geometry.event_subtype,
            conflict_type="Adjacent oncoming flow",
            severity="low",
            evidence_score=0.12,
            confidence=round(pair_confidence * 0.85, 3),
            evidence_quality="moderate" if is_calibrated else "low",
            fusion_reasons=[],
            suppression_reasons=suppression_reasons,
            assumptions=assumptions,
            stability=stability,
            geometry=geometry,
            temporal=temporal,
        )

    # Weighted multi-cue evidence score in [0..1]
    score = 0.0

    # 1. Trajectory convergence / intersecting corridor (up to 0.28)
    if geometry.is_intersecting_corridor:
        score += 0.16
        fusion_reasons.append(f"Intersecting corridor geometry ({geometry.geometry_pattern}).")
    if ttc_s is not None:
        if ttc_s <= 1.2:
            score += 0.14
            fusion_reasons.append(f"Critical projected TTC ({ttc_s:.2f}s).")
        elif ttc_s <= 2.4:
            score += 0.09
            fusion_reasons.append(f"Low projected TTC ({ttc_s:.2f}s).")
        elif ttc_s <= 3.8:
            score += 0.04
    if pet_s is not None and pet_s <= 1.5 and geometry.geometry_pattern not in ("rear_end_approach", "overtaking_lane_change", "parallel_same_direction"):
        score += 0.08
        fusion_reasons.append(f"Tight crossing PET ({pet_s:.2f}s).")

    # 2. Physical contact / footprint clearance (up to 0.24 — NEVER sufficient alone!)
    if geometry.has_physical_contact_envelope:
        score += 0.22 if geometry.max_bbox_iou >= 0.12 else 0.16
        fusion_reasons.append(
            f"Close physical footprint convergence (IoU {geometry.max_bbox_iou:.2f}, lateral clearance {geometry.sep_norm_width:.2f}x width)."
        )
    elif geometry.projected_min_clearance_norm <= 0.75:
        score += 0.10

    # Guard against occlusion-induced bottom-edge speed-drop artifacts in same-direction passing
    same_dir_occlusion_artifact = (
        stability.occlusion_suspected
        and geometry.geometry_pattern in ("rear_end_approach", "overtaking_lane_change", "parallel_same_direction")
        and max(temporal.heading_deflection_a_deg, temporal.heading_deflection_b_deg) < 18.0
        and (temporal.roi_impulse_ratio is None or temporal.roi_impulse_ratio < 1.55)
        and (temporal.speed_drop_ratio_a < -0.15 or temporal.speed_drop_ratio_b < -0.15)
    )

    # 3. Pre/During/Post kinematic evidence (up to 0.36)
    if temporal.post_impact_disruption and not same_dir_occlusion_artifact:
        score += 0.30
        fusion_reasons.extend(temporal.reasons[:2])
    elif same_dir_occlusion_artifact:
        score -= 0.14
        suppression_reasons.append("Speed asymmetry during same-direction box occlusion matches passing foreshortening, not collision.")
    elif temporal.abrupt_deceleration or temporal.evasive_maneuver:
        score += 0.16
        fusion_reasons.append("Abrupt deceleration or evasive steering maneuver observed.")
    elif temporal.post_behavior == "smooth_continuation":
        # Smooth continuation without braking/spin prevents collision escalation,
        # while still preserving tight crossing near-misses (low TTC + low PET).
        if not (ttc_s is not None and ttc_s <= 1.8 and (pet_s is not None and pet_s <= 1.8)):
            score -= 0.10
        suppression_reasons.append("Smooth post-overlap continuation weighs against physical collision.")

    # 4. Compensated ROI motion anomaly (up to 0.08)
    if temporal.roi_impulse_ratio is not None and temporal.roi_impulse_ratio >= 1.75:
        score += 0.08
        fusion_reasons.append(f"Background-compensated ROI flow impulse spiked ({temporal.roi_impulse_ratio:.2f}x baseline).")

    # 5. Track stability / moving-camera discounts
    if stability.id_switch_suspected:
        score -= 0.24
        suppression_reasons.append("Track ID-switch risk lowers certainty.")
    elif stability.occlusion_suspected:
        score -= 0.12
        suppression_reasons.append("Partial occlusion / box-merge artifact suspected.")
    if stability.tiny_box_noise:
        score -= 0.14
        suppression_reasons.append("Small distant boxes (<26 px height) increase quantization noise.")
    if camera_summary and camera_summary.regime == "moving_dashcam" and not is_calibrated:
        score -= 0.08

    score = round(max(0.0, min(1.0, score)), 3)

    # Decision policy across the 6 standardized Verification States
    is_uncal_dashcam = bool(
        camera_summary and camera_summary.is_moving_camera and not is_calibrated
    )
    dashcam_strong_corroboration = (
        not is_uncal_dashcam
        or (
            geometry.max_bbox_iou >= 0.18
            and stability.stability_score >= 0.78
            and max(temporal.heading_deflection_a_deg, temporal.heading_deflection_b_deg) >= 30.0
            and (temporal.roi_impulse_ratio is not None and temporal.roi_impulse_ratio >= 2.4)
            and max(temporal.speed_drop_ratio_a, temporal.speed_drop_ratio_b) >= 0.55
            and min(temporal.speed_drop_ratio_a, temporal.speed_drop_ratio_b) >= -0.25
        )
    )
    # In dense slow VRU-vehicle queues without ROI impact spike or large deflection, downgrade from accident to near-miss
    low_energy_vru_crawl = (
        geometry.event_subtype == "vru_vehicle_conflict"
        and max(temporal.heading_deflection_a_deg, temporal.heading_deflection_b_deg) < 25.0
        and (temporal.roi_impulse_ratio is None or temporal.roi_impulse_ratio < 1.65)
        and geometry.relative_speed_px_s < 85.0
    )
    has_strong_contact_and_disruption = (
        geometry.is_intersecting_corridor
        and geometry.has_physical_contact_envelope
        and temporal.post_impact_disruption
        and not same_dir_occlusion_artifact
        and not low_energy_vru_crawl
    )

    if stability.id_switch_suspected and score < 0.62:
        status = "UNCERTAIN EVENT"
        tier = "Uncertain event"
        severity = "low"
        keep = True
    elif (
        has_strong_contact_and_disruption
        and dashcam_strong_corroboration
        and not stability.id_switch_suspected
        and not stability.tiny_box_noise
        and temporal.post_window_s >= 0.35
        and score >= 0.68
    ):
        status = "ACCIDENT CANDIDATE"
        tier = "Accident candidate"
        severity = "critical"
        keep = True
    elif (
        geometry.is_intersecting_corridor
        and geometry.has_physical_contact_envelope
        and not same_dir_occlusion_artifact
        and not low_energy_vru_crawl
        and dashcam_strong_corroboration
        and (
            temporal.post_impact_disruption
            or (
                temporal.post_behavior == "truncated_or_occluded"
                and (temporal.roi_impulse_ratio is None or temporal.roi_impulse_ratio >= 1.25)
                and (ttc_s is not None and ttc_s <= 1.2 or geometry.max_bbox_iou >= 0.18)
            )
        )
        and score >= 0.50
    ):
        status = "POSSIBLE COLLISION"
        tier = "Possible collision"
        severity = "critical" if score >= 0.62 else "high"
        keep = True
    elif (
        geometry.is_intersecting_corridor
        and (
            (ttc_s is not None and ttc_s <= 2.6)
            or (pet_s is not None and pet_s <= 2.0)
            or temporal.evasive_maneuver
        )
        and score >= 0.34
    ):
        status = "NEAR MISS"
        tier = "Near miss"
        severity = "high" if (ttc_s is not None and ttc_s <= 1.5) or temporal.abrupt_deceleration else "moderate"
        keep = True
    elif geometry.is_parallel_pass and (geometry.sep_norm_width < 0.85 or (ttc_s is not None and ttc_s <= 3.0)) and (
        temporal.evasive_maneuver or geometry.max_bbox_iou >= 0.08
    ):
        status = "CLOSE INTERACTION"
        tier = "Close interaction"
        severity = "moderate" if temporal.evasive_maneuver else "low"
        keep = True
    elif (temporal.post_behavior == "truncated_or_occluded" and geometry.has_physical_contact_envelope and score >= 0.30) or (
        stability.occlusion_suspected and geometry.has_physical_contact_envelope and score >= 0.28
    ):
        status = "UNCERTAIN EVENT"
        tier = "Uncertain event"
        severity = "moderate"
        keep = True
    elif geometry.is_intersecting_corridor and score >= 0.24 and not (
        temporal.post_behavior == "smooth_continuation" and (ttc_s is None or ttc_s > 2.8) and (pet_s is None or pet_s > 2.2)
    ):
        status = "CLOSE INTERACTION"
        tier = "Close interaction"
        severity = "low"
        keep = True
    else:
        status = "NORMAL TRAFFIC"
        tier = "Normal traffic"
        severity = "low"
        keep = False
        suppression_reasons.append("Interaction stayed within normal clearance / continuation thresholds.")

    # Compute conflict_type label cleanly aligned with ROADSHADOW domain types
    cls_pair = {geometry.event_subtype}
    _ = cls_pair
    if status in ("ACCIDENT CANDIDATE", "POSSIBLE COLLISION"):
        subtype_titles = {
            "rear_end_collision": "Rear-end collision candidate",
            "side_impact_t_bone": "Side-impact intersection collision candidate",
            "head_on_collision": "Head-on collision candidate",
            "sideswipe_lane_change": "Sideswipe / lane-change collision candidate",
            "vru_vehicle_conflict": "VRU-vehicle collision candidate",
            "stationary_hazard_impact": "Stationary obstacle impact candidate",
        }
        conflict_type = subtype_titles.get(geometry.event_subtype, "Possible collision")
    elif status == "NEAR MISS":
        if geometry.event_subtype == "vru_vehicle_conflict":
            conflict_type = "Pedestrian versus vehicle"
        elif geometry.event_subtype == "sideswipe_lane_change":
            conflict_type = "Abrupt lane-change near-miss"
        elif geometry.event_subtype == "head_on_collision":
            conflict_type = "Wrong-way / head-on near-miss"
        elif geometry.event_subtype == "side_impact_t_bone":
            conflict_type = "Crossing intersection near-miss"
        else:
            conflict_type = "Rear-end near-miss" if geometry.event_subtype == "rear_end_collision" else "Close vehicle interaction"
    elif status == "CLOSE INTERACTION":
        conflict_type = "Close passing / tight clearance"
    elif status == "UNCERTAIN EVENT":
        conflict_type = "Uncertain occlusion / disrupted interaction"
    else:
        conflict_type = "Normal traffic"

    if is_calibrated and stability.stability_score >= 0.78 and not (camera_summary and camera_summary.is_moving_camera):
        ev_qual = "high"
    elif stability.stability_score >= 0.55 and not stability.tiny_box_noise:
        ev_qual = "moderate"
    else:
        ev_qual = "low"

    calibrated_conf = round(
        max(0.15, min(0.96, pair_confidence * (0.55 + 0.45 * stability.stability_score))),
        3,
    )

    return VerificationVerdict(
        keep_as_event=keep,
        verification_status=status,
        interaction_tier=tier,
        event_subtype=geometry.event_subtype,
        conflict_type=conflict_type,
        severity=severity,
        evidence_score=score,
        confidence=calibrated_conf,
        evidence_quality=ev_qual,
        fusion_reasons=fusion_reasons,
        suppression_reasons=suppression_reasons,
        assumptions=assumptions,
        stability=stability,
        geometry=geometry,
        temporal=temporal,
    )


def verify_pair_candidate(
    tr_a: EnrichedTrack,
    tr_b: EnrichedTrack,
    prof_a: TrackMotionProfile,
    prof_b: TrackMotionProfile,
    shared_pairs: Sequence[Tuple[KinematicPoint, KinematicPoint]],
    peak_pa: KinematicPoint,
    peak_pb: KinematicPoint,
    min_sep_px: float,
    ttc_s: Optional[float],
    pet_s: Optional[float],
    all_tracks: Dict[str, EnrichedTrack],
    calibrator,
    samples_by_frame: Optional[Dict[int, CameraMotionSample]],
    camera_summary: Optional[CameraMotionSummary],
    frame_scale: float = 1.0,
) -> VerificationVerdict:
    """Executes Stage A -> B -> C -> D verification on a pair interaction candidate."""
    peak_frame = int(round(0.5 * (peak_pa.frame_number + peak_pb.frame_number)))
    peak_t = 0.5 * (peak_pa.timestamp_sec + peak_pb.timestamp_sec)
    pair_conf = max(0.2, min(0.98, 0.5 * (tr_a.avg_confidence + tr_b.avg_confidence)))

    stage_a = assess_stage_a_stability(
        tr_a=tr_a,
        tr_b=tr_b,
        prof_a=prof_a,
        prof_b=prof_b,
        peak_frame=peak_frame,
        all_tracks=all_tracks,
        frame_scale=frame_scale,
    )
    stage_b = analyze_stage_b_geometry(
        pa=peak_pa,
        pb=peak_pb,
        tr_a=tr_a,
        tr_b=tr_b,
        prof_a=prof_a,
        prof_b=prof_b,
        shared_pairs=shared_pairs,
        calibrator=calibrator,
        frame_scale=frame_scale,
    )
    stage_c = analyze_stage_c_temporal(
        tr_a=tr_a,
        tr_b=tr_b,
        prof_a=prof_a,
        prof_b=prof_b,
        peak_t=peak_t,
        min_sep_px=min_sep_px,
        samples_by_frame=samples_by_frame,
        frame_scale=frame_scale,
    )
    return fuse_stage_d_evidence(
        stability=stage_a,
        geometry=stage_b,
        temporal=stage_c,
        ttc_s=ttc_s,
        pet_s=pet_s,
        pair_confidence=pair_conf,
        camera_summary=camera_summary,
        is_calibrated=bool(calibrator.is_calibrated),
    )


def detect_single_vehicle_incidents(
    enriched_tracks: Dict[str, EnrichedTrack],
    profiles: Dict[str, TrackMotionProfile],
    frame_width: int,
    frame_height: int,
    samples_by_frame: Optional[Dict[int, CameraMotionSample]] = None,
    camera_summary: Optional[CameraMotionSummary] = None,
    frame_scale: float = 1.0,
) -> List[Dict[str, object]]:
    """Detects visually supported single-vehicle crash/rollover/spin-out anomalies.

    Guards against false positives from red lights or traffic queues by verifying whether
    neighboring tracks in the scene also stopped simultaneously.
    """
    incidents: List[Dict[str, object]] = []
    if not enriched_tracks:
        return incidents

    sc = max(0.65, frame_scale)
    for tid, tr in enriched_tracks.items():
        if tr.object_class not in MOTORIZED_CLASSES:
            continue
        prof = profiles.get(tid)
        pts = tr.points
        if prof is None or prof.is_quasi_stationary or len(pts) < 12:
            continue
        if prof.median_box_h_px < (26.0 * sc):
            continue

        # Look for peak deceleration / aspect-ratio flip on an actively moving vehicle
        best_idx: Optional[int] = None
        best_decel = 0.0
        for idx, pt in enumerate(pts):
            if idx < 4 or idx > len(pts) - 4:
                continue
            decel_metric = -(
                pt.accel_m_s2
                if pt.accel_m_s2 is not None
                else ((pt.accel_px_s2 or 0.0) / 40.0)
            )
            if decel_metric > best_decel:
                best_decel = decel_metric
                best_idx = idx

        if best_idx is None:
            continue

        peak_pt = pts[best_idx]
        t_peak = peak_pt.timestamp_sec
        pre_vx, pre_vy, pre_spd, n_pre = _window_velocity(pts, t_peak, -1.3, -0.2, False)
        post_vx, post_vy, post_spd, n_post = _window_velocity(pts, t_peak, 0.25, 1.8, False)
        if n_pre < 2 or n_post < 2 or pre_spd < (65.0 * sc):
            continue

        drop = (pre_spd - post_spd) / max(1e-6, pre_spd)
        defl = _angle_diff_deg(pre_vx, pre_vy, post_vx, post_vy) or 0.0

        # Check aspect ratio inversion (possible rollover / violent spin)
        pre_ratios = [p.w_px / max(1.0, p.h_px) for p in pts[max(0, best_idx - 5) : best_idx]]
        post_ratios = [p.w_px / max(1.0, p.h_px) for p in pts[best_idx : min(len(pts), best_idx + 6)]]
        ar_pre = _percentile(pre_ratios, 50.0) if pre_ratios else 1.0
        ar_post = _percentile(post_ratios, 50.0) if post_ratios else 1.0
        ar_shift = abs(ar_post - ar_pre) / max(0.3, ar_pre)

        is_abrupt_halt = drop >= 0.72 and best_decel >= 3.0 and (defl >= 28.0 or ar_shift >= 0.45)
        if not is_abrupt_halt:
            continue

        # Queue / signal guard: if >= 2 other motorized tracks also slowed >= 45% around t_peak, it's a signal/queue!
        concurrent_slowdowns = 0
        for other_id, other_tr in enriched_tracks.items():
            if other_id == tid or other_tr.object_class not in MOTORIZED_CLASSES:
                continue
            _, _, o_pre, o_n1 = _window_velocity(other_tr.points, t_peak, -1.3, -0.2, False)
            _, _, o_post, o_n2 = _window_velocity(other_tr.points, t_peak, 0.25, 1.8, False)
            if o_n1 >= 2 and o_n2 >= 2 and o_pre >= 45.0 and ((o_pre - o_post) / o_pre) >= 0.45:
                concurrent_slowdowns += 1
        if concurrent_slowdowns >= 2:
            continue

        # Ignore vehicles braking smoothly near the very edge (exiting frame)
        margin_x = 0.04 * frame_width
        margin_y = 0.04 * frame_height
        if (
            peak_pt.smooth_gx_px < margin_x
            or peak_pt.smooth_gx_px > frame_width - margin_x
            or peak_pt.smooth_gy_px < margin_y
            or peak_pt.smooth_gy_px > frame_height - margin_y
        ):
            continue

        # Optional ROI flow spike corroboration
        roi_ratio = None
        if samples_by_frame:
            roi = (
                max(0.0, peak_pt.x_norm - 0.03),
                max(0.0, peak_pt.y_norm - 0.03),
                min(1.0, peak_pt.x_norm + peak_pt.w_norm + 0.03),
                min(1.0, peak_pt.y_norm + peak_pt.h_norm + 0.03),
            )
            e_pre = query_roi_motion_energy(
                samples_by_frame,
                [p.frame_number for p in pts if t_peak - 1.2 <= p.timestamp_sec < t_peak - 0.15],
                roi,
            )
            e_pk = query_roi_motion_energy(
                samples_by_frame,
                [p.frame_number for p in pts if t_peak - 0.15 <= p.timestamp_sec <= t_peak + 0.45],
                roi,
            )
            if e_pre is not None and e_pk is not None:
                roi_ratio = round(e_pk / max(2.5, e_pre), 2)

        subtype = "rollover_suspected" if ar_shift >= 0.55 else "single_vehicle_incident"
        status = "POSSIBLE COLLISION" if (drop >= 0.80 and (defl >= 35.0 or ar_shift >= 0.55) and not (camera_summary and camera_summary.is_moving_camera)) else "UNCERTAIN EVENT"
        incidents.append(
            {
                "track_id": tid,
                "object_class": tr.object_class,
                "timestamp": round(t_peak, 2),
                "frame_number": peak_pt.frame_number,
                "verification_status": status,
                "event_subtype": subtype,
                "location_xy": (round(peak_pt.smooth_gx_px, 1), round(peak_pt.smooth_gy_px, 1)),
                "location_xy_norm": (
                    round(peak_pt.smooth_gx_px / max(1, frame_width), 4),
                    round(peak_pt.smooth_gy_px / max(1, frame_height), 4),
                ),
                "confidence": round(min(0.86, tr.avg_confidence * 0.9), 3),
                "speed_drop_ratio": round(drop, 3),
                "heading_deflection_deg": round(defl, 1),
                "aspect_ratio_shift": round(ar_shift, 2),
                "roi_impulse_ratio": roi_ratio,
                "explanation": (
                    f"Single-{tr.object_class} {tid} experienced an isolated {drop*100:.0f}% speed collapse "
                    f"with {defl:.1f} deg heading deflection at T={t_peak:.2f}s without surrounding traffic-queue braking"
                    + (f" and {ar_shift*100:.0f}% bounding-box aspect distortion." if ar_shift >= 0.45 else ".")
                ),
            }
        )

    return incidents
