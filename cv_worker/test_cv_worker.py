"""Unit and integration smoke tests for ROADSHADOW 2.0 Python CV worker."""

from __future__ import annotations

import math
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import config  # noqa: E402,F401 - ensures YOLO_CONFIG_DIR is set locally before ultralytics import
from calibration import build_calibrator
from conflict_analyzer import analyze_conflicts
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


if __name__ == "__main__":
    unittest.main()
