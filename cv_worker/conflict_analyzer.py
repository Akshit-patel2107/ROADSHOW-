"""Real near-miss and traffic conflict analysis engine (TTC, PET, convergence, severity)."""

from __future__ import annotations

import math
from typing import Dict, List, Optional, Tuple

from calibration import GroundPlaneCalibrator
from collision_verifier import (
    TrackMotionProfile,
    VerificationVerdict,
    _bbox_iou,
    build_track_motion_profiles,
    detect_single_vehicle_incidents,
    verify_pair_candidate,
)
from config import HEAVY_CLASSES, MOTORIZED_CLASSES, VULNERABLE_CLASSES, settings
from motion_analyzer import CameraMotionSample, CameraMotionSummary
from schemas import (
    CvConflictEvidenceSchema,
    CvConflictRecordSchema,
    CvTrafficIntervalSchema,
    CvUnusualActivitySchema,
)
from trajectory import EnrichedTrack, KinematicPoint
from utils import safe_float


def _angle_between_deg(v1: Tuple[float, float], v2: Tuple[float, float]) -> Optional[float]:
    m1 = math.hypot(v1[0], v1[1])
    m2 = math.hypot(v2[0], v2[1])
    if m1 < 1e-4 or m2 < 1e-4:
        return None
    dot = max(-1.0, min(1.0, (v1[0] * v2[0] + v1[1] * v2[1]) / (m1 * m2)))
    return math.degrees(math.acos(dot))


def _classify_conflict_type(
    class_a: str,
    class_b: str,
    convergence_deg: float,
    abrupt_decel: bool,
) -> str:
    pair = {class_a, class_b}
    if "person" in pair:
        return "Pedestrian versus vehicle"
    if ("motorcycle" in pair or "scooter" in pair) and (
        "car" in pair or "auto_rickshaw" in pair
    ) and 40.0 <= convergence_deg <= 140.0:
        return "Motorcycle versus turning car"
    if convergence_deg >= 145.0:
        return "Wrong-direction movement"
    if abrupt_decel and convergence_deg < 30.0:
        return "Sudden braking"
    if 20.0 <= convergence_deg < 55.0:
        return "Unsafe merging"
    if 55.0 <= convergence_deg <= 135.0:
        return "Crossing conflict"
    return "Vehicle intersection conflict"


def _compute_valid_ttc(
    dx: float,
    dy: float,
    rvx: float,
    rvy: float,
    min_closing_speed: float,
    max_ttc_s: float,
    max_miss_dist: float,
) -> Tuple[Optional[float], float, float]:
    """
    Calculate projected Time-to-Collision (TTC) along relative motion vector.
    Returns (ttc_or_None, closing_rate, rel_speed).
    Rejects zero relative speed, receding objects, wide-miss parallel passes, and non-finite / > max_ttc_s values.
    """
    sep = math.hypot(dx, dy)
    rel_speed = math.hypot(rvx, rvy)
    if not (math.isfinite(sep) and math.isfinite(rel_speed)) or rel_speed < min_closing_speed:
        return None, 0.0, rel_speed

    if sep <= 1e-3:
        return None, rel_speed, rel_speed

    # Closing rate: positive when B is moving toward A
    closing_rate = -((dx * rvx + dy * rvy) / sep)
    if not math.isfinite(closing_rate) or closing_rate <= min_closing_speed * 0.45:
        return None, max(0.0, closing_rate), rel_speed

    # Linear closest-approach time: t* = -(r . v) / |v|^2
    rel_speed_sq = rvx * rvx + rvy * rvy
    if rel_speed_sq <= 1e-6:
        return None, closing_rate, rel_speed

    t_cpa = -((dx * rvx + dy * rvy) / rel_speed_sq)
    if not math.isfinite(t_cpa) or t_cpa <= 0.0:
        return None, closing_rate, rel_speed

    # Projected miss distance at closest approach — reject wide parallel passes
    miss_x = dx + rvx * t_cpa
    miss_y = dy + rvy * t_cpa
    miss_dist = math.hypot(miss_x, miss_y)
    if not math.isfinite(miss_dist) or miss_dist > max_miss_dist:
        return None, closing_rate, rel_speed

    ttc = t_cpa
    if not math.isfinite(ttc) or ttc <= 0.0 or ttc > max_ttc_s:
        return None, closing_rate, rel_speed

    return round(max(0.05, ttc), 2), closing_rate, rel_speed


def _compute_valid_pet(
    track_a: EnrichedTrack,
    track_b: EnrichedTrack,
    use_calibrated: bool,
    encroachment_radius_px: float,
    encroachment_radius_m: float,
    max_pet_s: float,
) -> Optional[float]:
    """
    Compute Post-Encroachment Time (PET) between two trajectories that occupy a shared
    spatial conflict zone at DISTINCT times (arrival of second user minus departure of first user).
    Never classifies static proximity without temporal separation as PET.
    """
    if len(track_a.points) < 3 or len(track_b.points) < 3:
        return None

    radius = encroachment_radius_m if use_calibrated else encroachment_radius_px
    # Find spatial overlap samples where tracks pass through the same conflict region
    a_entries: List[float] = []
    b_entries: List[float] = []

    for pa in track_a.points:
        for pb in track_b.points:
            if use_calibrated:
                if (
                    pa.world_x_m is None
                    or pa.world_y_m is None
                    or pb.world_x_m is None
                    or pb.world_y_m is None
                ):
                    continue
                dist = math.hypot(pb.world_x_m - pa.world_x_m, pb.world_y_m - pa.world_y_m)
            else:
                dist = math.hypot(pb.smooth_gx_px - pa.smooth_gx_px, pb.smooth_gy_px - pa.smooth_gy_px)

            if dist <= radius:
                a_entries.append(pa.timestamp_sec)
                b_entries.append(pb.timestamp_sec)

    if not a_entries or not b_entries:
        return None

    # First-to-leave vs second-to-enter across the shared conflict zone
    a_min, a_max = min(a_entries), max(a_entries)
    b_min, b_max = min(b_entries), max(b_entries)

    if a_max < b_min:
        pet = b_min - a_max
    elif b_max < a_min:
        pet = a_min - b_max
    else:
        # Overlapping occupancy intervals: compute minimum positive non-zero separation at closest zone points
        diffs = [abs(tb - ta) for ta, tb in zip(a_entries, b_entries) if abs(tb - ta) >= 0.08]
        if not diffs:
            return None
        pet = min(diffs)

    if not math.isfinite(pet) or pet < 0.08 or pet > max_pet_s:
        return None
    return round(pet, 2)


