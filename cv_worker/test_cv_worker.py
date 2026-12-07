"""Unit and integration smoke tests for ROADSHADOW 2.0 Python CV worker."""

from __future__ import annotations

import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import config  # noqa: E402,F401 - ensures YOLO_CONFIG_DIR is set locally before ultralytics import
from calibration import build_calibrator
from conflict_analyzer import (
    analyze_conflicts,
    build_traffic_intervals,
    detect_unusual_activities,
)
from motion_analyzer import CameraMotionSample, CameraMotionSummary
from schemas import CalibrationConfig, CalibrationPointPair
from tracker import TrackedObservation
from trajectory import build_enriched_trajectories


def _make_obs(
    frame: int,
    t: float,
    tid: str,
    cls: str,
    x_px: float,
    y_px: float,
    w_px: float = 80.0,
    h_px: float = 60.0,
    conf: float = 0.9,
) -> TrackedObservation:
    return TrackedObservation(
        frame_number=frame,
        timestamp_sec=t,
        track_id=tid,
        object_class=cls,
        confidence=conf,
        x_norm=x_px / 1280.0,
        y_norm=y_px / 720.0,
        w_norm=w_px / 1280.0,
        h_norm=h_px / 720.0,
        x_px=x_px,
        y_px=y_px,
        w_px=w_px,
        h_px=h_px,
    )


