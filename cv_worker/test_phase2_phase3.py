"""Unit & validation tests for Phase 2 (Road Damage) and Phase 3 (Traffic Intelligence)."""

from __future__ import annotations

import sys
import unittest
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

import config  # noqa: E402,F401
from calibration import build_calibrator  # noqa: E402
from motion_analyzer import CameraMotionSample  # noqa: E402
from road_damage_analyzer import (  # noqa: E402
    DefectObservation,
    RoadDefectAssociator,
    assess_frame_quality,
    get_road_damage_model,
)
from tracker import TrackedObservation  # noqa: E402
from traffic_intelligence import TrafficConfigInput, analyze_traffic_intelligence  # noqa: E402
from trajectory import build_enriched_trajectories  # noqa: E402


def _obs(frame: int, t: float, tid: str, cls: str, x: float, y: float, w: float = 85.0, h: float = 50.0) -> TrackedObservation:
    return TrackedObservation(
        frame_number=frame,
        timestamp_sec=t,
        track_id=tid,
        object_class=cls,
        confidence=0.9,
        x_norm=x / 1280.0,
        y_norm=y / 720.0,
        w_norm=w / 1280.0,
        h_norm=h / 720.0,
        x_px=x,
        y_px=y,
        w_px=w,
        h_px=h,
    )


class Phase2And3Tests(unittest.TestCase):
    def test_rdd2022_model_loads_exact_four_classes(self) -> None:
        model, resolved = get_road_damage_model()
        self.assertIsNotNone(model, f"Expected rdd2022_yolov8n weights at {resolved}")
        assert model is not None
        names = {int(k): str(v) for k, v in model.names.items()}
        self.assertEqual(
            names,
            {
                0: "longitudinal_crack",
                1: "transverse_crack",
                2: "alligator_crack",
                3: "pothole",
            },
        )

    def test_frame_quality_assessment_flags_dark_blur_glare_and_occlusion(self) -> None:
        dark = np.full((480, 640, 3), 12, dtype=np.uint8)
        q_dark = assess_frame_quality(dark, 0, 0.0)
        self.assertEqual(q_dark.quality_status, "insufficient")
        self.assertIn("low_lighting", q_dark.flags)

        # Crisp textured road pattern
        rng = np.random.default_rng(42)
        sharp = rng.integers(80, 165, size=(480, 640, 3), dtype=np.uint8)
        q_sharp = assess_frame_quality(sharp, 1, 0.2)
        self.assertEqual(q_sharp.quality_status, "suitable")

        # Heavy vehicle occlusion over lower road area
        q_occ = assess_frame_quality(
            sharp,
            2,
            0.4,
            vehicle_boxes_norm=[(0.05, 0.45, 0.85, 0.48)],
        )
        self.assertIn("heavy_vehicle_occlusion", q_occ.flags)

    def test_defect_associator_groups_moving_camera_duplicates_and_separates_severity(self) -> None:
        assoc = RoadDefectAssociator(1280, 720)
        # Simulate camera panning left (-12 px/frame in image coords) over 15 frames while tracking same pothole
        for i in range(15):
            if i > 0:
                assoc.step_camera(CameraMotionSample(frame_number=i, timestamp_sec=i * 0.1, dx_px=-12.0, dy_px=0.0))
            xn = 0.50 - (i * 12.0 / 1280.0)
            assoc.add_observation(
                DefectObservation(
                    frame_number=i,
                    timestamp_sec=i * 0.1,
                    category="pothole",
                    rdd_code="D40",
                    confidence=0.84,
                    x_norm=xn,
                    y_norm=0.62,
                    w_norm=0.14,
                    h_norm=0.10,
                    quality_status="suitable",
                    quality_flags=[],
                )
            )
        # Second observation under dark/blurry degraded quality -> severity MUST be UNKNOWN despite 0.90 confidence
        for j in range(3):
            assoc.add_observation(
                DefectObservation(
                    frame_number=20 + j,
                    timestamp_sec=4.5 + j * 0.1,
                    category="transverse_crack",
                    rdd_code="D10",
                    confidence=0.90,
                    x_norm=0.25,
                    y_norm=0.55,
                    w_norm=0.06,
                    h_norm=0.04,
                    quality_status="insufficient",
                    quality_flags=["low_lighting", "motion_blur"],
                )
            )
        defects = assoc.finalize(is_single_image=False)
        self.assertEqual(len(defects), 2)
        self.assertEqual(defects[0].category, "pothole")
        self.assertEqual(defects[0].observation_count, 15)
        self.assertIn(defects[0].severity, ("MODERATE", "HIGH", "CRITICAL"))
        self.assertEqual(defects[1].category, "transverse_crack")
        self.assertEqual(defects[1].severity, "UNKNOWN")
        self.assertEqual(defects[1].verification_status, "Uncertain - Degraded Visibility")

    def test_traffic_intelligence_counting_congestion_and_direction_gated_wrong_way(self) -> None:
        cal = build_calibrator(None, 1280, 720)
        # 3 eastbound cars cross x=0.50 line once + 1 westbound wrong-way car
        tracks = {
            "TRK-01": [_obs(i, i * 0.5, "TRK-01", "car", 300 + i * 30, 500) for i in range(18)],
            "TRK-02": [_obs(i, i * 0.5, "TRK-02", "truck", 350 + i * 30, 540) for i in range(18)],
            "TRK-03": [_obs(i, i * 0.5, "TRK-03", "bus", 400 + i * 30, 480) for i in range(18)],
            "TRK-WW": [_obs(i, i * 0.5, "TRK-WW", "car", 900 - i * 35, 500) for i in range(18)],
        }
        enr = build_enriched_trajectories(tracks, 1280, 720, cal)

        # Without expected direction -> wrong_way_status MUST be REQUIRES_DIRECTION_CONFIG
        ti_no_dir = analyze_traffic_intelligence(
            enriched_tracks=enr,
            raw_track_count=4,
            frame_width=1280,
            frame_height=720,
            duration_sec=9.0,
            is_calibrated=False,
            traffic_config=TrafficConfigInput(
                counting_lines=[{"id": "mid_v", "label": "Midline", "p1": (0.50, 0.20), "p2": (0.50, 0.90)}],
                expected_direction_deg=None,
            ),
        )
        self.assertEqual(ti_no_dir["total_unique_vehicles"], 4)
        self.assertEqual(ti_no_dir["wrong_way_status"], "REQUIRES_DIRECTION_CONFIG")
        self.assertEqual(len(ti_no_dir["wrong_way_events"]), 0)
        self.assertGreaterEqual(ti_no_dir["counting_lines"][0]["unique_crossings"], 3)

        # With configured Eastbound (0 deg) direction -> TRK-WW flagged cleanly
        ti_east = analyze_traffic_intelligence(
            enriched_tracks=enr,
            raw_track_count=4,
            frame_width=1280,
            frame_height=720,
            duration_sec=9.0,
            is_calibrated=False,
            traffic_config=TrafficConfigInput(
                counting_lines=[{"id": "mid_v", "label": "Midline", "p1": (0.50, 0.20), "p2": (0.50, 0.90)}],
                expected_direction_deg=0.0,
                expected_flow_label="Eastbound",
            ),
        )
        self.assertEqual(ti_east["wrong_way_status"], "ACTIVE")
        self.assertEqual(len(ti_east["wrong_way_events"]), 1)
        self.assertEqual(ti_east["wrong_way_events"][0]["track_id"], "TRK-WW")


if __name__ == "__main__":
    unittest.main()