def _score_severity_and_risk(
    ttc: Optional[float],
    pet: Optional[float],
    min_sep_px: float,
    min_sep_m: Optional[float],
    rel_speed_px: float,
    rel_speed_m: Optional[float],
    convergence_deg: float,
    class_a: str,
    class_b: str,
    evasive: bool,
    abrupt_decel: bool,
    wrong_way: bool,
    avg_conf: float,
    use_calibrated: bool,
) -> Tuple[str, float, str]:
    """Compute multi-signal severity ('low'|'moderate'|'high'|'critical'), 0-100 risk score, and quality."""
    weighted: List[Tuple[float, float]] = []

    if ttc is not None:
        if ttc <= 1.0:
            s_ttc = 95.0
        elif ttc <= 1.8:
            s_ttc = 80.0
        elif ttc <= 2.8:
            s_ttc = 60.0
        elif ttc <= 4.0:
            s_ttc = 38.0
        else:
            s_ttc = 18.0
        weighted.append((0.32, s_ttc))

    if pet is not None:
        if pet <= 1.0:
            s_pet = 92.0
        elif pet <= 1.8:
            s_pet = 76.0
        elif pet <= 3.0:
            s_pet = 52.0
        else:
            s_pet = 26.0
        weighted.append((0.16, s_pet))

    if use_calibrated and min_sep_m is not None:
        if min_sep_m <= 1.2:
            s_sep = 92.0
        elif min_sep_m <= 2.2:
            s_sep = 74.0
        elif min_sep_m <= 3.5:
            s_sep = 48.0
        else:
            s_sep = 22.0
    else:
        if min_sep_px <= 30.0:
            s_sep = 90.0
        elif min_sep_px <= 60.0:
            s_sep = 72.0
        elif min_sep_px <= 100.0:
            s_sep = 48.0
        else:
            s_sep = 22.0
    weighted.append((0.20, s_sep))

    if use_calibrated and rel_speed_m is not None:
        if rel_speed_m >= 10.0:
            s_spd = 90.0
        elif rel_speed_m >= 6.0:
            s_spd = 70.0
        elif rel_speed_m >= 3.0:
            s_spd = 46.0
        else:
            s_spd = 24.0
    else:
        if rel_speed_px >= 220.0:
            s_spd = 90.0
        elif rel_speed_px >= 140.0:
            s_spd = 70.0
        elif rel_speed_px >= 75.0:
            s_spd = 46.0
        else:
            s_spd = 24.0
    weighted.append((0.12, s_spd))

    if 55.0 <= convergence_deg <= 135.0:
        s_conv = 88.0
    elif convergence_deg > 135.0:
        s_conv = 94.0
    elif convergence_deg >= 25.0:
        s_conv = 60.0
    else:
        s_conv = 26.0
    weighted.append((0.10, s_conv))

    pair = {class_a, class_b}
    has_ped = "person" in pair
    has_vru = bool(pair & VULNERABLE_CLASSES)
    has_heavy = bool(pair & HEAVY_CLASSES)
    if has_ped and (has_heavy or "car" in pair or "motorcycle" in pair):
        s_vuln = 95.0
    elif has_vru and has_heavy:
        s_vuln = 90.0
    elif has_vru:
        s_vuln = 76.0
    elif has_heavy:
        s_vuln = 64.0
    else:
        s_vuln = 38.0
    weighted.append((0.10, s_vuln))

    total_w = sum(w for w, _ in weighted)
    base_score = sum(w * val for w, val in weighted) / max(1e-6, total_w)

    modifier = 0.0
    if abrupt_decel:
        modifier += 7.0
    if evasive:
        modifier += 6.0
    if wrong_way:
        modifier += 10.0

    risk_score = round(max(0.0, min(100.0, base_score + modifier)), 1)

    if risk_score >= 75.0 or (ttc is not None and ttc <= 1.0 and has_vru):
        severity = "critical"
    elif risk_score >= 52.0 or (ttc is not None and ttc <= 1.8):
        severity = "high"
    elif risk_score >= 28.0:
        severity = "moderate"
    else:
        severity = "low"

    if avg_conf >= 0.65 and (ttc is not None or pet is not None):
        evidence_quality = "high"
    elif avg_conf >= 0.45:
        evidence_quality = "moderate"
    else:
        evidence_quality = "low"

    return severity, risk_score, evidence_quality


