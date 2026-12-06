"""Pydantic schemas compatible with ROADSHADOW 2.0 Express & TypeScript contracts."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional, Tuple
from pydantic import BaseModel, Field


class CalibrationPointPair(BaseModel):
    """Normalized [0..1] or pixel image point mapped to ground-plane metric coordinates."""

    image_xy: Tuple[float, float]
    world_xy_m: Tuple[float, float]


class CalibrationConfig(BaseModel):
    """Camera calibration payload supporting 4+ point homography or scale validation."""

    mode: Literal["uncalibrated", "calibrated"] = "uncalibrated"
    normalized_image_coords: bool = True
    point_pairs: List[CalibrationPointPair] = Field(default_factory=list)
    reference_segment_px: Optional[Tuple[Tuple[float, float], Tuple[float, float]]] = None
    reference_distance_m: Optional[float] = None
    notes: Optional[str] = None


class CalibrationValidationResult(BaseModel):
    valid: bool
    mode: Literal["calibrated", "uncalibrated_pixel"]
    quality_label: Literal["high", "moderate", "poor", "uncalibrated"]
    reprojection_error_m: Optional[float] = None
    point_count: int = 0
    homography_matrix: Optional[List[List[float]]] = None
    warnings: List[str] = Field(default_factory=list)
    message: str


class AnalysisConfigRequest(BaseModel):
    conf_threshold: float = Field(default=0.30, ge=0.05, le=0.95)
    iou_threshold: float = Field(default=0.45, ge=0.10, le=0.95)
    min_track_length: int = Field(default=10, ge=2, le=120)
    sample_stride: int = Field(default=1, ge=1, le=10)
    target_width: Optional[int] = Field(default=1280, ge=320, le=3840)
    draw_trajectories: bool = True
    device: Literal["auto", "cpu", "cuda"] = "auto"
    calibration: Optional[CalibrationConfig] = None


class BoundingBoxSchema(BaseModel):
    """Normalized [0..1] bounding box matching ROADSHADOW FrameDetection.bbox."""

    x: float
    y: float
    w: float
    h: float


class VelocitySchema(BaseModel):
    vx: float
    vy: float


class FrameDetectionSchema(BaseModel):
    frameNumber: int
    timestampSec: float
    trackingId: str
    objectClass: str
    confidence: float
    bbox: BoundingBoxSchema
    velocityPxPerSec: Optional[VelocitySchema] = None
    modelVersion: str


class TrajectoryPositionSchema(BaseModel):
    frameNumber: int
    timestampSec: float
    cx: float
    cy: float


class TrackedTrajectorySchema(BaseModel):
    trackingId: str
    objectClass: str
    firstFrame: int
    lastFrame: int
    trackingConfidence: float
    positions: List[TrajectoryPositionSchema]
    directionLabel: str


class CvTrackPointSchema(BaseModel):
    frame: int
    t: float
    x: float
    y: float
    w: float
    h: float
    ground_x_px: Optional[float] = None
    ground_y_px: Optional[float] = None
    world_x_m: Optional[float] = None
    world_y_m: Optional[float] = None
    speed_px_per_s: Optional[float] = None
    speed_m_per_s: Optional[float] = None
    accel_px_per_s2: Optional[float] = None


class CvTrackRecordSchema(BaseModel):
    id: str
    class_name: str = Field(alias="class")
    avg_confidence: float
    trajectory: List[CvTrackPointSchema]
    speed_px_per_s: Optional[float] = None
    max_speed_px_per_s: Optional[float] = None
    speed_m_per_s: Optional[float] = None
    speed_kmh: Optional[float] = None
    direction_label: str = "Stationary"
    frame_count: int = 0
    evasive_maneuver_detected: bool = False

    model_config = {"populate_by_name": True}


class CvConflictEvidenceSchema(BaseModel):
    ttc_s: Optional[float] = None
    pet_s: Optional[float] = None
    min_separation_px: Optional[float] = None
    min_separation_m: Optional[float] = None
    relative_speed_px_per_s: Optional[float] = None
    relative_speed_m_per_s: Optional[float] = None
    closing_rate_px_per_s: Optional[float] = None
    closing_rate_m_per_s: Optional[float] = None
    convergence_deg: Optional[float] = None
    evasive_maneuver_detected: bool = False
    abrupt_deceleration_detected: bool = False
    wrong_direction_detected: bool = False
    measurement_mode: Literal["calibrated", "uncalibrated_pixel"] = "uncalibrated_pixel"
    evidence_quality: Literal["high", "moderate", "low"] = "moderate"
    explanation: str
    assumptions: List[str] = Field(default_factory=list)


class CvConflictRecordSchema(BaseModel):
    id: str
    track_a: str
    track_b: str
    types: List[str]
    conflict_type: str
    timestamp: float
    frame_number: int
    ttc: Optional[float] = None
    pet: Optional[float] = None
    severity: Literal["low", "moderate", "high", "critical"]
    risk_score: float
    confidence: float
    location_xy: Optional[Tuple[float, float]] = None
    location_xy_norm: Optional[Tuple[float, float]] = None
    location_world_m: Optional[Tuple[float, float]] = None
    method: str
    measurement_mode: Literal["calibrated", "uncalibrated_pixel"] = "uncalibrated_pixel"
    movement_direction: str
    evidence: CvConflictEvidenceSchema


class CvVideoMetadataSchema(BaseModel):
    fps: float
    width: int
    height: int
    resolution: str
    duration: float
    total_frames: int
    processed_frames: int
    sample_stride: int


class CvDetectionsSummarySchema(BaseModel):
    total_detections: int
    unique_tracks: int
    by_class: Dict[str, int]
    unique_by_class: Dict[str, int]


class CvJobStatusResponse(BaseModel):
    job_id: str
    status: Literal["queued", "processing", "completed", "failed", "cancelled"]
    progress: int = Field(ge=0, le=100)
    stage_message: str
    processed_frames: int = 0
    total_frames: int = 0
    processing_time_ms: int = 0
    error: Optional[str] = None
    warnings: List[str] = Field(default_factory=list)
    created_at: str
    updated_at: str


class CvAnalysisResultSchema(BaseModel):
    job_id: str
    model_version: str
    tracker: str
    video_metadata: CvVideoMetadataSchema
    calibration: CalibrationValidationResult
    detections_summary: CvDetectionsSummarySchema
    tracks: List[CvTrackRecordSchema]
    detections: List[FrameDetectionSchema]
    trajectories: List[TrackedTrajectorySchema]
    conflicts: List[CvConflictRecordSchema]
    thresholds: Dict[str, Any]
    processing_time_ms: int
    warnings: List[str] = Field(default_factory=list)
    annotated_video_ready: bool = False
    snapshot_timestamps_sec: List[float] = Field(default_factory=list)
