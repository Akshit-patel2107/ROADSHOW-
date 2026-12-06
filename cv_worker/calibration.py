"""Ground-plane camera calibration & perspective homography utilities."""

from __future__ import annotations

import math
from typing import List, Optional, Tuple

import cv2
import numpy as np

from schemas import CalibrationConfig, CalibrationValidationResult


class GroundPlaneCalibrator:
    """
    Maps road-plane image coordinates (pixel x, y) into approximate real-world meters (X, Y)
    using a validated 4+ point planar homography. Never applies an unvalidated uniform pixel ratio
    across perspective-distorted scenes.
    """

    def __init__(
        self,
        validation: CalibrationValidationResult,
        homography: Optional[np.ndarray] = None,
    ) -> None:
        self.validation = validation
        self.homography = homography

    @property
    def is_calibrated(self) -> bool:
        return self.validation.valid and self.homography is not None

    def image_px_to_world_m(self, x_px: float, y_px: float) -> Optional[Tuple[float, float]]:
        """Transform a ground-contact pixel coordinate (x_px, y_px) to meters (X_m, Y_m)."""
        if not self.is_calibrated or self.homography is None:
            return None
        pt = np.array([[[float(x_px), float(y_px)]]], dtype=np.float64)
        mapped = cv2.perspectiveTransform(pt, self.homography)
        xw = float(mapped[0, 0, 0])
        yw = float(mapped[0, 0, 1])
        if not (math.isfinite(xw) and math.isfinite(yw)):
            return None
        # Reject extreme perspective blow-ups near or above the horizon line
        if abs(xw) > 5000.0 or abs(yw) > 5000.0:
            return None
        return (round(xw, 4), round(yw, 4))


def _are_points_non_collinear(pts: np.ndarray) -> bool:
    """Verify at least 3 points span meaningful 2D area (prevent degenerate homographies)."""
    if len(pts) < 4:
        return False
    # Check polygon / convex hull area relative to bounding box
    hull = cv2.convexHull(pts.astype(np.float32))
    hull_area = float(cv2.contourArea(hull))
    min_xy = pts.min(axis=0)
    max_xy = pts.max(axis=0)
    span_area = float(max(1.0, (max_xy[0] - min_xy[0]) * (max_xy[1] - min_xy[1])))
    return hull_area > 0.05 * span_area


def build_calibrator(
    config: Optional[CalibrationConfig],
    frame_width: int,
    frame_height: int,
) -> GroundPlaneCalibrator:
    """
    Validate user calibration points and build a planar homography if valid.
    Falls back cleanly to uncalibrated_pixel mode with clear diagnostic warnings otherwise.
    """
    if config is None or config.mode == "uncalibrated":
        return GroundPlaneCalibrator(
            validation=CalibrationValidationResult(
                valid=False,
                mode="uncalibrated_pixel",
                quality_label="uncalibrated",
                reprojection_error_m=None,
                point_count=0,
                warnings=[
                    "Camera calibration not configured; distances and speeds are reported in image-space pixel units."
                ],
                message="Uncalibrated pixel-space mode active.",
            )
        )

    pairs = config.point_pairs or []
    if len(pairs) < 4:
        return GroundPlaneCalibrator(
            validation=CalibrationValidationResult(
                valid=False,
                mode="uncalibrated_pixel",
                quality_label="uncalibrated",
                point_count=len(pairs),
                warnings=[
                    f"Calibration requires at least 4 non-collinear ground-plane points (received {len(pairs)}). Automatically fell back to pixel-space analysis."
                ],
                message="Insufficient calibration points; fell back to uncalibrated pixel-space mode.",
            )
        )

    img_pts_list: List[List[float]] = []
    world_pts_list: List[List[float]] = []
    for pair in pairs:
        ix, iy = pair.image_xy
        wx, wy = pair.world_xy_m
        if not (
            math.isfinite(ix)
            and math.isfinite(iy)
            and math.isfinite(wx)
            and math.isfinite(wy)
        ):
            continue
        px_x = ix * frame_width if config.normalized_image_coords else ix
        px_y = iy * frame_height if config.normalized_image_coords else iy
        img_pts_list.append([px_x, px_y])
        world_pts_list.append([wx, wy])

    if len(img_pts_list) < 4:
        return GroundPlaneCalibrator(
            validation=CalibrationValidationResult(
                valid=False,
                mode="uncalibrated_pixel",
                quality_label="uncalibrated",
                point_count=len(img_pts_list),
                warnings=["Calibration contained non-finite coordinates; fell back to pixel-space analysis."],
                message="Invalid calibration coordinates.",
            )
        )

    src = np.array(img_pts_list, dtype=np.float64)
    dst = np.array(world_pts_list, dtype=np.float64)

    if not _are_points_non_collinear(src) or not _are_points_non_collinear(dst):
        return GroundPlaneCalibrator(
            validation=CalibrationValidationResult(
                valid=False,
                mode="uncalibrated_pixel",
                quality_label="poor",
                point_count=len(src),
                warnings=[
                    "Calibration points are nearly collinear or degenerate on the image/ground plane; homography rejected to prevent severe perspective distortion."
                ],
                message="Degenerate calibration geometry; fell back to pixel-space mode.",
            )
        )

    method = cv2.RANSAC if len(src) >= 5 else 0
    H, _mask = cv2.findHomography(src, dst, method=method, ransacReprojThreshold=1.5)
    if H is None or not np.all(np.isfinite(H)):
        return GroundPlaneCalibrator(
            validation=CalibrationValidationResult(
                valid=False,
                mode="uncalibrated_pixel",
                quality_label="poor",
                point_count=len(src),
                warnings=["Could not compute a stable planar homography from the supplied points."],
                message="Homography computation failed; fell back to pixel-space mode.",
            )
        )

    # Check matrix conditioning
    cond = float(np.linalg.cond(H))
    if not math.isfinite(cond) or cond > 1e8:
        return GroundPlaneCalibrator(
            validation=CalibrationValidationResult(
                valid=False,
                mode="uncalibrated_pixel",
                quality_label="poor",
                point_count=len(src),
                warnings=[
                    "Computed homography is numerically ill-conditioned. Spread calibration points across the road plane."
                ],
                message="Ill-conditioned homography rejected; fell back to pixel-space mode.",
            )
        )

    # Compute reprojection error in meters
    projected = cv2.perspectiveTransform(src.reshape(-1, 1, 2), H).reshape(-1, 2)
    errors = np.linalg.norm(projected - dst, axis=1)
    mean_err_m = float(np.mean(errors)) if len(errors) else 0.0

    warnings: List[str] = [
        "Planar homography assumes detected road users touch a flat road surface; elevated vehicle roofs or objects above/far from the calibrated polygon have higher metric uncertainty."
    ]
    if mean_err_m > 1.5:
        quality = "poor"
        warnings.append(
            f"Mean calibration reprojection error is high ({mean_err_m:.2f} m); verify corner points match real-world measurements."
        )
    elif mean_err_m > 0.55:
        quality = "moderate"
    else:
        quality = "high"

    return GroundPlaneCalibrator(
        validation=CalibrationValidationResult(
            valid=True,
            mode="calibrated",
            quality_label=quality,
            reprojection_error_m=round(mean_err_m, 3),
            point_count=len(src),
            homography_matrix=[[round(float(v), 6) for v in row] for row in H.tolist()],
            warnings=warnings,
            message=f"Ground-plane homography calibrated ({len(src)} points, mean error {mean_err_m:.2f} m, quality: {quality}).",
        ),
        homography=H,
    )
