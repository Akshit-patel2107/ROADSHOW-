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
    tracker_type: Literal["bytetrack", "botsort", "ocsort"] = "bytetrack"
    device: Literal["auto", "cpu", "cuda"] = "auto"
    restricted_zones: List[List[Tuple[float, float]]] = Field(default_factory=list)
    calibration: Optional[CalibrationConfig] = None
    enable_road_damage: bool = True
    road_damage_conf_threshold: float = Field(default=0.28, ge=0.10, le=0.90)
    damage_sample_stride: int = Field(default=5, ge=1, le=30)
    expected_direction_deg: Optional[float] = None
    expected_flow_label: Optional[str] = None
    counting_lines: List[Dict[str, Any]] = Field(default_factory=list)
    counting_zones: List[Dict[str, Any]] = Field(default_factory=list)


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
    max_bbox_iou: Optional[float] = None
    geometry_pattern: Optional[str] = None
    post_behavior: Optional[str] = None
    speed_drop_ratio_a: Optional[float] = None
    speed_drop_ratio_b: Optional[float] = None
    heading_deflection_deg: Optional[float] = None
    roi_motion_impulse: Optional[float] = None
    track_stability_score: Optional[float] = None
    occlusion_suspected: bool = False
    id_switch_suspected: bool = False
    fusion_reasons: List[str] = Field(default_factory=list)
    suppression_reasons: List[str] = Field(default_factory=list)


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
    interaction_tier: Optional[str] = None
    verification_status: Optional[str] = None
    event_subtype: Optional[str] = None
    evidence_score: Optional[float] = None
    duration_sec: float = 1.0
    evidence: CvConflictEvidenceSchema


class CvUnusualActivitySchema(BaseModel):
    id: str
    activity_type: Literal[
        "Unusual activity detected",
        "Possible restricted-zone entry",
        "Suspected obstruction",
        "Requires human review",
    ]
    category_label: str
    timestamp: float
    duration_sec: float = 0.0
    frame_number: int
    severity: Literal["low", "moderate", "high", "critical"]
    confidence: float
    track_ids: List[str] = Field(default_factory=list)
    object_classes: List[str] = Field(default_factory=list)
    location_xy: Optional[Tuple[float, float]] = None
    location_xy_norm: Optional[Tuple[float, float]] = None
    description: str
    evidence_screenshot_url: Optional[str] = None
    requires_human_review: bool = True


class CvTrafficIntervalSchema(BaseModel):
    interval_start_sec: float
    interval_end_sec: float
    label: str
    active_vehicles: int
    active_pedestrians: int
    by_class: Dict[str, int] = Field(default_factory=dict)
    density_level: Literal["low", "moderate", "high"]
    dominant_flow: str
    event_count: int = 0


class CvCoverageSchema(BaseModel):
    total_duration_sec: float
    total_frames: int
    analyzed_frames: int
    decoded_through_sec: float
    complete_coverage: bool = True
    chunks_processed: int = 1
    incomplete_reason: Optional[str] = None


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
    processing_fps: Optional[float] = None
    eta_seconds: Optional[float] = None
    device_used: Optional[str] = None
    stage_timings: Optional[Dict[str, int]] = None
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
    unusual_activities: List[CvUnusualActivitySchema] = Field(default_factory=list)
    traffic_intervals: List[CvTrafficIntervalSchema] = Field(default_factory=list)
    coverage: Optional[CvCoverageSchema] = None
    thresholds: Dict[str, Any]
    processing_time_ms: int
    processing_fps: Optional[float] = None
    device_used: Optional[str] = None
    stage_timings: Optional[Dict[str, int]] = None
    warnings: List[str] = Field(default_factory=list)
    annotated_video_ready: bool = False
    snapshot_timestamps_sec: List[float] = Field(default_factory=list)
    camera_motion: Optional[Dict[str, Any]] = None
    model_coverage: Optional[Dict[str, Any]] = None
    verification_summary: Optional[Dict[str, Any]] = None
    road_damage: Optional[Dict[str, Any]] = None
    traffic_intelligence: Optional[Dict[str, Any]] = None