def analyze_conflicts(
    enriched_tracks: Dict[str, EnrichedTrack],
    frame_width: int,
    frame_height: int,
    calibrator: GroundPlaneCalibrator,
    camera_samples_by_frame: Optional[Dict[int, CameraMotionSample]] = None,
    camera_summary: Optional[CameraMotionSummary] = None,
    enable_single_vehicle_checks: bool = True,
) -> Tuple[List[CvConflictRecordSchema], Dict[str, object]]:
    """
    Evaluate pairs of moving road users using the 4-stage collision verification pipeline:
      Stage A: Interaction candidate identification + track continuity / ID-switch checks
      Stage B: Relative trajectory geometry & foreshortening-aware corridor alignment
      Stage C: Temporal pre/during/post kinematic disruption & ROI optical-flow energy
      Stage D: Explainable evidence fusion into verified event tiers + single-vehicle anomalies
    """
    use_calibrated = calibrator.is_calibrated
    frame_scale = max(frame_width, frame_height) / 1280.0
    proximity_px = round(settings.proximity_px * max(0.65, frame_scale), 1)
    encroachment_px = round(settings.encroachment_radius_px * max(0.65, frame_scale), 1)
    min_closing_px = round(settings.min_closing_speed_px_per_s * max(0.65, frame_scale), 1)

    track_profiles: Dict[str, TrackMotionProfile] = build_track_motion_profiles(enriched_tracks)

    # Index points by frame_number for fast aligned pairwise checks
    by_frame: Dict[int, List[Tuple[EnrichedTrack, KinematicPoint]]] = {}
    for tr in enriched_tracks.values():
        for pt in tr.points:
            by_frame.setdefault(pt.frame_number, []).append((tr, pt))

    # Stage A: Collect co-occurring frame pairs and peak candidate interaction frame per track pair
    pair_shared: Dict[Tuple[str, str], List[Tuple[KinematicPoint, KinematicPoint]]] = {}
    pair_candidates: Dict[Tuple[str, str], Dict[str, object]] = {}

    for frame_num in sorted(by_frame.keys()):
        entries = by_frame[frame_num]
        n = len(entries)
        if n < 2:
            continue

        for i in range(n):
            tr_a, pa = entries[i]
            for j in range(i + 1, n):
                tr_b, pb = entries[j]
                if tr_a.track_id == tr_b.track_id:
                    continue

                # Pedestrians passing each other on sidewalks/plazas are not vehicle traffic conflicts
                if tr_a.object_class == "person" and tr_b.object_class == "person":
                    continue

                if tr_a.track_id < tr_b.track_id:
                    pair_key = (tr_a.track_id, tr_b.track_id)
                    ta, pa_ord, tb, pb_ord = tr_a, pa, tr_b, pb
                else:
                    pair_key = (tr_b.track_id, tr_a.track_id)
                    ta, pa_ord, tb, pb_ord = tr_b, pb, tr_a, pa

                prof_a = track_profiles.get(ta.track_id)
                prof_b = track_profiles.get(tb.track_id)
                if prof_a is None or prof_b is None:
                    continue
                if prof_a.is_quasi_stationary and prof_b.is_quasi_stationary:
                    continue

                pair_shared.setdefault(pair_key, []).append((pa_ord, pb_ord))

                spd_a_px = pa_ord.speed_px_s or 0.0
                spd_b_px = pb_ord.speed_px_s or 0.0
                jitter_floor = 16.0 * max(0.65, frame_scale)
                if spd_a_px < jitter_floor and spd_b_px < jitter_floor:
                    continue

                box_a = max(pa_ord.w_norm * frame_width, pa_ord.h_norm * frame_height)
                box_b = max(pb_ord.w_norm * frame_width, pb_ord.h_norm * frame_height)
                min_horizon_px = max(24.0, 0.022 * float(max(frame_width, frame_height)))

                dx_px = pb_ord.smooth_gx_px - pa_ord.smooth_gx_px
                dy_px = pb_ord.smooth_gy_px - pa_ord.smooth_gy_px
                sep_px = math.hypot(dx_px, dy_px)
                box_iou = _bbox_iou(pa_ord, pb_ord)

                cal_ready_pair = (
                    use_calibrated
                    and pa_ord.world_x_m is not None
                    and pa_ord.world_y_m is not None
                    and pb_ord.world_x_m is not None
                    and pb_ord.world_y_m is not None
                    and pa_ord.vx_m_s is not None
                    and pa_ord.vy_m_s is not None
                    and pb_ord.vx_m_s is not None
                    and pb_ord.vy_m_s is not None
                )

                sep_m: Optional[float] = None
                if cal_ready_pair:
                    dx_m = pb_ord.world_x_m - pa_ord.world_x_m  # type: ignore[operator]
                    dy_m = pb_ord.world_y_m - pa_ord.world_y_m  # type: ignore[operator]
                    sep_m = math.hypot(dx_m, dy_m)
                    if sep_m > settings.proximity_m * 1.45 and box_iou < 0.06:
                        continue
                else:
                    if box_a < min_horizon_px and box_b < min_horizon_px:
                        continue
                    scale_prox_px = min(
                        proximity_px,
                        max(42.0 * max(0.65, frame_scale), 1.45 * min(box_a, box_b)),
                    )
                    if sep_px > scale_prox_px and box_iou < 0.06:
                        continue

                rvx_px = pb_ord.vx_px_s - pa_ord.vx_px_s
                rvy_px = pb_ord.vy_px_s - pa_ord.vy_px_s
                ttc_px, closing_px, rel_speed_px = _compute_valid_ttc(
                    dx_px,
                    dy_px,
                    rvx_px,
                    rvy_px,
                    min_closing_px,
                    settings.max_ttc_s,
                    encroachment_px * 1.15,
                )

                ttc_m: Optional[float] = None
                closing_m: Optional[float] = None
                rel_speed_m: Optional[float] = None
                if cal_ready_pair:
                    dx_m = pb_ord.world_x_m - pa_ord.world_x_m  # type: ignore[operator]
                    dy_m = pb_ord.world_y_m - pa_ord.world_y_m  # type: ignore[operator]
                    rvx_m = pb_ord.vx_m_s - pa_ord.vx_m_s  # type: ignore[operator]
                    rvy_m = pb_ord.vy_m_s - pa_ord.vy_m_s  # type: ignore[operator]
                    ttc_m, closing_m, rel_speed_m = _compute_valid_ttc(
                        dx_m,
                        dy_m,
                        rvx_m,
                        rvy_m,
                        settings.min_closing_speed_m_per_s,
                        settings.max_ttc_s,
                        settings.encroachment_radius_m,
                    )

                effective_ttc = ttc_m if cal_ready_pair and ttc_m is not None else ttc_px
                is_overlap_candidate = box_iou >= 0.08 or (
                    sep_px <= 0.55 * max(20.0, 0.5 * (pa_ord.w_px + pb_ord.w_px))
                )
                if effective_ttc is None and not is_overlap_candidate:
                    continue

                # Rank peak interaction moment: lowest TTC, highest IoU, smallest separation
                ttc_term = (1.0 / max(0.1, effective_ttc)) if effective_ttc is not None else 0.0
                prox_term = max(0.0, 1.0 - (sep_px / max(1.0, proximity_px)))
                cand_score = 2.2 * box_iou + 1.4 * prox_term + 0.5 * ttc_term

                prev_cand = pair_candidates.get(pair_key)
                if prev_cand is None or cand_score > float(prev_cand["cand_score"]):
                    pair_candidates[pair_key] = {
                        "cand_score": cand_score,
                        "frame_num": frame_num,
                        "tr_a": ta,
                        "tr_b": tb,
                        "pa": pa_ord,
                        "pb": pb_ord,
                        "prof_a": prof_a,
                        "prof_b": prof_b,
                        "sep_px": sep_px,
                        "sep_m": sep_m,
                        "effective_ttc": effective_ttc,
                        "closing_px": closing_px,
                        "closing_m": closing_m,
                        "rel_speed_px": rel_speed_px,
                        "rel_speed_m": rel_speed_m,
                        "cal_ready_pair": cal_ready_pair,
                    }

    conflicts: List[CvConflictRecordSchema] = []
    status_counts: Dict[str, int] = {}
    suppressed_counts: Dict[str, int] = {}

    for pair_key, cand in pair_candidates.items():
        tr_a: EnrichedTrack = cand["tr_a"]  # type: ignore[assignment]
        tr_b: EnrichedTrack = cand["tr_b"]  # type: ignore[assignment]
        pa: KinematicPoint = cand["pa"]  # type: ignore[assignment]
        pb: KinematicPoint = cand["pb"]  # type: ignore[assignment]
        prof_a: TrackMotionProfile = cand["prof_a"]  # type: ignore[assignment]
        prof_b: TrackMotionProfile = cand["prof_b"]  # type: ignore[assignment]
        frame_num: int = cand["frame_num"]  # type: ignore[assignment]
        sep_px: float = cand["sep_px"]  # type: ignore[assignment]
        sep_m: Optional[float] = cand["sep_m"]  # type: ignore[assignment]
        effective_ttc: Optional[float] = cand["effective_ttc"]  # type: ignore[assignment]
        closing_px: float = cand["closing_px"]  # type: ignore[assignment]
        closing_m: Optional[float] = cand["closing_m"]  # type: ignore[assignment]
        rel_speed_px: float = cand["rel_speed_px"]  # type: ignore[assignment]
        rel_speed_m: Optional[float] = cand["rel_speed_m"]  # type: ignore[assignment]
        cal_ready_pair: bool = bool(cand["cal_ready_pair"])

        shared_list = pair_shared.get(pair_key, [(pa, pb)])
        pet = _compute_valid_pet(
            tr_a,
            tr_b,
            use_calibrated=cal_ready_pair,
            encroachment_radius_px=encroachment_px,
            encroachment_radius_m=settings.encroachment_radius_m,
            max_pet_s=settings.max_pet_s,
        )

        # Execute Multi-Stage Verification (Stages A -> B -> C -> D)
        verdict: VerificationVerdict = verify_pair_candidate(
            tr_a=tr_a,
            tr_b=tr_b,
            prof_a=prof_a,
            prof_b=prof_b,
            shared_pairs=shared_list,
            peak_pa=pa,
            peak_pb=pb,
            min_sep_px=sep_px,
            ttc_s=effective_ttc,
            pet_s=pet,
            all_tracks=enriched_tracks,
            calibrator=calibrator,
            samples_by_frame=camera_samples_by_frame,
            camera_summary=camera_summary,
            frame_scale=frame_scale,
        )

        status_counts[verdict.verification_status] = status_counts.get(verdict.verification_status, 0) + 1
        if not verdict.keep_as_event:
            pat = verdict.geometry.geometry_pattern
            suppressed_counts[pat] = suppressed_counts.get(pat, 0) + 1
            continue

        conv_deg = verdict.geometry.heading_convergence_deg or 0.0
        wrong_way = conv_deg >= 145.0
        abrupt_decel = verdict.temporal.abrupt_deceleration
        evasive = verdict.temporal.evasive_maneuver
        avg_conf = verdict.confidence

        _, base_risk_score, _ = _score_severity_and_risk(
            ttc=effective_ttc if effective_ttc is not None else 3.5,
            pet=pet,
            min_sep_px=sep_px,
            min_sep_m=sep_m,
            rel_speed_px=verdict.geometry.relative_speed_px_s,
            rel_speed_m=verdict.geometry.relative_speed_m_s,
            convergence_deg=conv_deg,
            class_a=tr_a.object_class,
            class_b=tr_b.object_class,
            evasive=evasive,
            abrupt_decel=abrupt_decel,
            wrong_way=wrong_way,
            avg_conf=avg_conf,
            use_calibrated=cal_ready_pair,
        )

        # Harmonize provisional risk score with multi-stage evidence score
        if verdict.verification_status == "ACCIDENT CANDIDATE":
            risk_score = max(base_risk_score, round(78.0 + 20.0 * verdict.evidence_score, 1))
        elif verdict.verification_status == "POSSIBLE COLLISION":
            risk_score = max(base_risk_score, round(68.0 + 20.0 * verdict.evidence_score, 1))
        elif verdict.verification_status == "NEAR MISS":
            risk_score = min(84.0, max(52.0, base_risk_score))
        elif verdict.verification_status == "UNCERTAIN EVENT":
            risk_score = min(64.0, max(32.0, round(base_risk_score * 0.78, 1)))
        else:  # CLOSE INTERACTION
            risk_score = min(48.0, max(20.0, round(base_risk_score * 0.65, 1)))
        risk_score = round(max(0.0, min(100.0, risk_score)), 1)

        mid_x_px = round((pa.smooth_gx_px + pb.smooth_gx_px) / 2.0, 1)
        mid_y_px = round((pa.smooth_gy_px + pb.smooth_gy_px) / 2.0, 1)
        mid_x_norm = round(mid_x_px / max(1.0, float(frame_width)), 4)
        mid_y_norm = round(mid_y_px / max(1.0, float(frame_height)), 4)
        mid_world: Optional[Tuple[float, float]] = None
        if cal_ready_pair:
            mid_world = (
                round((pa.world_x_m + pb.world_x_m) / 2.0, 2),  # type: ignore[operator]
                round((pa.world_y_m + pb.world_y_m) / 2.0, 2),  # type: ignore[operator]
            )

        measurement_mode = "calibrated" if cal_ready_pair else "uncalibrated_pixel"
        method = (
            "multi_stage_calibrated_homography_flow"
            if cal_ready_pair
            else "multi_stage_image_space_flow"
        )
        assumptions = [
            "Ground-contact approximated by bounding-box bottom-center point.",
            (
                "World coordinates projected via validated planar road-surface homography."
                if cal_ready_pair
                else "Camera uncalibrated: TTC/PET use pixel-plane velocities and box-scale clearance."
            ),
            *verdict.assumptions,
            "Requires human verification before treating any severe interaction as a confirmed accident.",
        ]
        if pet is not None:
            assumptions.append(
                f"PET computed from non-simultaneous occupancy inside a {settings.encroachment_radius_m if cal_ready_pair else encroachment_px}{'m' if cal_ready_pair else 'px'} conflict zone."
            )

        sep_label = (
            f"{sep_m:.2f} m (~{int(round(sep_px))} px)"
            if sep_m is not None
            else f"{int(round(sep_px))} px (image space)"
        )
        ttc_text = f"TTC {effective_ttc:.2f}s" if effective_ttc is not None else f"IoU {verdict.geometry.max_bbox_iou:.2f}"
        reason_summary = "; ".join((verdict.fusion_reasons or verdict.geometry.reasons)[:2])
        explanation = (
            f"[{verdict.verification_status} · {verdict.event_subtype}] "
            f"{tr_a.object_class} ({tr_a.track_id}) & {tr_b.object_class} ({tr_b.track_id}) "
            f"({verdict.geometry.geometry_pattern}, angle {round(conv_deg)}°, sep {sep_label}, {ttc_text}"
            + (f", PET {pet:.2f}s" if pet is not None else "")
            + f"): {reason_summary}"
        )

        conflicts.append(
            CvConflictRecordSchema(
                id=f"cnf_{pair_key[0]}_{pair_key[1]}_{frame_num}",
                track_a=tr_a.track_id,
                track_b=tr_b.track_id,
                types=[tr_a.object_class, tr_b.object_class],
                conflict_type=verdict.conflict_type,
                timestamp=round(pa.timestamp_sec, 3),
                frame_number=frame_num,
                ttc=effective_ttc,
                pet=pet,
                severity=verdict.severity,  # type: ignore[arg-type]
                risk_score=risk_score,
                confidence=avg_conf,
                location_xy=(mid_x_px, mid_y_px),
                location_xy_norm=(mid_x_norm, mid_y_norm),
                location_world_m=mid_world,
                method=method,
                measurement_mode=measurement_mode,  # type: ignore[arg-type]
                movement_direction=f"{tr_a.direction_label} vs {tr_b.direction_label}",
                interaction_tier=verdict.interaction_tier,
                verification_status=verdict.verification_status,
                event_subtype=verdict.event_subtype,
                evidence_score=verdict.evidence_score,
                duration_sec=round(max(0.4, min(4.0, (tr_a.points[-1].timestamp_sec - pa.timestamp_sec))), 2),
                evidence=CvConflictEvidenceSchema(
                    ttc_s=effective_ttc,
                    pet_s=pet,
                    min_separation_px=safe_float(sep_px, None, 1),
                    min_separation_m=safe_float(sep_m, None, 2),
                    relative_speed_px_per_s=safe_float(verdict.geometry.relative_speed_px_s, None, 1),
                    relative_speed_m_per_s=safe_float(verdict.geometry.relative_speed_m_s, None, 2),
                    closing_rate_px_per_s=safe_float(verdict.geometry.closing_speed_px_s, None, 1),
                    closing_rate_m_per_s=safe_float(verdict.geometry.closing_speed_m_s, None, 2),
                    convergence_deg=safe_float(conv_deg, None, 1),
                    evasive_maneuver_detected=evasive,
                    abrupt_deceleration_detected=abrupt_decel,
                    wrong_direction_detected=wrong_way,
                    measurement_mode=measurement_mode,  # type: ignore[arg-type]
                    evidence_quality=verdict.evidence_quality,  # type: ignore[arg-type]
                    explanation=explanation,
                    assumptions=list(dict.fromkeys(assumptions)),
                    max_bbox_iou=verdict.geometry.max_bbox_iou,
                    geometry_pattern=verdict.geometry.geometry_pattern,
                    post_behavior=verdict.temporal.post_behavior,
                    speed_drop_ratio_a=verdict.temporal.speed_drop_ratio_a,
                    speed_drop_ratio_b=verdict.temporal.speed_drop_ratio_b,
                    heading_deflection_deg=round(
                        max(verdict.temporal.heading_deflection_a_deg, verdict.temporal.heading_deflection_b_deg),
                        1,
                    ),
                    roi_motion_impulse=verdict.temporal.roi_impulse_ratio,
                    track_stability_score=verdict.stability.stability_score,
                    occlusion_suspected=verdict.stability.occlusion_suspected,
                    id_switch_suspected=verdict.stability.id_switch_suspected,
                    fusion_reasons=verdict.fusion_reasons,
                    suppression_reasons=verdict.suppression_reasons,
                ),
            )
        )

    # Single-vehicle crash / rollover / isolated roadway spin-out checks
    single_incidents: List[Dict[str, object]] = []
    if enable_single_vehicle_checks:
        single_incidents = detect_single_vehicle_incidents(
            enriched_tracks=enriched_tracks,
            profiles=track_profiles,
            frame_width=frame_width,
            frame_height=frame_height,
            samples_by_frame=camera_samples_by_frame,
            camera_summary=camera_summary,
            frame_scale=frame_scale,
        )
        for inc in single_incidents:
            tid = str(inc["track_id"])
            st = str(inc["verification_status"])
            sub = str(inc["event_subtype"])
            status_counts[st] = status_counts.get(st, 0) + 1
            loc_xy = inc["location_xy"]
            loc_norm = inc["location_xy_norm"]
            conflicts.append(
                CvConflictRecordSchema(
                    id=f"cnf_single_{tid}_{inc['frame_number']}",
                    track_a=tid,
                    track_b=tid,
                    types=[str(inc["object_class"])],
                    conflict_type=(
                        "Single-vehicle rollover suspected"
                        if sub == "rollover_suspected"
                        else "Single-vehicle loss of control"
                    ),
                    timestamp=float(inc["timestamp"]),  # type: ignore[arg-type]
                    frame_number=int(inc["frame_number"]),  # type: ignore[arg-type]
                    ttc=None,
                    pet=None,
                    severity="high" if st == "POSSIBLE COLLISION" else "moderate",
                    risk_score=74.0 if st == "POSSIBLE COLLISION" else 56.0,
                    confidence=float(inc["confidence"]),  # type: ignore[arg-type]
                    location_xy=loc_xy,  # type: ignore[arg-type]
                    location_xy_norm=loc_norm,  # type: ignore[arg-type]
                    location_world_m=None,
                    method="single_vehicle_kinematic_disruption",
                    measurement_mode="uncalibrated_pixel",
                    movement_direction="Isolated vehicle loss-of-control / abrupt halt",
                    interaction_tier="Possible collision" if st == "POSSIBLE COLLISION" else "Uncertain event",
                    verification_status=st,
                    event_subtype=sub,
                    evidence_score=0.64 if st == "POSSIBLE COLLISION" else 0.45,
                    duration_sec=1.5,
                    evidence=CvConflictEvidenceSchema(
                        abrupt_deceleration_detected=True,
                        evasive_maneuver_detected=float(inc["heading_deflection_deg"]) >= 28.0,  # type: ignore[arg-type]
                        measurement_mode="uncalibrated_pixel",
                        evidence_quality="moderate" if st == "POSSIBLE COLLISION" else "low",
                        explanation=str(inc["explanation"]),
                        assumptions=[
                            "Isolated single-vehicle kinematic anomaly checked against concurrent traffic slowdowns (traffic signal/queue guard).",
                            "Requires human review to distinguish sharp crash stoppage from sudden emergency braking.",
                        ],
                        speed_drop_ratio_a=float(inc["speed_drop_ratio"]),  # type: ignore[arg-type]
                        heading_deflection_deg=float(inc["heading_deflection_deg"]),  # type: ignore[arg-type]
                        roi_motion_impulse=inc["roi_impulse_ratio"],  # type: ignore[arg-type]
                        fusion_reasons=[str(inc["explanation"])],
                    ),
                )
            )

    conflicts = sorted(conflicts, key=lambda c: c.timestamp)
    thresholds = {
        "proximity_px": proximity_px,
        "proximity_m": settings.proximity_m,
        "min_closing_speed_px_per_s": min_closing_px,
        "min_closing_speed_m_per_s": settings.min_closing_speed_m_per_s,
        "max_ttc_s": settings.max_ttc_s,
        "max_pet_s": settings.max_pet_s,
        "encroachment_radius_px": encroachment_px,
        "encroachment_radius_m": settings.encroachment_radius_m,
        "min_convergence_deg": settings.min_convergence_deg,
        "verification_summary": {
            "status_counts": status_counts,
            "suppressed_normal_interactions": sum(suppressed_counts.values()),
            "suppressed_by_geometry": suppressed_counts,
            "single_vehicle_incidents": len(single_incidents),
            "stage_e_temporal_classifier": "Heuristic multi-frame kinematic + ROI optical-flow sequence verifier (no CUDA 3D-CNN trained weights on CPU host).",
        },
        "severity": {
            "critical": "Risk >= 75 or TTC <= 1.0s involving vulnerable road user",
            "high": "Risk 52-74 or TTC <= 1.8s",
            "moderate": "Risk 28-51",
            "low": "Risk < 28",
        },
    }
    return conflicts, thresholds


