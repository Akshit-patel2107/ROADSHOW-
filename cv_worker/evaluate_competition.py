"""Reproducible Real-Video Evaluation & Competition Acceptance Suite (Tests A-M) for ROADSHOW 2.0.

Strictly separates:
  1. Real-world Fixed CCTV vs Moving Dashcam evaluation across curated public videos
  2. Controlled deterministic Acceptance Suite (Cases A-M) covering every interaction subtype & edge case

Never fabricates clips, metrics, or ground-truth claims. Saves JSON + CSV artifacts under ROADSHOW_COMPETITION_EVAL/.
"""

from __future__ import annotations

import csv
import json
import sys
import tempfile
import time
from pathlib import Path
from typing import Any, Dict, List, Tuple

BASE_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(BASE_DIR))

import config  # noqa: E402,F401
from calibration import build_calibrator  # noqa: E402
from conflict_analyzer import analyze_conflicts  # noqa: E402
from motion_analyzer import CameraMotionSample, CameraMotionSummary  # noqa: E402
from schemas import AnalysisConfigRequest  # noqa: E402
from tracker import TrackedObservation  # noqa: E402
from trajectory import build_enriched_trajectories  # noqa: E402
from video_processor import process_video_pipeline  # noqa: E402


ROOT_DIR = BASE_DIR.parent
AUDIT_REG = ROOT_DIR / "ROADSHADOW_FINAL_AUDIT" / "VIDEO_TEST_REGISTER.csv"
PRIOR_VAL = ROOT_DIR / "ROADSHADOW_FINAL_AUDIT" / "INCIDENT_VALIDATION.csv"
OUT_DIR = ROOT_DIR / "ROADSHOW_COMPETITION_EVAL"
OUT_DIR.mkdir(parents=True, exist_ok=True)


