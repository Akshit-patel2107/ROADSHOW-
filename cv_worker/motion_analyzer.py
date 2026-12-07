"""Lightweight CPU optical-flow camera motion & compensated ROI motion analyzer.

Estimates global background camera translation/rotation via sparse Lucas-Kanade flow
and RANSAC partial affine fitting while masking dynamic YOLO detections. Also stores a
compact (12x16) background-compensated foreground motion-energy grid per frame so the
multi-stage collision verifier can distinguish true physical disturbances from camera
pan/shake or smooth parallel traffic flow without exceeding laptop RAM limits.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence, Tuple

import cv2
import numpy as np


GRID_ROWS = 12
GRID_COLS = 16


@dataclass
class CameraMotionSample:
    frame_number: int
    timestamp_sec: float
    dx_px: float = 0.0
    dy_px: float = 0.0
    scale_delta: float = 0.0
    rotation_deg: float = 0.0
    flow_magnitude_px: float = 0.0
    inlier_ratio: float = 1.0
    is_moving_camera: bool = False
    ego_vx_px_s: float = 0.0
    ego_vy_px_s: float = 0.0
    residual_grid: Optional[np.ndarray] = field(default=None, repr=False)


@dataclass
class CameraMotionSummary:
    regime: str  # "fixed_static" | "camera_shake" | "moving_dashcam" | "unknown"
    is_moving_camera: bool
    median_bg_flow_px_per_frame: float
    p90_bg_flow_px_per_frame: float
    shake_spike_frames: int
    analyzed_samples: int
    notes: List[str] = field(default_factory=list)


class CameraMotionAnalyzer:
    """Computes per-frame background camera motion and compensated residual energy grids."""

    def __init__(self, target_width: int, target_height: int, analysis_width: int = 480) -> None:
        self.target_width = max(1, int(target_width))
        self.target_height = max(1, int(target_height))
        scale = min(1.0, float(analysis_width) / float(self.target_width))
        self.small_w = max(96, int(round(self.target_width * scale)))
        self.small_h = max(72, int(round(self.target_height * scale)))
        self.scale_to_target = float(self.target_width) / float(self.small_w)
        self._prev_gray: Optional[np.ndarray] = None
        self._prev_t: Optional[float] = None
        self._recent_mags: List[float] = []
        self.samples: List[CameraMotionSample] = []

    def update(
        self,
        frame_bgr: np.ndarray,
        frame_number: int,
        timestamp_sec: float,
        dynamic_boxes_norm: Optional[Sequence[Tuple[float, float, float, float]]] = None,
    ) -> CameraMotionSample:
        small_bgr = cv2.resize(frame_bgr, (self.small_w, self.small_h), interpolation=cv2.INTER_AREA)
        gray = cv2.cvtColor(small_bgr, cv2.COLOR_BGR2GRAY)

        if self._prev_gray is None or self._prev_t is None:
            self._prev_gray = gray
            self._prev_t = timestamp_sec
            sample = CameraMotionSample(
                frame_number=frame_number,
                timestamp_sec=timestamp_sec,
                residual_grid=np.zeros((GRID_ROWS, GRID_COLS), dtype=np.uint8),
            )
            self.samples.append(sample)
            return sample

        dt = max(1e-3, float(timestamp_sec - self._prev_t))

        # Build mask excluding moving road users so RANSAC tracks static road/buildings/trees
        bg_mask = np.full((self.small_h, self.small_w), 255, dtype=np.uint8)
        if dynamic_boxes_norm:
            for xn, yn, wn, hn in dynamic_boxes_norm:
                x1 = max(0, int((xn - 0.015) * self.small_w))
                y1 = max(0, int((yn - 0.015) * self.small_h))
                x2 = min(self.small_w, int((xn + wn + 0.015) * self.small_w))
                y2 = min(self.small_h, int((yn + hn + 0.015) * self.small_h))
                if x2 > x1 and y2 > y1:
                    bg_mask[y1:y2, x1:x2] = 0

        # If foreground boxes cover almost everything, fall back to top/border strips
        if int(np.count_nonzero(bg_mask)) < int(0.18 * self.small_w * self.small_h):
            bg_mask[: max(12, int(0.22 * self.small_h)), :] = 255

        pts_prev = cv2.goodFeaturesToTrack(
            self._prev_gray,
            maxCorners=140,
            qualityLevel=0.015,
            minDistance=10,
            mask=bg_mask,
            blockSize=5,
        )

        dx_target = 0.0
        dy_target = 0.0
        scale_delta = 0.0
        rot_deg = 0.0
        flow_mag_target = 0.0
        inlier_ratio = 1.0
        affine_small: Optional[np.ndarray] = None

        if pts_prev is not None and len(pts_prev) >= 8:
            pts_curr, status, _ = cv2.calcOpticalFlowPyrLK(
                self._prev_gray,
                gray,
                pts_prev,
                None,
                winSize=(17, 17),
                maxLevel=3,
                criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 18, 0.03),
            )
            if pts_curr is not None and status is not None:
                good_mask = status.reshape(-1) == 1
                p0 = pts_prev[good_mask].reshape(-1, 2)
                p1 = pts_curr[good_mask].reshape(-1, 2)

                if len(p0) >= 6:
                    M, inliers = cv2.estimateAffinePartial2D(
                        p0,
                        p1,
                        method=cv2.RANSAC,
                        ransacReprojThreshold=2.2,
                        maxIters=200,
                    )
                    if M is not None:
                        affine_small = M
                        if inliers is not None and len(inliers) > 0:
                            inlier_ratio = float(np.mean(inliers))
                            inl_idx = inliers.reshape(-1) == 1
                            deltas = (p1[inl_idx] - p0[inl_idx]) if np.any(inl_idx) else (p1 - p0)
                        else:
                            deltas = p1 - p0

                        med_dx = float(np.median(deltas[:, 0]))
                        med_dy = float(np.median(deltas[:, 1]))
                        dx_target = med_dx * self.scale_to_target
                        dy_target = med_dy * self.scale_to_target
                        flow_mag_target = float(np.hypot(dx_target, dy_target))

                        a = float(M[0, 0])
                        b = float(M[1, 0])
                        scale_est = float(np.hypot(a, b))
                        scale_delta = scale_est - 1.0
                        rot_deg = float(np.degrees(np.arctan2(b, a)))

        # Compute background-compensated pixel residual energy downsampled to (12, 16)
        if affine_small is not None:
            warped_prev = cv2.warpAffine(
                self._prev_gray,
                affine_small,
                (self.small_w, self.small_h),
                flags=cv2.INTER_LINEAR,
                borderMode=cv2.BORDER_REPLICATE,
            )
        else:
            warped_prev = self._prev_gray

        diff = cv2.absdiff(gray, warped_prev)
        # Suppress small lighting/compression noise under 12 intensity levels
        _, diff_thresh = cv2.threshold(diff, 12, 255, cv2.THRESH_TOZERO)
        # Zero out narrow border margin to prevent warp-edge artifacts
        bx = max(4, int(0.03 * self.small_w))
        by = max(4, int(0.03 * self.small_h))
        diff_thresh[:by, :] = 0
        diff_thresh[-by:, :] = 0
        diff_thresh[:, :bx] = 0
        diff_thresh[:, -bx:] = 0

        residual_grid = cv2.resize(
            diff_thresh,
            (GRID_COLS, GRID_ROWS),
            interpolation=cv2.INTER_AREA,
        )

        self._recent_mags.append(flow_mag_target)
        if len(self._recent_mags) > 15:
            self._recent_mags.pop(0)

        rolling_med = float(np.median(self._recent_mags))
        # Moving camera if persistent background displacement > 1.75 px/frame in target space
        # or instantaneous jolt > 4.0 px/frame
        is_moving = rolling_med >= 1.75 or flow_mag_target >= 4.0

        sample = CameraMotionSample(
            frame_number=frame_number,
            timestamp_sec=timestamp_sec,
            dx_px=round(dx_target, 3),
            dy_px=round(dy_target, 3),
            scale_delta=round(scale_delta, 5),
            rotation_deg=round(rot_deg, 3),
            flow_magnitude_px=round(flow_mag_target, 3),
            inlier_ratio=round(inlier_ratio, 3),
            is_moving_camera=is_moving,
            ego_vx_px_s=round(dx_target / dt, 2),
            ego_vy_px_s=round(dy_target / dt, 2),
            residual_grid=residual_grid,
        )
        self.samples.append(sample)
        self._prev_gray = gray
        self._prev_t = timestamp_sec
        return sample

    def sample_by_frame(self) -> Dict[int, CameraMotionSample]:
        return {s.frame_number: s for s in self.samples}

    def summarize(self) -> CameraMotionSummary:
        if len(self.samples) < 3:
            return CameraMotionSummary(
                regime="unknown",
                is_moving_camera=False,
                median_bg_flow_px_per_frame=0.0,
                p90_bg_flow_px_per_frame=0.0,
                shake_spike_frames=0,
                analyzed_samples=len(self.samples),
                notes=["Too few frames to characterize camera motion."],
            )

        mags = np.array([s.flow_magnitude_px for s in self.samples[1:]], dtype=np.float32)
        med = float(np.median(mags))
        p90 = float(np.percentile(mags, 90))
        shake_spikes = int(np.sum(mags >= max(4.5, med * 3.0)))
        moving_frac = float(np.mean([1.0 if s.is_moving_camera else 0.0 for s in self.samples[1:]]))

        notes: List[str] = []
        if med >= 2.2 or moving_frac >= 0.45:
            regime = "moving_dashcam"
            is_moving = True
            notes.append(
                f"Persistent global background optical flow detected (median {med:.2f} px/frame, p90 {p90:.2f} px/frame); trajectory velocities are ego-motion compensated before collision scoring."
            )
        elif shake_spikes >= max(2, int(0.05 * len(mags))) or p90 >= 3.8:
            regime = "camera_shake"
            is_moving = True
            notes.append(
                f"Intermittent camera shake / pan detected ({shake_spikes} spike frame(s), p90 {p90:.2f} px/frame); jitter-affected frames receive stability discounting."
            )
        else:
            regime = "fixed_static"
            is_moving = False
            notes.append(
                f"Camera background is stationary (median residual flow {med:.2f} px/frame)."
            )

        return CameraMotionSummary(
            regime=regime,
            is_moving_camera=is_moving,
            median_bg_flow_px_per_frame=round(med, 3),
            p90_bg_flow_px_per_frame=round(p90, 3),
            shake_spike_frames=shake_spikes,
            analyzed_samples=len(self.samples),
            notes=notes,
        )


def query_roi_motion_energy(
    samples_by_frame: Dict[int, CameraMotionSample],
    frame_numbers: Sequence[int],
    roi_norm: Tuple[float, float, float, float],
) -> Optional[float]:
    """Computes mean compensated foreground residual energy (0..255) inside normalized ROI."""
    if not samples_by_frame or not frame_numbers:
        return None
    x1n, y1n, x2n, y2n = roi_norm
    c1 = max(0, min(GRID_COLS - 1, int(np.floor(x1n * GRID_COLS))))
    c2 = max(c1 + 1, min(GRID_COLS, int(np.ceil(x2n * GRID_COLS))))
    r1 = max(0, min(GRID_ROWS - 1, int(np.floor(y1n * GRID_ROWS))))
    r2 = max(r1 + 1, min(GRID_ROWS, int(np.ceil(y2n * GRID_ROWS))))

    vals: List[float] = []
    for f in frame_numbers:
        samp = samples_by_frame.get(f)
        if samp is None or samp.residual_grid is None:
            continue
        patch = samp.residual_grid[r1:r2, c1:c2]
        if patch.size > 0:
            vals.append(float(np.mean(patch)))

    if not vals:
        return None
    return round(float(np.mean(vals)), 3)