def _point_in_polygon(x: float, y: float, polygon: List[Tuple[float, float]]) -> bool:
    inside = False
    n = len(polygon)
    if n < 3:
        return False
    j = n - 1
    for i in range(n):
        xi, yi = polygon[i]
        xj, yj = polygon[j]
        intersect = ((yi > y) != (yj > y)) and (
            x < (xj - xi) * (y - yi) / (yj - yi + 1e-9) + xi
        )
        if intersect:
            inside = not inside
        j = i
    return inside


def _fmt_ts(sec: float) -> str:
    s = max(0, int(round(sec)))
    h = s // 3600
    m = (s % 3600) // 60
    rem = s % 60
    if h > 0:
        return f"{h:02d}:{m:02d}:{rem:02d}"
    return f"{m:02d}:{rem:02d}"


def detect_unusual_activities(
    enriched_tracks: Dict[str, EnrichedTrack],
    frame_width: int,
    frame_height: int,
    duration_sec: float,
    restricted_zones: Optional[List[List[Tuple[float, float]]]] = None,
) -> List[CvUnusualActivitySchema]:
    """
    Detect neutral, evidence-backed unusual road activities from persistent tracks:
    - Stationary vehicles inside active carriageway corridors (suspected obstruction)
    - Counter-flow vehicles travelling opposite established dominant traffic direction
    - Unusual stationary pedestrian clusters (>= 4 pedestrians in close proximity)
    - Entry into operator-defined restricted polygons (if configured)
    Never claims crime, trespass, or fault.
    """
    activities: List[CvUnusualActivitySchema] = []
    if not enriched_tracks:
        return activities

    fw = max(1.0, float(frame_width))
    fh = max(1.0, float(frame_height))
    scale = max(fw, fh) / 1280.0

    # 1. Dominant moving vehicle vector for counter-flow anomaly detection
    moving_vecs: List[Tuple[EnrichedTrack, float, float]] = []
    for tr in enriched_tracks.values():
        if tr.object_class not in MOTORIZED_CLASSES or len(tr.points) < 4:
            continue
        vx = tr.points[-1].smooth_gx_px - tr.points[0].smooth_gx_px
        vy = tr.points[-1].smooth_gy_px - tr.points[0].smooth_gy_px
        mag = math.hypot(vx, vy)
        if mag >= 45.0 * scale:
            moving_vecs.append((tr, vx / mag, vy / mag))

    if len(moving_vecs) >= 3:
        mean_vx = sum(v[1] for v in moving_vecs) / len(moving_vecs)
        mean_vy = sum(v[2] for v in moving_vecs) / len(moving_vecs)
        mean_mag = math.hypot(mean_vx, mean_vy)
        if mean_mag >= 0.45:  # Clear dominant traffic flow exists
            for tr, ux, uy in moving_vecs:
                dot = max(-1.0, min(1.0, (ux * (mean_vx / mean_mag)) + (uy * (mean_vy / mean_mag))))
                ang = math.degrees(math.acos(dot))
                if ang >= 145.0:
                    p0 = tr.points[0]
                    activities.append(
                        CvUnusualActivitySchema(
                            id=f"unusual_flow_{tr.track_id}",
                            activity_type="Unusual activity detected",
                            category_label="Counter-flow / opposite observed traffic movement",
                            timestamp=round(p0.timestamp_sec, 2),
                            duration_sec=round(max(0.5, tr.points[-1].timestamp_sec - p0.timestamp_sec), 2),
                            frame_number=p0.frame_number,
                            severity="high",
                            confidence=round(tr.avg_confidence, 2),
                            track_ids=[tr.track_id],
                            object_classes=[tr.object_class],
                            location_xy=(round(p0.smooth_gx_px, 1), round(p0.smooth_gy_px, 1)),
                            location_xy_norm=(round(p0.smooth_gx_px / fw, 4), round(p0.smooth_gy_px / fh, 4)),
                            description=(
                                f"Tracked {tr.object_class} ({tr.track_id}) moved at {round(ang)}° opposite to the dominant traffic direction established by {len(moving_vecs)} tracked vehicles. Requires human review."
                            ),
                            requires_human_review=True,
                        )
                    )

    # 2. Suspected road obstruction: motorized vehicle stationary >= 4.0s in active corridor with other moving traffic
    if len(moving_vecs) >= 2:
        for tr in enriched_tracks.values():
            if tr.object_class not in MOTORIZED_CLASSES or len(tr.points) < 6:
                continue
            span_sec = tr.points[-1].timestamp_sec - tr.points[0].timestamp_sec
            disp_px = math.hypot(
                tr.points[-1].smooth_gx_px - tr.points[0].smooth_gx_px,
                tr.points[-1].smooth_gy_px - tr.points[0].smooth_gy_px,
            )
            mid_pt = tr.points[len(tr.points) // 2]
            cx_norm = mid_pt.smooth_gx_px / fw
            cy_norm = mid_pt.smooth_gy_px / fh
            if span_sec >= 4.0 and disp_px <= 24.0 * scale and 0.15 <= cx_norm <= 0.85 and 0.25 <= cy_norm <= 0.90:
                activities.append(
                    CvUnusualActivitySchema(
                        id=f"unusual_stop_{tr.track_id}",
                        activity_type="Suspected obstruction",
                        category_label="Stationary vehicle in active corridor",
                        timestamp=round(tr.points[0].timestamp_sec, 2),
                        duration_sec=round(span_sec, 2),
                        frame_number=tr.points[0].frame_number,
                        severity="moderate",
                        confidence=round(tr.avg_confidence, 2),
                        track_ids=[tr.track_id],
                        object_classes=[tr.object_class],
                        location_xy=(round(mid_pt.smooth_gx_px, 1), round(mid_pt.smooth_gy_px, 1)),
                        location_xy_norm=(round(cx_norm, 4), round(cy_norm, 4)),
                        description=(
                            f"Tracked {tr.object_class} ({tr.track_id}) remained nearly stationary ({int(round(disp_px))} px drift over {span_sec:.1f}s) inside the visible carriageway corridor while traffic moved nearby. Requires human review."
                        ),
                        requires_human_review=True,
                    )
                )

    # 3. Unusual pedestrian crowd formation (>= 4 persons clustered in proximity)
    ped_tracks = [tr for tr in enriched_tracks.values() if tr.object_class == "person" and len(tr.points) >= 3]
    if len(ped_tracks) >= 4:
        cluster_ids: List[str] = []
        anchor = ped_tracks[0].points[len(ped_tracks[0].points) // 2]
        for pt_tr in ped_tracks:
            mp = pt_tr.points[len(pt_tr.points) // 2]
            if math.hypot(mp.smooth_gx_px - anchor.smooth_gx_px, mp.smooth_gy_px - anchor.smooth_gy_px) <= 180.0 * scale:
                cluster_ids.append(pt_tr.track_id)
        if len(cluster_ids) >= 4:
            activities.append(
                CvUnusualActivitySchema(
                    id=f"unusual_crowd_{anchor.frame_number}",
                    activity_type="Unusual activity detected",
                    category_label="Pedestrian cluster / crowd formation",
                    timestamp=round(anchor.timestamp_sec, 2),
                    duration_sec=round(min(duration_sec, 10.0), 2),
                    frame_number=anchor.frame_number,
                    severity="low",
                    confidence=0.72,
                    track_ids=cluster_ids[:10],
                    object_classes=["person"],
                    location_xy=(round(anchor.smooth_gx_px, 1), round(anchor.smooth_gy_px, 1)),
                    location_xy_norm=(round(anchor.smooth_gx_px / fw, 4), round(anchor.smooth_gy_px / fh, 4)),
                    description=(
                        f"{len(cluster_ids)} pedestrians observed gathering in close proximity around T={_fmt_ts(anchor.timestamp_sec)}. Requires human review."
                    ),
                    requires_human_review=True,
                )
            )

    # 4. Operator-defined restricted camera zones (optional normalized polygons)
    if restricted_zones:
        for z_idx, poly in enumerate(restricted_zones):
            if len(poly) < 3:
                continue
            for tr in enriched_tracks.values():
                hit_pt = None
                for p in tr.points:
                    nx, ny = p.smooth_gx_px / fw, p.smooth_gy_px / fh
                    if _point_in_polygon(nx, ny, poly):
                        hit_pt = p
                        break
                if hit_pt is not None:
                    activities.append(
                        CvUnusualActivitySchema(
                            id=f"unusual_zone_{z_idx}_{tr.track_id}",
                            activity_type="Possible restricted-zone entry",
                            category_label=f"Restricted zone #{z_idx + 1} entry",
                            timestamp=round(hit_pt.timestamp_sec, 2),
                            duration_sec=round(max(0.5, tr.points[-1].timestamp_sec - hit_pt.timestamp_sec), 2),
                            frame_number=hit_pt.frame_number,
                            severity="moderate",
                            confidence=round(tr.avg_confidence, 2),
                            track_ids=[tr.track_id],
                            object_classes=[tr.object_class],
                            location_xy=(round(hit_pt.smooth_gx_px, 1), round(hit_pt.smooth_gy_px, 1)),
                            location_xy_norm=(round(hit_pt.smooth_gx_px / fw, 4), round(hit_pt.smooth_gy_px / fh, 4)),
                            description=(
                                f"Tracked {tr.object_class} ({tr.track_id}) entered configured camera zone #{z_idx + 1} at {_fmt_ts(hit_pt.timestamp_sec)}. Requires human review."
                            ),
                            requires_human_review=True,
                        )
                    )

    activities.sort(key=lambda a: a.timestamp)
    return activities


def build_traffic_intervals(
    enriched_tracks: Dict[str, EnrichedTrack],
    conflicts: List[CvConflictRecordSchema],
    unusual_activities: List[CvUnusualActivitySchema],
    duration_sec: float,
) -> List[CvTrafficIntervalSchema]:
    """Aggregate deduplicated track counts and dominant traffic flow across chronological time intervals."""
    total_dur = max(1.0, float(duration_sec))
    if total_dur <= 20.0:
        bucket = 5.0
    elif total_dur <= 120.0:
        bucket = 15.0
    elif total_dur <= 900.0:
        bucket = 60.0
    elif total_dur <= 3600.0:
        bucket = 300.0
    else:
        bucket = 3600.0  # Hourly intervals for long multi-hour CCTV recordings

    intervals: List[CvTrafficIntervalSchema] = []
    start = 0.0
    while start < total_dur - 1e-6:
        end = min(total_dur, start + bucket)
        seen_ids = set()
        by_class: Dict[str, int] = {}
        dir_counts: Dict[str, int] = {}
        vehicles = 0
        pedestrians = 0

        for tr in enriched_tracks.values():
            if not tr.points:
                continue
            t0 = tr.points[0].timestamp_sec
            t1 = tr.points[-1].timestamp_sec
            if t1 < start or t0 > end:
                continue
            if tr.track_id in seen_ids:
                continue
            seen_ids.add(tr.track_id)
            by_class[tr.object_class] = by_class.get(tr.object_class, 0) + 1
            if tr.object_class == "person":
                pedestrians += 1
            else:
                vehicles += 1
            if tr.direction_label and tr.direction_label != "Stationary":
                dir_counts[tr.direction_label] = dir_counts.get(tr.direction_label, 0) + 1

        ev_cnt = sum(1 for c in conflicts if start <= c.timestamp <= end) + sum(
            1 for u in unusual_activities if start <= u.timestamp <= end
        )
        total_active = vehicles + pedestrians
        density: str = "high" if total_active >= 8 else ("moderate" if total_active >= 3 else "low")
        dom_flow = (
            max(dir_counts.items(), key=lambda kv: kv[1])[0]
            if dir_counts
            else ("Stationary scene" if total_active > 0 else "No active flow")
        )
        intervals.append(
            CvTrafficIntervalSchema(
                interval_start_sec=round(start, 2),
                interval_end_sec=round(end, 2),
                label=f"{_fmt_ts(start)}–{_fmt_ts(end)}",
                active_vehicles=vehicles,
                active_pedestrians=pedestrians,
                by_class=by_class,
                density_level=density,  # type: ignore[arg-type]
                dominant_flow=dom_flow,
                event_count=ev_cnt,
            )
        )
        start = end

    return intervals