# Honest per-clip ground truth metadata grounded in visual inspection from prior audit
CLIP_GROUND_TRUTH: Dict[str, Dict[str, Any]] = {
    "PUB-01": {"camera_group": "fixed_cctv", "gt_accident_in_view": False, "gt_near_miss_ok": False, "scene": "Calm multi-lane intersection"},
    "PUB-02": {"camera_group": "fixed_cctv", "gt_accident_in_view": False, "gt_near_miss_ok": False, "scene": "Sidewalk pedestrians"},
    "PUB-03": {"camera_group": "fixed_cctv", "gt_accident_in_view": False, "gt_near_miss_ok": False, "scene": "Sparse normal traffic"},
    "PUB-04": {"camera_group": "fixed_cctv", "gt_accident_in_view": False, "gt_near_miss_ok": False, "scene": "Short 5s normal traffic"},
    "PUB-05": {"camera_group": "fixed_cctv", "gt_accident_in_view": False, "gt_near_miss_ok": False, "scene": "4K parallel highway overtaking (telephoto foreshortening)"},
    "PUB-06": {"camera_group": "fixed_cctv", "gt_accident_in_view": False, "gt_near_miss_ok": False, "scene": "Normal 4K highway traffic"},
    "PUB-07": {"camera_group": "moving_dashcam", "gt_accident_in_view": False, "gt_near_miss_ok": True, "scene": "Dashcam opposite-lane bypass / near-miss"},
    "PUB-08": {"camera_group": "fixed_cctv", "gt_accident_in_view": True, "gt_near_miss_ok": True, "scene": "Actual multi-vehicle rear-end collision CCTV"},
    "PUB-09": {"camera_group": "fixed_cctv", "gt_accident_in_view": True, "gt_near_miss_ok": True, "scene": "Distant post-crash intersection / emergency crowd (challenging distance)"},
    "PUB-10": {"camera_group": "fixed_cctv", "gt_accident_in_view": False, "gt_near_miss_ok": False, "scene": "Heavy rain / low-light portrait traffic"},
    "PUB-11": {"camera_group": "fixed_cctv", "gt_accident_in_view": False, "gt_near_miss_ok": True, "scene": "Crosswalk + tight right-side merge"},
    "PUB-12": {"camera_group": "fixed_cctv", "gt_accident_in_view": True, "gt_near_miss_ok": True, "scene": "Night hit-and-run crash + stationary parked cars"},
    "PUB-13": {"camera_group": "fixed_cctv", "gt_accident_in_view": True, "gt_near_miss_ok": True, "scene": "Fast dark night hit-and-run"},
    "PUB-14": {"camera_group": "fixed_cctv", "gt_accident_in_view": True, "gt_near_miss_ok": True, "scene": "Very dark corridor pedestrian hit-and-run"},
    "PUB-15": {"camera_group": "fixed_cctv", "gt_accident_in_view": False, "gt_near_miss_ok": False, "scene": "Busy OpenCV pedestrian sidewalk (32+ pedestrians)"},
    "PUB-16": {"camera_group": "fixed_cctv", "gt_accident_in_view": False, "gt_near_miss_ok": False, "scene": "Mixed normal traffic flow"},
    "PUB-17": {"camera_group": "fixed_cctv", "gt_accident_in_view": False, "gt_near_miss_ok": True, "scene": "Genuine motorcycle-car cut-in interaction"},
    "PUB-18": {"camera_group": "fixed_cctv", "gt_accident_in_view": False, "gt_near_miss_ok": False, "scene": "Overhead sparse mixed traffic"},
    "PUB-19": {"camera_group": "moving_dashcam", "gt_accident_in_view": False, "gt_near_miss_ok": True, "scene": "Moving twilight dashcam queue"},
    "PUB-20": {"camera_group": "moving_dashcam", "gt_accident_in_view": False, "gt_near_miss_ok": True, "scene": "Moving twilight dashcam mixed traffic"},
    "PUB-21": {"camera_group": "moving_dashcam", "gt_accident_in_view": False, "gt_near_miss_ok": True, "scene": "Moving twilight dashcam tight mixed traffic"},
    "PUB-22": {"camera_group": "moving_dashcam", "gt_accident_in_view": False, "gt_near_miss_ok": True, "scene": "Moving twilight dashcam queue"},
    "PUB-23": {"camera_group": "moving_dashcam", "gt_accident_in_view": False, "gt_near_miss_ok": True, "scene": "Moving twilight dashcam sparse traffic"},
    "PUB-24": {"camera_group": "fixed_cctv", "gt_accident_in_view": True, "gt_near_miss_ok": True, "scene": "352p urban intersection collision clip"},
    "PUB-25": {"camera_group": "fixed_cctv", "gt_accident_in_view": True, "gt_near_miss_ok": True, "scene": "Pre-overlayed upstream crash demo clip"},
}


def _obs(frame: int, t: float, tid: str, cls: str, x: float, y: float, w: float = 90.0, h: float = 55.0, conf: float = 0.9) -> TrackedObservation:
    return TrackedObservation(
        frame_number=frame,
        timestamp_sec=t,
        track_id=tid,
        object_class=cls,
        confidence=conf,
        x_norm=x / 1280.0,
        y_norm=y / 720.0,
        w_norm=w / 1280.0,
        h_norm=h / 720.0,
        x_px=x,
        y_px=y,
        w_px=w,
        h_px=h,
    )