class CvWorkerTests(unittest.TestCase):
    def test_calibration_rejects_collinear_points(self) -> None:
        cfg = CalibrationConfig(
            mode="calibrated",
            normalized_image_coords=True,
            point_pairs=[
                CalibrationPointPair(image_xy=(0.1, 0.5), world_xy_m=(0.0, 0.0)),
                CalibrationPointPair(image_xy=(0.3, 0.5), world_xy_m=(4.0, 0.0)),
                CalibrationPointPair(image_xy=(0.6, 0.5), world_xy_m=(8.0, 0.0)),
                CalibrationPointPair(image_xy=(0.9, 0.5), world_xy_m=(12.0, 0.0)),
            ],
        )
        cal = build_calibrator(cfg, 1280, 720)
        self.assertFalse(cal.is_calibrated)
        self.assertEqual(cal.validation.mode, "uncalibrated_pixel")

    def test_calibration_accepts_valid_road_quad(self) -> None:
        cfg = CalibrationConfig(
            mode="calibrated",
            normalized_image_coords=False,
            point_pairs=[
                CalibrationPointPair(image_xy=(200.0, 600.0), world_xy_m=(0.0, 0.0)),
                CalibrationPointPair(image_xy=(1080.0, 600.0), world_xy_m=(12.0, 0.0)),
                CalibrationPointPair(image_xy=(900.0, 320.0), world_xy_m=(12.0, 18.0)),
                CalibrationPointPair(image_xy=(380.0, 320.0), world_xy_m=(0.0, 18.0)),
            ],
        )
        cal = build_calibrator(cfg, 1280, 720)
        self.assertTrue(cal.is_calibrated)
        self.assertEqual(cal.validation.mode, "calibrated")
        self.assertIsNotNone(cal.validation.reprojection_error_m)
        err_m = cal.validation.reprojection_error_m
        assert err_m is not None
        self.assertLess(err_m, 0.2)

    def test_conflict_analyzer_rejects_receding_or_static_pairs(self) -> None:
        cal = build_calibrator(None, 1280, 720)
        tracks = {
            "TRK-0001": [_make_obs(i, i * 0.1, "TRK-0001", "car", 500 - i * 10, 400) for i in range(12)],
            "TRK-0002": [_make_obs(i, i * 0.1, "TRK-0002", "person", 540 + i * 5, 400) for i in range(12)],
        }
        enriched = build_enriched_trajectories(tracks, 1280, 720, cal)
        conflicts, _ = analyze_conflicts(enriched, 1280, 720, cal)
        self.assertEqual(len(conflicts), 0)

    def test_conflict_analyzer_detects_crossing_pedestrian_vehicle_and_valid_ttc_pet(self) -> None:
        cal = build_calibrator(None, 1280, 720)
        # Car moves Eastbound along y=440, Pedestrian crosses Northbound at x=620
        car_obs = [_make_obs(i, i * 0.1, "TRK-0001", "car", 420 + i * 20, 400, 90, 50) for i in range(15)]
        ped_obs = [_make_obs(i, i * 0.1, "TRK-0002", "person", 605, 520 - i * 10, 30, 70) for i in range(15)]
        enriched = build_enriched_trajectories({"TRK-0001": car_obs, "TRK-0002": ped_obs}, 1280, 720, cal)
        conflicts, _ = analyze_conflicts(enriched, 1280, 720, cal)
        self.assertGreaterEqual(len(conflicts), 1)
        c = conflicts[0]
        self.assertEqual(c.conflict_type, "Pedestrian versus vehicle")
        self.assertIsNotNone(c.ttc)
        self.assertTrue(math.isfinite(c.ttc or 0.0))
        self.assertGreater(c.ttc or 0.0, 0.0)
        self.assertIn(c.severity, ("high", "critical", "moderate", "low"))

    def test_unusual_activities_and_long_duration_intervals_without_double_count(self) -> None:
        cal = build_calibrator(None, 1280, 720)
        # 3 eastbound cars establish dominant flow; 1 car drives westbound (counter-flow); 1 stationary car in mid lane
        tracks = {
            "TRK-0001": [_make_obs(i, i * 0.5, "TRK-0001", "car", 200 + i * 35, 360) for i in range(12)],
            "TRK-0002": [_make_obs(i, i * 0.5, "TRK-0002", "car", 220 + i * 35, 420) for i in range(12)],
            "TRK-0003": [_make_obs(i, i * 0.5, "TRK-0003", "car", 240 + i * 35, 480) for i in range(12)],
            "TRK-0004": [_make_obs(i, i * 0.5, "TRK-0004", "car", 900 - i * 35, 360) for i in range(12)],
            "TRK-0005": [_make_obs(i, i * 0.5, "TRK-0005", "truck", 600, 500) for i in range(12)],
        }
        enriched = build_enriched_trajectories(tracks, 1280, 720, cal)
        unusual = detect_unusual_activities(enriched, 1280, 720, 4000.0)
        cats = [u.activity_type for u in unusual]
        self.assertIn("Unusual activity detected", cats)
        self.assertIn("Suspected obstruction", cats)
        for u in unusual:
            self.assertTrue(u.requires_human_review)
            self.assertNotIn("criminal", u.description.lower())

        intervals = build_traffic_intervals(enriched, [], unusual, 7200.0)
        self.assertEqual(len(intervals), 2)  # Hourly aggregation for 2h video
        self.assertEqual(intervals[0].active_vehicles, 5)  # Deduplicated per track ID

    def test_rejects_pedestrian_only_passby_and_tiny_horizon_or_lane_pass_false_positives(self) -> None:
        cal = build_calibrator(None, 1280, 720)
        # 1. Two pedestrians crossing close by on a sidewalk must NOT trigger a vehicle conflict
        ped_a = [_make_obs(i, i * 0.1, "TRK-P1", "person", 400 + i * 8, 420, 32, 72) for i in range(12)]
        ped_b = [_make_obs(i, i * 0.1, "TRK-P2", "person", 490 - i * 8, 425, 32, 72) for i in range(12)]
        enr_ped = build_enriched_trajectories({"TRK-P1": ped_a, "TRK-P2": ped_b}, 1280, 720, cal)
        c_ped, _ = analyze_conflicts(enr_ped, 1280, 720, cal)
        self.assertEqual(len(c_ped), 0)

        # 2. Tiny horizon cars (< 24px) must NOT produce noisy micro-box false conflicts
        tiny_a = [_make_obs(i, i * 0.1, "TRK-T1", "car", 500 + i * 2, 180, 18, 14) for i in range(12)]
        tiny_b = [_make_obs(i, i * 0.1, "TRK-T2", "car", 560 - i * 2, 182, 18, 14) for i in range(12)]
        enr_tiny = build_enriched_trajectories({"TRK-T1": tiny_a, "TRK-T2": tiny_b}, 1280, 720, cal)
        c_tiny, _ = analyze_conflicts(enr_tiny, 1280, 720, cal)
        self.assertEqual(len(c_tiny), 0)

        # 3. Stationary parked cars with small night-time bbox jitter must NOT pair as a conflict
        parked_a = [
            _make_obs(i, i * 0.1, "TRK-S1", "car", 420 + (2 if i % 2 == 0 else -2), 450, 100, 60)
            for i in range(12)
        ]
        parked_b = [
            _make_obs(i, i * 0.1, "TRK-S2", "car", 495 + (-2 if i % 2 == 0 else 2), 452, 100, 60)
            for i in range(12)
        ]
        enr_parked = build_enriched_trajectories({"TRK-S1": parked_a, "TRK-S2": parked_b}, 1280, 720, cal)
        c_parked, _ = analyze_conflicts(enr_parked, 1280, 720, cal)
        self.assertEqual(len(c_parked), 0)

    def test_parallel_overtaking_and_adjacent_oncoming_bbox_overlap_not_classified_as_accident(self) -> None:
        cal = build_calibrator(None, 1280, 720)
        # Parallel vehicles overtaking in adjacent lanes with transient visual box overlap & smooth continuation
        car_slow = [_make_obs(i, i * 0.1, "TRK-A1", "car", 300 + i * 14, 420, 95, 55) for i in range(25)]
        car_fast = [_make_obs(i, i * 0.1, "TRK-A2", "car", 220 + i * 24, 455, 100, 60) for i in range(25)]
        enr_overtake = build_enriched_trajectories({"TRK-A1": car_slow, "TRK-A2": car_fast}, 1280, 720, cal)
        conflicts, _ = analyze_conflicts(enr_overtake, 1280, 720, cal)
        accident_like = [
            c for c in conflicts if c.verification_status in ("ACCIDENT CANDIDATE", "POSSIBLE COLLISION")
        ]
        self.assertEqual(len(accident_like), 0)

        # Opposing lanes clearly laterally separated passing cleanly without collision
        opp_a = [_make_obs(i, i * 0.1, "TRK-O1", "car", 300 + i * 18, 340, 90, 50) for i in range(20)]
        opp_b = [_make_obs(i, i * 0.1, "TRK-O2", "car", 700 - i * 18, 435, 90, 50) for i in range(20)]
        enr_opp = build_enriched_trajectories({"TRK-O1": opp_a, "TRK-O2": opp_b}, 1280, 720, cal)
        c_opp, _ = analyze_conflicts(enr_opp, 1280, 720, cal)
        self.assertEqual(len(c_opp), 0)

    def test_rear_end_collision_with_abrupt_halt_verified_as_accident_candidate(self) -> None:
        cal = build_calibrator(None, 1280, 720)
        # Lead car moves slow/brakes to halt at x=600, chasing car slams into x=600 at t=1.2s and halts/lingers
        lead = []
        chase = []
        for i in range(28):
            t = i * 0.1
            lx = 560 + min(i, 12) * 3.5
            if i <= 12:
                cx = 360 + i * 19.5
            else:
                cx = 360 + 12 * 19.5 + min(i - 12, 2) * 1.5
            lead.append(_make_obs(i, t, "TRK-C1", "car", lx, 420, 95, 55))
            chase.append(_make_obs(i, t, "TRK-C2", "car", cx, 422, 95, 55))
        enriched = build_enriched_trajectories({"TRK-C1": lead, "TRK-C2": chase}, 1280, 720, cal)
        conflicts, _ = analyze_conflicts(enriched, 1280, 720, cal, enable_single_vehicle_checks=False)
        self.assertGreaterEqual(len(conflicts), 1)
        self.assertIn(conflicts[0].verification_status, ("ACCIDENT CANDIDATE", "POSSIBLE COLLISION"))
        self.assertEqual(conflicts[0].event_subtype, "rear_end_collision")

    def test_side_impact_rolling_deflection_without_full_stop_still_detected(self) -> None:
        cal = build_calibrator(None, 1280, 720)
        # Car A moves Eastbound, hits Car B moving Southbound at t=1.2s, deflecting Car B diagonally without stopping completely
        car_a = []
        car_b = []
        for i in range(26):
            t = i * 0.1
            if i <= 12:
                ax, ay = 360 + i * 20, 420
                bx, by = 605, 180 + i * 20
            else:
                dt_after = i - 12
                ax, ay = 600 + dt_after * 6, 420 + dt_after * 5  # slower & deflected SE
                bx, by = 605 + dt_after * 12, 420 + dt_after * 8  # deflected East/SE after impact
            car_a.append(_make_obs(i, t, "TRK-S_A", "car", ax, ay, 90, 52))
            car_b.append(_make_obs(i, t, "TRK-S_B", "car", bx, by, 84, 52))
        enriched = build_enriched_trajectories({"TRK-S_A": car_a, "TRK-S_B": car_b}, 1280, 720, cal)
        conflicts, _ = analyze_conflicts(enriched, 1280, 720, cal, enable_single_vehicle_checks=False)
        self.assertGreaterEqual(len(conflicts), 1)
        self.assertIn(conflicts[0].verification_status, ("ACCIDENT CANDIDATE", "POSSIBLE COLLISION"))

    def test_camera_motion_compensation_suppresses_dashcam_static_scene_drift(self) -> None:
        cal = build_calibrator(None, 1280, 720)
        # Background pans +15px/frame right (e.g. moving dashcam); both cars stay steady relative to road
        cam_samples = {
            i: CameraMotionSample(
                frame_number=i,
                timestamp_sec=i * 0.1,
                dx_px=15.0,
                dy_px=0.0,
                flow_magnitude_px=15.0,
                is_moving_camera=True,
            )
            for i in range(18)
        }
        cam_summary = CameraMotionSummary(
            regime="moving_dashcam",
            is_moving_camera=True,
            median_bg_flow_px_per_frame=15.0,
            p90_bg_flow_px_per_frame=15.0,
            shake_spike_frames=0,
            analyzed_samples=18,
        )
        # In raw pixel coords, both cars appear to shift by +15px/frame identically (no true closing!)
        car1 = [_make_obs(i, i * 0.1, "TRK-D1", "car", 420 + i * 15, 420, 90, 52) for i in range(18)]
        car2 = [_make_obs(i, i * 0.1, "TRK-D2", "car", 560 + i * 15, 420, 90, 52) for i in range(18)]
        enriched = build_enriched_trajectories(
            {"TRK-D1": car1, "TRK-D2": car2},
            1280,
            720,
            cal,
            camera_samples_by_frame=cam_samples,
        )
        # Compensated speeds should be ~0 px/s instead of 150 px/s
        self.assertLess(enriched["TRK-D1"].median_speed_px_s or 0.0, 5.0)
        conflicts, _ = analyze_conflicts(
            enriched,
            1280,
            720,
            cal,
            camera_samples_by_frame=cam_samples,
            camera_summary=cam_summary,
        )
        self.assertEqual(len(conflicts), 0)

    def test_single_vehicle_isolated_crash_vs_traffic_signal_queue_guard(self) -> None:
        cal = build_calibrator(None, 1280, 720)
        # Isolated vehicle accelerates then crashes & deflects sharply while road is open
        solo_pts = []
        for i in range(25):
            if i <= 10:
                x, y, w, h = 220 + i * 24, 420, 92, 54
            else:
                k = i - 10
                x, y, w, h = 460 + min(k, 2) * 3, 420 + min(k, 4) * 14, 58, 86  # abrupt halt + spin/rollover aspect flip
            solo_pts.append(_make_obs(i, i * 0.1, "TRK-SOLO", "car", x, y, w, h))
        enr_solo = build_enriched_trajectories({"TRK-SOLO": solo_pts}, 1280, 720, cal)
        c_solo, _ = analyze_conflicts(enr_solo, 1280, 720, cal, enable_single_vehicle_checks=True)
        self.assertGreaterEqual(len(c_solo), 1)
        self.assertIn(c_solo[0].event_subtype, ("rollover_suspected", "single_vehicle_incident"))

        # Now add 2 other neighboring cars slowing down together (red light queue!) -> must NOT alert single-vehicle crash
        q1 = [_make_obs(i, i * 0.1, "TRK-Q1", "car", 220 + (i * 18 if i <= 10 else 180 + (i - 10) * 2), 340, 90, 52) for i in range(25)]
        q2 = [_make_obs(i, i * 0.1, "TRK-Q2", "car", 220 + (i * 18 if i <= 10 else 180 + (i - 10) * 2), 500, 90, 52) for i in range(25)]
        enr_queue = build_enriched_trajectories({"TRK-SOLO": solo_pts, "TRK-Q1": q1, "TRK-Q2": q2}, 1280, 720, cal)
        c_queue, _ = analyze_conflicts(enr_queue, 1280, 720, cal, enable_single_vehicle_checks=True)
        single_alerts = [c for c in c_queue if c.event_subtype in ("rollover_suspected", "single_vehicle_incident")]
        self.assertEqual(len(single_alerts), 0)

if __name__ == "__main__":
    unittest.main()