def run_controlled_acceptance_suite() -> List[Dict[str, Any]]:
    """Executes deterministic scenarios A-M validating zero-false-positive logic & collision subtypes."""
    cal = build_calibrator(None, 1280, 720)
    results: List[Dict[str, Any]] = []

    def record(case_id: str, name: str, passed: bool, detail: str) -> None:
        results.append({"case": case_id, "name": name, "passed": bool(passed), "detail": detail})
        print(f"  [{ 'PASS' if passed else 'FAIL' }] {case_id}: {name} -> {detail}", flush=True)

    # A. Calm normal intersection
    enr_a = build_enriched_trajectories(
        {
            "TRK-A1": [_obs(i, i * 0.1, "TRK-A1", "car", 100 + i * 16, 360) for i in range(20)],
            "TRK-A2": [_obs(i, i * 0.1, "TRK-A2", "car", 420 + i * 16, 360) for i in range(20)],
        },
        1280,
        720,
        cal,
    )
    ca, _ = analyze_conflicts(enr_a, 1280, 720, cal)
    record("A", "Normal traffic steady headway", len(ca) == 0, f"conflicts={len(ca)}")

    # B. Parallel overtaking with transient bbox proximity
    enr_b = build_enriched_trajectories(
        {
            "TRK-B1": [_obs(i, i * 0.1, "TRK-B1", "car", 260 + i * 14, 420, 95, 55) for i in range(25)],
            "TRK-B2": [_obs(i, i * 0.1, "TRK-B2", "car", 180 + i * 24, 455, 100, 60) for i in range(25)],
        },
        1280,
        720,
        cal,
    )
    cb, tb = analyze_conflicts(enr_b, 1280, 720, cal)
    col_b = [c for c in cb if c.verification_status in ("ACCIDENT CANDIDATE", "POSSIBLE COLLISION")]
    record("B", "Parallel overtaking bbox overlap suppressed as non-accident", len(col_b) == 0, f"collisions={len(col_b)}, suppressed={tb['verification_summary']['suppressed_normal_interactions']}")

    # C. Smooth crossing intersection without contact or disruption (timed passage)
    enr_c = build_enriched_trajectories(
        {
            "TRK-C1": [_obs(i, i * 0.1, "TRK-C1", "car", 350 + i * 22, 420) for i in range(24)],
            "TRK-C2": [_obs(i, i * 0.1, "TRK-C2", "car", 640, 120 + i * 22) for i in range(24)],
        },
        1280,
        720,
        cal,
    )
    cc, _ = analyze_conflicts(enr_c, 1280, 720, cal)
    col_c = [c for c in cc if c.verification_status in ("ACCIDENT CANDIDATE", "POSSIBLE COLLISION")]
    record("C", "Intersection crossing smooth passage (0 false collisions)", len(col_c) == 0, f"total_events={len(cc)}, collisions={len(col_c)}")

    # D. Adjacent oncoming opposite-lane traffic
    enr_d = build_enriched_trajectories(
        {
            "TRK-D1": [_obs(i, i * 0.1, "TRK-D1", "car", 300 + i * 18, 340, 90, 50) for i in range(20)],
            "TRK-D2": [_obs(i, i * 0.1, "TRK-D2", "car", 700 - i * 18, 435, 90, 50) for i in range(20)],
        },
        1280,
        720,
        cal,
    )
    cd, _ = analyze_conflicts(enr_d, 1280, 720, cal)
    record("D", "Adjacent opposite-lane traffic suppressed", len(cd) == 0, f"conflicts={len(cd)}")

    # E. Rear-end collision
    lead_e = [_obs(i, i * 0.1, "TRK-E1", "car", 560 + min(i, 12) * 3.5, 420, 95, 55) for i in range(28)]
    chase_e = [_obs(i, i * 0.1, "TRK-E2", "car", 360 + i * 19.5 if i <= 12 else 360 + 12 * 19.5 + min(i - 12, 2) * 1.5, 422, 95, 55) for i in range(28)]
    ce, _ = analyze_conflicts(build_enriched_trajectories({"TRK-E1": lead_e, "TRK-E2": chase_e}, 1280, 720, cal), 1280, 720, cal, enable_single_vehicle_checks=False)
    record("E", "Rear-end collision verified", bool(ce and ce[0].verification_status in ("ACCIDENT CANDIDATE", "POSSIBLE COLLISION") and ce[0].event_subtype == "rear_end_collision"), f"status={ce[0].verification_status if ce else None}, subtype={ce[0].event_subtype if ce else None}")

    # F. Side-impact collision with rolling deflection (not stationary stop)
    ca_f, cb_f = [], []
    for i in range(26):
        if i <= 12:
            ax, ay, bx, by = 360 + i * 20, 420, 605, 180 + i * 20
        else:
            k = i - 12
            ax, ay, bx, by = 600 + k * 6, 420 + k * 5, 605 + k * 12, 420 + k * 8
        ca_f.append(_obs(i, i * 0.1, "TRK-F1", "car", ax, ay, 90, 52))
        cb_f.append(_obs(i, i * 0.1, "TRK-F2", "car", bx, by, 84, 52))
    cf, _ = analyze_conflicts(build_enriched_trajectories({"TRK-F1": ca_f, "TRK-F2": cb_f}, 1280, 720, cal), 1280, 720, cal, enable_single_vehicle_checks=False)
    record("F", "Side-impact rolling deflection collision without full halt", bool(cf and cf[0].verification_status in ("ACCIDENT CANDIDATE", "POSSIBLE COLLISION")), f"status={cf[0].verification_status if cf else None}, subtype={cf[0].event_subtype if cf else None}")

    # G. Head-on collision
    h1, h2 = [], []
    for i in range(26):
        if i <= 12:
            x1, x2 = 340 + i * 20, 820 - i * 20
        else:
            x1, x2 = 580 + min(i - 12, 1) * 2, 580 - min(i - 12, 1) * 2
        h1.append(_obs(i, i * 0.1, "TRK-G1", "car", x1, 420, 92, 54))
        h2.append(_obs(i, i * 0.1, "TRK-G2", "car", x2, 420, 92, 54))
    cg, _ = analyze_conflicts(build_enriched_trajectories({"TRK-G1": h1, "TRK-G2": h2}, 1280, 720, cal), 1280, 720, cal, enable_single_vehicle_checks=False)
    record("G", "Head-on collision verified", bool(cg and cg[0].verification_status in ("ACCIDENT CANDIDATE", "POSSIBLE COLLISION") and cg[0].event_subtype == "head_on_collision"), f"status={cg[0].verification_status if cg else None}, subtype={cg[0].event_subtype if cg else None}")

    # H. Sideswipe / lane-change collision
    s1, s2 = [], []
    for i in range(26):
        if i <= 12:
            x1, y1 = 300 + i * 16, 400
            x2, y2 = 260 + i * 20, 460 - i * 4.5
        else:
            k = i - 12
            x1, y1 = 492 + k * 5, 400 - k * 3
            x2, y2 = 500 + k * 5, 406 + k * 3
        s1.append(_obs(i, i * 0.1, "TRK-H1", "car", x1, y1, 90, 52))
        s2.append(_obs(i, i * 0.1, "TRK-H2", "car", x2, y2, 90, 52))
    ch, _ = analyze_conflicts(build_enriched_trajectories({"TRK-H1": s1, "TRK-H2": s2}, 1280, 720, cal), 1280, 720, cal, enable_single_vehicle_checks=False)
    record("H", "Sideswipe lane-change impact", bool(ch and ch[0].verification_status in ("ACCIDENT CANDIDATE", "POSSIBLE COLLISION", "NEAR MISS")), f"status={ch[0].verification_status if ch else None}, subtype={ch[0].event_subtype if ch else None}")

    # I. Pedestrian-vehicle crossing near-miss
    ci, _ = analyze_conflicts(
        build_enriched_trajectories(
            {
                "TRK-I1": [_obs(i, i * 0.1, "TRK-I1", "car", 420 + i * 20, 400, 90, 50) for i in range(15)],
                "TRK-I2": [_obs(i, i * 0.1, "TRK-I2", "person", 605, 520 - i * 10, 30, 70) for i in range(15)],
            },
            1280,
            720,
            cal,
        ),
        1280,
        720,
        cal,
    )
    record("I", "Pedestrian-vehicle crossing near miss", bool(ci and ci[0].verification_status == "NEAR MISS"), f"status={ci[0].verification_status if ci else None}, type={ci[0].conflict_type if ci else None}")

    # J. Two-wheeler motorcycle vs turning car conflict
    cj, _ = analyze_conflicts(
        build_enriched_trajectories(
            {
                "TRK-J1": [_obs(i, i * 0.1, "TRK-J1", "motorcycle", 380 + i * 22, 420, 55, 42) for i in range(16)],
                "TRK-J2": [_obs(i, i * 0.1, "TRK-J2", "car", 600, 260 + i * 14, 88, 52) for i in range(16)],
            },
            1280,
            720,
            cal,
        ),
        1280,
        720,
        cal,
    )
    record("J", "Motorcycle vs turning vehicle conflict", bool(cj and cj[0].event_subtype == "vru_vehicle_conflict"), f"status={cj[0].verification_status if cj else None}, subtype={cj[0].event_subtype if cj else None}")

    # K. Single-vehicle isolated crash vs traffic queue guard
    solo = [_obs(i, i * 0.1, "TRK-K1", "car", 220 + i * 24 if i <= 10 else 460 + min(i - 10, 2) * 3, 420 if i <= 10 else 420 + min(i - 10, 4) * 14, 92 if i <= 10 else 58, 54 if i <= 10 else 86) for i in range(25)]
    ck, _ = analyze_conflicts(build_enriched_trajectories({"TRK-K1": solo}, 1280, 720, cal), 1280, 720, cal, enable_single_vehicle_checks=True)
    record("K", "Single-vehicle rollover/loss-of-control detected cleanly", bool(ck and ck[0].event_subtype in ("rollover_suspected", "single_vehicle_incident")), f"status={ck[0].verification_status if ck else None}, subtype={ck[0].event_subtype if ck else None}")

    # L. Moving dashcam global motion compensation
    cam_s = {i: CameraMotionSample(frame_number=i, timestamp_sec=i * 0.1, dx_px=15.0, dy_px=0.0, flow_magnitude_px=15.0, is_moving_camera=True) for i in range(18)}
    cam_sum = CameraMotionSummary(regime="moving_dashcam", is_moving_camera=True, median_bg_flow_px_per_frame=15.0, p90_bg_flow_px_per_frame=15.0, shake_spike_frames=0, analyzed_samples=18)
    cl_enr = build_enriched_trajectories(
        {
            "TRK-L1": [_obs(i, i * 0.1, "TRK-L1", "car", 420 + i * 15, 420) for i in range(18)],
            "TRK-L2": [_obs(i, i * 0.1, "TRK-L2", "car", 560 + i * 15, 420) for i in range(18)],
        },
        1280,
        720,
        cal,
        camera_samples_by_frame=cam_s,
    )
    cl, _ = analyze_conflicts(cl_enr, 1280, 720, cal, camera_samples_by_frame=cam_s, camera_summary=cam_sum)
    record("L", "Dashcam ego-motion pan compensation eliminates drift conflicts", len(cl) == 0, f"conflicts={len(cl)}")

    # M. Tracker ID-switch ambiguity downgraded to UNCERTAIN EVENT (not falsely ACCIDENT CANDIDATE)
    m_a = [_obs(i, i * 0.1, "TRK-M1", "car", 380 + i * 18, 420, 90, 52) for i in range(13)]
    m_handoff = [_obs(i, i * 0.1, "TRK-M3", "car", 380 + i * 18, 420, 90, 52) for i in range(13, 24)]
    m_b = [_obs(i, i * 0.1, "TRK-M2", "car", 600, 260 + i * 14, 90, 52) for i in range(24)]
    cm, _ = analyze_conflicts(build_enriched_trajectories({"TRK-M1": m_a, "TRK-M3": m_handoff, "TRK-M2": m_b}, 1280, 720, cal), 1280, 720, cal, enable_single_vehicle_checks=False)
    not_acc_m = all(c.verification_status != "ACCIDENT CANDIDATE" for c in cm)
    record("M", "Tracker ID-switch ambiguity never escalated to ACCIDENT CANDIDATE", not_acc_m, f"statuses={[c.verification_status for c in cm]}")

    return results


def _compute_binary_metrics(rows: List[Dict[str, Any]], key: str) -> Dict[str, Any]:
    tp = sum(1 for r in rows if r["gt_accident_in_view"] and r[key])
    fp = sum(1 for r in rows if (not r["gt_accident_in_view"]) and r[key])
    tn = sum(1 for r in rows if (not r["gt_accident_in_view"]) and (not r[key]))
    fn = sum(1 for r in rows if r["gt_accident_in_view"] and (not r[key]))
    prec = tp / max(1, tp + fp)
    rec = tp / max(1, tp + fn)
    f1 = (2 * prec * rec) / max(1e-9, prec + rec) if (prec + rec) > 0 else 0.0
    fpr = fp / max(1, fp + tn)
    return {
        "n_clips": len(rows),
        "tp": tp,
        "fp": fp,
        "tn": tn,
        "fn": fn,
        "precision": round(prec, 3),
        "recall": round(rec, 3),
        "f1": round(f1, 3),
        "false_positive_rate": round(fpr, 3),
    }


def main(tracker_type: str = "bytetrack") -> None:
    print("=== CONTROLLED ACCEPTANCE SUITE (TESTS A-M) ===", flush=True)
    acceptance_rows = run_controlled_acceptance_suite()
    (OUT_DIR / "ACCEPTANCE_SUITE_A_TO_M.json").write_text(json.dumps(acceptance_rows, indent=2), encoding="utf-8")

    # Load baseline counts from prior audit for honest before/after comparison
    prior_by_id: Dict[str, Dict[str, str]] = {}
    if PRIOR_VAL.exists():
        with open(PRIOR_VAL, newline="", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                prior_by_id[r["video_id"]] = r

    reg_rows: List[Dict[str, str]] = []
    with open(AUDIT_REG, newline="", encoding="utf-8") as f:
        reg_rows = list(csv.DictReader(f))

    print(f"\n=== REAL VIDEO EVALUATION (tracker={tracker_type}, N={len(reg_rows)} clips) ===", flush=True)
    eval_rows: List[Dict[str, Any]] = []

    for r in reg_rows:
        vid_id = r["video_id"]
        path = Path(r["local_path"])
        gt = CLIP_GROUND_TRUTH.get(vid_id, {"camera_group": "fixed_cctv", "gt_accident_in_view": False, "gt_near_miss_ok": False, "scene": ""})
        prior = prior_by_id.get(vid_id, {})

        if not path.exists():
            print(f"SKIP {vid_id}: missing {path}", flush=True)
            continue

        with tempfile.TemporaryDirectory() as tmp:
            cfg = AnalysisConfigRequest(
                conf_threshold=0.30,
                iou_threshold=0.45,
                min_track_length=8,
                sample_stride=2,
                target_width=960,
                draw_trajectories=False,
                tracker_type=tracker_type,  # type: ignore[arg-type]
            )
            t0 = time.perf_counter()
            res = process_video_pipeline(
                job_id=f"eval_{vid_id}",
                video_path=path,
                job_dir=Path(tmp),
                config=cfg,
            )
            elapsed = time.perf_counter() - t0

        vsum = res.verification_summary or {}
        sc = vsum.get("status_counts", {})
        acc_cand = int(sc.get("ACCIDENT CANDIDATE", 0))
        poss_coll = int(sc.get("POSSIBLE COLLISION", 0))
        near_miss = int(sc.get("NEAR MISS", 0))
        close_int = int(sc.get("CLOSE INTERACTION", 0))
        uncertain = int(sc.get("UNCERTAIN EVENT", 0))
        suppressed_norm = int(vsum.get("suppressed_normal_interactions", 0))
        tracks = res.tracks
        mean_trk_len = round(sum(t.frame_count for t in tracks) / max(1, len(tracks)), 1) if tracks else 0.0
        proc_fps = round(res.video_metadata.processed_frames / max(1e-3, elapsed), 2)

        pred_collision = (acc_cand + poss_coll) > 0
        prior_conflicts = int(prior.get("post_fix_conflicts", 0) or 0)
        prior_poss_coll = int(prior.get("post_fix_possible_collisions", 0) or 0)

        row = {
            "video_id": vid_id,
            "title": r["title"],
            "camera_group": gt["camera_group"],
            "detected_camera_regime": (res.camera_motion or {}).get("regime", "unknown"),
            "duration_sec": res.video_metadata.duration,
            "resolution": res.video_metadata.resolution,
            "processed_frames": res.video_metadata.processed_frames,
            "elapsed_sec": round(elapsed, 2),
            "processing_fps": proc_fps,
            "unique_tracks": len(tracks),
            "mean_track_len_frames": mean_trk_len,
            "gt_accident_in_view": bool(gt["gt_accident_in_view"]),
            "prior_conflicts": prior_conflicts,
            "prior_possible_collisions": prior_poss_coll,
            "new_total_events": len(res.conflicts),
            "accident_candidate_count": acc_cand,
            "possible_collision_count": poss_coll,
            "near_miss_count": near_miss,
            "close_interaction_count": close_int,
            "uncertain_event_count": uncertain,
            "suppressed_normal_count": suppressed_norm,
            "pred_collision_flag": pred_collision,
            "unusual_activities": len(res.unusual_activities),
            "scene_notes": gt["scene"],
        }
        eval_rows.append(row)
        print(
            f"{vid_id} [{gt['camera_group']:14s}] fps={proc_fps:5.2f} trk={len(tracks):2d} "
            f"prior_cnf={prior_conflicts:2d} -> new_ev={len(res.conflicts):2d} "
            f"(AC={acc_cand}, PC={poss_coll}, NM={near_miss}, CI={close_int}, UNC={uncertain}, SUPP={suppressed_norm})",
            flush=True,
        )

    csv_path = OUT_DIR / "REAL_VIDEO_EVALUATION.csv"
    if eval_rows:
        with open(csv_path, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=list(eval_rows[0].keys()))
            writer.writeheader()
            writer.writerows(eval_rows)

    fixed_rows = [r for r in eval_rows if r["camera_group"] == "fixed_cctv"]
    dash_rows = [r for r in eval_rows if r["camera_group"] == "moving_dashcam"]
    summary = {
        "tracker_used": tracker_type,
        "total_clips": len(eval_rows),
        "acceptance_suite_passed": sum(1 for a in acceptance_rows if a["passed"]),
        "acceptance_suite_total": len(acceptance_rows),
        "overall_collision_metrics": _compute_binary_metrics(eval_rows, "pred_collision_flag"),
        "fixed_cctv_metrics": _compute_binary_metrics(fixed_rows, "pred_collision_flag"),
        "moving_dashcam_metrics": _compute_binary_metrics(dash_rows, "pred_collision_flag"),
        "prior_total_conflicts_sum": sum(r["prior_conflicts"] for r in eval_rows),
        "new_total_events_sum": sum(r["new_total_events"] for r in eval_rows),
        "total_suppressed_normal_passes": sum(r["suppressed_normal_count"] for r in eval_rows),
        "dashcam_prior_conflicts_sum": sum(r["prior_conflicts"] for r in dash_rows),
        "dashcam_new_events_sum": sum(r["new_total_events"] for r in dash_rows),
        "mean_fps": round(sum(r["processing_fps"] for r in eval_rows) / max(1, len(eval_rows)), 2),
    }
    (OUT_DIR / "REAL_VIDEO_EVALUATION_SUMMARY.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print("\n=== SUMMARY ===")
    print(json.dumps(summary, indent=2), flush=True)


if __name__ == "__main__":
    trk_arg = sys.argv[1] if len(sys.argv) > 1 else "bytetrack"
    main(trk_arg)
