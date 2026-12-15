export type UserRole = 'ADMINISTRATOR' | 'ANALYST' | 'VIEWER';

export type RiskCategory = 'Low' | 'Medium' | 'High' | 'Critical';

export type ConflictType =
  | 'Possible collision'
  | 'Suspected accident'
  | 'Motorcycle versus turning car'
  | 'Pedestrian versus vehicle'
  | 'Unsafe merging'
  | 'Crossing conflict'
  | 'Wrong-direction movement'
  | 'Sudden braking'
  | 'Vehicle intersection conflict'
  | 'Other potential conflict';

export type ValidationStatus =
  | 'Pending review'
  | 'Verified'
  | 'False positive'
  | 'Uncertain'
  | 'Under investigation';

export type LocationType =
  | 'Intersection'
  | 'Highway'
  | 'School zone'
  | 'Hospital zone'
  | 'Commercial road'
  | 'Residential road'
  | 'Pedestrian crossing'
  | 'Other';

export type CameraStatus =
  | 'Active'
  | 'Inactive'
  | 'Offline'
  | 'Maintenance'
  | 'Not connected';

export type ProcessingStatus =
  | 'Draft'
  | 'Uploading'
  | 'Uploaded'
  | 'Queued'
  | 'Preparing Video'
  | 'Fast Scan'
  | 'Detailed Analysis'
  | 'Analyzing'
  | 'Processing'
  | 'AI Analysis'
  | 'Saving Results'
  | 'Completed'
  | 'Failed'
  | 'Cancelled';

export type AnalysisQualityMode = 'fast' | 'balanced' | 'detailed';

export interface SegmentProgressSummary {
  segmentIndex: number;
  startSec: number;
  endSec: number;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  framesSent?: number;
  prepMs?: number;
  modelMs?: number;
  errorMessage?: string;
}

export interface ProcessingTimings {
  preparationMs: number;
  fastScanMs: number;
  detailedAnalysisMs: number;
  mergeMs: number;
  totalMs: number;
  cacheHit: boolean;
  framesAnalyzed: number;
  segmentsTotal: number;
  segmentsCompleted: number;
  segmentsFailed: number;
  detailedMomentsRefined: number;
}

export type EngineMode = 'GEMINI_AI' | 'CV_SERVICE' | 'DEVELOPMENT_FALLBACK' | 'DEMONSTRATION';

export type VerificationStatusLabel =
  | 'NORMAL TRAFFIC'
  | 'CLOSE INTERACTION'
  | 'NEAR MISS'
  | 'POSSIBLE COLLISION'
  | 'ACCIDENT CANDIDATE'
  | 'UNCERTAIN EVENT';

export type MeasurementQuality =
  | 'calibrated'
  | 'uncalibrated_pixel'
  | 'partial_occlusion';

export type DetectedObjectClass =
  | 'person'
  | 'bicycle'
  | 'motorcycle'
  | 'scooter'
  | 'car'
  | 'bus'
  | 'truck'
  | 'auto_rickshaw'
  | 'other_vehicle';

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  role: UserRole;
  orgId?: string;
  orgRole?: OrgRole;
  orgName?: string;
  notifyCriticalEvents: boolean;
  notifyJobCompletion: boolean;
  notifyWeeklySummary: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Project {
  id: string;
  ownerId: string;
  name: string;
  locationSummary?: string;
  selectedCameraId?: string;
  description: string;
  startDate: string;
  endDate?: string;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
}

export interface RoadLocation {
  id: string;
  projectId: string;
  ownerId: string;
  name: string;
  address: string;
  city: string;
  state: string;
  country: string;
  latitude: number;
  longitude: number;
  locationType: LocationType;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface Camera {
  id: string;
  projectId: string;
  locationId: string;
  ownerId: string;
  name: string;
  cameraType: string;
  direction: string;
  resolution: string;
  frameRate?: number;
  installationDate?: string;
  status: CameraStatus;
  description: string;
  rtspAdapterEnabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface BoundingBox {
  /** Normalized 0..1 coordinates relative to frame width/height */
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FrameDetection {
  frameNumber: number;
  timestampSec: number;
  trackingId: string;
  objectClass: DetectedObjectClass;
  confidence: number;
  bbox: BoundingBox;
  velocityPxPerSec?: { vx: number; vy: number };
  modelVersion: string;
}

export interface TrackedTrajectory {
  trackingId: string;
  objectClass: DetectedObjectClass;
  firstFrame: number;
  lastFrame: number;
  trackingConfidence: number;
  positions: Array<{ frameNumber: number; timestampSec: number; cx: number; cy: number }>;
  directionLabel: string;
}

export interface CvTrackPoint {
  frame: number;
  t: number;
  x: number;
  y: number;
  w: number;
  h: number;
  ground_x_px?: number | null;
  ground_y_px?: number | null;
  world_x_m?: number | null;
  world_y_m?: number | null;
  speed_px_per_s?: number | null;
  speed_m_per_s?: number | null;
  accel_px_per_s2?: number | null;
}

export interface CvTrackRecord {
  id: string;
  class: DetectedObjectClass | string;
  avg_confidence: number;
  trajectory: CvTrackPoint[];
  speed_px_per_s: number | null;
  max_speed_px_per_s?: number | null;
  speed_m_per_s?: number | null;
  speed_kmh?: number | null;
  direction_label?: string;
  frame_count?: number;
  evasive_maneuver_detected?: boolean;
}

export interface CvConflictEvidence {
  ttc_s?: number | null;
  pet_s?: number | null;
  min_separation_px?: number | null;
  min_separation_m?: number | null;
  relative_speed_px_per_s?: number | null;
  relative_speed_m_per_s?: number | null;
  closing_rate_px_per_s?: number | null;
  closing_rate_m_per_s?: number | null;
  convergence_deg?: number | null;
  evasive_maneuver_detected?: boolean;
  abrupt_deceleration_detected?: boolean;
  wrong_direction_detected?: boolean;
  measurement_mode?: 'calibrated' | 'uncalibrated_pixel';
  evidence_quality?: 'high' | 'moderate' | 'low';
  explanation?: string;
  assumptions?: string[];
  max_bbox_iou?: number | null;
  geometry_pattern?: string | null;
  post_behavior?: string | null;
  speed_drop_ratio_a?: number | null;
  speed_drop_ratio_b?: number | null;
  heading_deflection_deg?: number | null;
  roi_motion_impulse?: number | null;
  track_stability_score?: number | null;
  occlusion_suspected?: boolean;
  id_switch_suspected?: boolean;
  fusion_reasons?: string[];
  suppression_reasons?: string[];
}

export interface CvConflictRecord {
  id?: string;
  track_a: string;
  track_b: string;
  types: [string, string] | string[];
  conflict_type?: string;
  timestamp: number;
  frame_number?: number;
  ttc: number | null;
  pet: number | null;
  severity: 'low' | 'moderate' | 'medium' | 'high' | 'critical';
  risk_score?: number;
  confidence?: number;
  location_xy: [number, number] | null;
  location_xy_norm?: [number, number] | null;
  location_world_m?: [number, number] | null;
  method: string;
  measurement_mode?: 'calibrated' | 'uncalibrated_pixel';
  movement_direction?: string;
  interaction_tier?: string;
  verification_status?: VerificationStatusLabel | string;
  event_subtype?: string;
  evidence_score?: number;
  duration_sec?: number;
  evidence?: CvConflictEvidence;
}

export interface UnusualActivityRecord {
  id: string;
  activity_type:
    | 'Unusual activity detected'
    | 'Possible restricted-zone entry'
    | 'Suspected obstruction'
    | 'Requires human review';
  category_label: string;
  timestamp: number;
  duration_sec: number;
  frame_number: number;
  severity: 'low' | 'moderate' | 'high' | 'critical';
  confidence: number;
  track_ids: string[];
  object_classes: string[];
  location_xy?: [number, number] | null;
  location_xy_norm?: [number, number] | null;
  description: string;
  evidence_screenshot_url?: string;
  requires_human_review: boolean;
}

export interface TrafficIntervalStat {
  interval_start_sec: number;
  interval_end_sec: number;
  label: string;
  active_vehicles: number;
  active_pedestrians: number;
  by_class: Record<string, number>;
  density_level: 'low' | 'moderate' | 'high';
  dominant_flow: string;
  event_count: number;
}

export interface VideoCoverageSummary {
  total_duration_sec: number;
  total_frames: number;
  analyzed_frames: number;
  decoded_through_sec: number;
  complete_coverage: boolean;
  chunks_processed: number;
  incomplete_reason?: string | null;
}

export interface RoadshadowAiVideoSummary {
  generatedAt: string;
  generatorMode: 'local_deterministic_cv' | 'local_cv_plus_gemini';
  coverageComplete: boolean;
  coverageNote: string;
  executiveSummary: string;
  videoOverview: {
    fileName: string;
    durationSec: number;
    resolution: string;
    fps: number;
    cameraIdentifier: string;
    analysisStartedAt: string;
    analysisCompletedAt: string;
    totalTrackedVehicles: number;
    totalPedestrians: number;
    totalDetectedEvents: number;
  };
  majorIncidents: Array<{
    id: string;
    category: string;
    timestampSec: number;
    timestampLabel: string;
    durationSec: number;
    severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
    confidenceScore: number;
    objectsInvolved: string[];
    trackIds: string[];
    description: string;
    evidenceImageUrl?: string;
    ttcSec: number | null;
    petSec: number | null;
    minSeparationText: string;
    verificationStatus: string;
    verificationStateLabel?: VerificationStatusLabel;
    eventSubtype?: string;
    fusionReasons?: string[];
  }>;
  chronologicalTimeline: Array<{
    id: string;
    timestampSec: number;
    endTimestampSec?: number;
    timestampLabel: string;
    kind: 'normal_traffic' | 'conflict_incident' | 'unusual_activity' | 'hourly_summary';
    severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
    title: string;
    description: string;
    evidenceImageUrl?: string;
  }>;
  safetyAnalysis: {
    mostConcerningEventId: string | null;
    mostConcerningTitle: string;
    whyFlagged: string;
    roadUsersInvolved: string[];
    collisionRiskIndicatorsAvailable: boolean;
    supportingEvidence: string[];
    humanVerificationRequired: boolean;
  };
  unusualActivityReport: UnusualActivityRecord[];
  trafficStatistics: {
    cars: number;
    motorcycles: number;
    buses: number;
    trucks: number;
    bicycles: number;
    pedestrians: number;
    otherVehicles: number;
    totalTrackedObjects: number;
    totalFlaggedEvents: number;
    totalUnusualActivities: number;
    intervals: TrafficIntervalStat[];
    hourlySummaries: TrafficIntervalStat[];
  };
  recommendations: Array<{
    title: string;
    rationale: string;
    isAutomatedRecommendation: true;
    requiresEngineeringReview: true;
  }>;
  roadDamageAnalysis?: {
    inspectionStatus: string;
    uniqueDefects: number;
    countsByCategory: Record<string, number>;
    countsBySeverity: Record<string, number>;
    limitationsNote: string;
    topDefects: Array<{
      defectId: string;
      category: string;
      severity: string;
      confidence: number;
      timestampSec: number;
      observationCount: number;
    }>;
  };
  trafficOverviewExtended?: {
    overallDensityLevel: string;
    peakConcurrentVehicles: number;
    congestionEventsCount: number;
    wrongWayStatus: string;
    wrongWayCount: number;
    suddenBrakingCount: number;
    measurementDisclaimer: string;
  };
  riskInsights?: {
    isExperimentalModel: true;
    riskCategory: ExperimentalRiskCategory;
    riskScore: number | null;
    dataCompletenessPct: number;
    suggestedNextAction: string;
    contributingFactors: Array<{ factor: string; source: string; detail: string; points: number }>;
  };
  consistencyAudit?: {
    passed: boolean;
    warnings: string[];
    checkedAt: string;
  };
}

export type RoadDefectCategory =
  | 'longitudinal_crack'
  | 'transverse_crack'
  | 'alligator_crack'
  | 'pothole';

export type RoadDefectSeverity = 'LOW' | 'MODERATE' | 'HIGH' | 'CRITICAL' | 'UNKNOWN';

export interface RoadDefectRecord {
  id: string;
  defectId: string;
  videoId: string;
  projectId: string;
  locationId: string;
  ownerId: string;
  category: RoadDefectCategory | string;
  rddCode: string;
  displayLabel: string;
  firstTimestampSec: number;
  lastTimestampSec: number;
  bestTimestampSec: number;
  bestFrameNumber: number;
  observationCount: number;
  peakConfidence: number;
  meanConfidence: number;
  bbox: { x: number; y: number; w: number; h: number };
  areaRatio: number;
  inDrivingPath: boolean;
  severity: RoadDefectSeverity;
  severityReason: string;
  verificationStatus: string;
  qualityFlags: string[];
  evidenceFrameNumbers: number[];
  evidenceScreenshotUrl?: string;
  requiresHumanInspection: boolean;
  analystNotes?: string;
  reviewedBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface VideoRoadDamageSummary {
  status: string;
  modelName: string;
  modelBenchmark?: string;
  supportedCategories: string[];
  unsupportedCategories: string[];
  inspectionStatus: string;
  sampledFrames: number;
  suitableFrames: number;
  degradedFrames: number;
  insufficientFrames: number;
  skippedCorruptFrames: number;
  rawDefectObservations: number;
  uniqueDefects: number;
  duplicatesGrouped: number;
  qualityFlags: string[];
  countsByCategory: Record<string, number>;
  countsBySeverity: Record<string, number>;
  limitationsNote: string;
  defects: RoadDefectRecord[];
}

export interface TrafficIntelligenceRecord {
  videoId: string;
  projectId?: string;
  locationId?: string;
  totalUniqueVehicles: number;
  totalUniquePedestrians: number;
  countsByClass: Record<string, number>;
  countsByDirection: Record<string, number>;
  identityCompleteness: {
    complete: boolean;
    discardedShortTracklets: number;
    fragmentationRatio: number;
    note: string;
  };
  countingLines: Array<{
    line_id: string;
    label: string;
    unique_crossings: number;
    by_direction: Record<string, number>;
    by_class: Record<string, number>;
  }>;
  virtualZones: Array<{
    zone_id: string;
    label: string;
    unique_entered: number;
    unique_exited: number;
  }>;
  overallDensityLevel: 'LOW' | 'MODERATE' | 'HIGH' | 'VERY HIGH';
  peakConcurrentVehicles: number;
  peakOccupancyRatio: number;
  densityTimeline: Array<{
    start_sec: number;
    end_sec: number;
    active_vehicles: number;
    active_pedestrians: number;
    occupancy_ratio: number;
    density_level: string;
  }>;
  congestionEvents: Array<{
    id: string;
    status: string;
    start_timestamp_sec: number;
    end_timestamp_sec: number;
    duration_sec: number;
    estimated_queue_size: number;
    confidence: number;
    reason: string;
  }>;
  wrongWayStatus: 'ACTIVE' | 'REQUIRES_DIRECTION_CONFIG';
  wrongWayNote: string;
  wrongWayEvents: Array<{
    id: string;
    track_id: string;
    object_class: string;
    expected_direction: string;
    observed_direction: string;
    opposition_deg: number;
    timestamp_sec: number;
    confidence: number;
    explanation: string;
  }>;
  suddenBrakingEvents: Array<{
    id: string;
    track_id: string;
    object_class: string;
    timestamp_sec: number;
    frame_number: number;
    label: string;
    drop_pct: number;
    confidence: number;
    note: string;
  }>;
  abruptManeuverEvents: Array<{
    id: string;
    track_id: string;
    object_class: string;
    timestamp_sec: number;
    frame_number: number;
    label: string;
    confidence: number;
  }>;
  nearMissCount: number;
  measurementDisclaimer: string;
}

export type ExperimentalRiskCategory =
  | 'LOW'
  | 'MODERATE'
  | 'HIGH'
  | 'VERY HIGH'
  | 'INSUFFICIENT DATA';

export interface RoadRiskAssessmentRecord {
  id: string;
  scopeType: 'video' | 'location' | 'project';
  scopeId: string;
  scopeName: string;
  projectId: string;
  locationId?: string;
  videoId?: string;
  isExperimentalModel: true;
  experimentalLabel: string;
  riskCategory: ExperimentalRiskCategory;
  riskScore: number | null;
  dataCompletenessPct: number;
  evidenceQuality: 'HIGH' | 'MODERATE' | 'LOW' | 'INSUFFICIENT';
  latitude: number | null;
  longitude: number | null;
  locationStatusLabel: string;
  locationAvailable: boolean;
  contributingFactors: Array<{
    factor: string;
    source: string;
    points: number;
    detail: string;
    verifiedStatus: string;
  }>;
  supportingEventIds: string[];
  supportingDefectIds: string[];
  timeRangeAnalyzed: string;
  confidenceLimitations: string[];
  inspectionPriorityRank:
    | 'PRIORITY_HIGH'
    | 'PRIORITY_MEDIUM'
    | 'PRIORITY_LOW'
    | 'INSPECTION_NEEDED_POOR_EVIDENCE';
  suggestedNextAction: string;
  computedAt: string;
}

export interface CalibrationPointPair {
  image_xy: [number, number];
  world_xy_m: [number, number];
}

export interface CameraCalibrationConfig {
  mode: 'uncalibrated' | 'calibrated';
  normalized_image_coords?: boolean;
  point_pairs: CalibrationPointPair[];
  notes?: string;
}

export interface CalibrationValidationResult {
  valid: boolean;
  mode: 'calibrated' | 'uncalibrated_pixel';
  quality_label: 'high' | 'moderate' | 'poor' | 'uncalibrated';
  reprojection_error_m: number | null;
  point_count: number;
  homography_matrix?: number[][] | null;
  warnings: string[];
  message: string;
}

export interface CvAnalysisOptions {
  confThreshold: number;
  iouThreshold: number;
  minTrackLength: number;
  sampleStride: number;
  targetWidth: number;
  drawTrajectories?: boolean;
  calibration?: CameraCalibrationConfig;
}

export interface CvDetectionsSummary {
  total_detections: number;
  unique_tracks?: number;
  by_class: Record<string, number>;
  unique_by_class?: Record<string, number>;
}

export interface CvVideoMetadata {
  fps: number;
  width: number;
  height: number;
  resolution: string;
  duration: number;
  total_frames?: number;
  processed_frames?: number;
  sample_stride?: number;
}

export interface CvThresholds {
  proximity_px?: number;
  min_closing_speed_px_per_s?: number;
  max_ttc_s?: number;
  max_pet_s?: number;
  zone_radius_px?: number;
  severity?: {
    high?: string;
    medium?: string;
    low?: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

export type GeminiConfidence = 'low' | 'medium' | 'high';
export type GeminiRiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface GeminiTimelineEvent {
  timestamp_start: string;
  timestamp_end: string;
  timestamp_start_sec: number;
  timestamp_end_sec: number;
  is_approximate: boolean;
  event: string;
  objects_detected: string[];
  activity: string;
  confidence: GeminiConfidence;
  risk_level: GeminiRiskLevel;
  reason: string;
}

export interface GeminiDetectedObject {
  label: string;
  count_estimate: number;
  notes: string;
}

export interface GeminiImportantMoment {
  timestamp: string;
  timestamp_sec: number;
  is_approximate: boolean;
  description: string;
}

export interface GeminiVideoAnalysis {
  video_summary: string;
  duration_seconds: number;
  events: GeminiTimelineEvent[];
  detected_objects: GeminiDetectedObject[];
  important_moments: GeminiImportantMoment[];
  safety_observations: string[];
  overall_assessment: string;
  model_version: string;
  analyzed_at: string;
}

export interface VideoAnalysisRecord {
  id: string;
  videoId: string;
  projectId: string;
  ownerId: string;
  jobId: string;
  modelVersion: string;
  engineMode: EngineMode;
  annotatedVideoUrl?: string;
  calibration?: CalibrationValidationResult;
  cvConfig?: CvAnalysisOptions;
  videoMetadata?: CvVideoMetadata;
  detectionsSummary: CvDetectionsSummary;
  geminiAnalysis?: GeminiVideoAnalysis;
  tracks: CvTrackRecord[];
  detections: FrameDetection[];
  trajectories: TrackedTrajectory[];
  conflicts: CvConflictRecord[];
  unusualActivities?: UnusualActivityRecord[];
  trafficIntervals?: TrafficIntervalStat[];
  coverage?: VideoCoverageSummary;
  aiSummary?: RoadshadowAiVideoSummary;
  roadDamage?: VideoRoadDamageSummary;
  trafficIntelligence?: TrafficIntelligenceRecord;
  experimentalRisk?: RoadRiskAssessmentRecord;
  thresholds?: CvThresholds;
  createdAt: string;
  updatedAt: string;
}

export interface VideoRecord {
  id: string;
  projectId: string;
  locationId: string;
  cameraId: string;
  ownerId: string;
  title: string;
  fileName: string;
  mimeType: 'video/mp4' | 'video/quicktime' | 'video/webm' | 'video/x-msvideo';
  fileSizeBytes: number;
  fileUrl: string;
  storedFileName?: string;
  sha256?: string;
  storagePath?: string;
  storageUrl?: string;
  annotatedVideoUrl?: string;
  posterUrl?: string;
  width?: number;
  height?: number;
  fps?: number;
  errorMessage?: string;
  recordingDate: string;
  recordingTime: string;
  latitude?: number;
  longitude?: number;
  roadType: string;
  description: string;
  durationSec: number;
  status: ProcessingStatus;
  isDemonstration: boolean;
  calibration?: CalibrationValidationResult;
  cvConfig?: CvAnalysisOptions;
  geminiAnalysis?: GeminiVideoAnalysis;
  detections?: FrameDetection[];
  trajectories?: TrackedTrajectory[];
  detectionsSummary?: CvDetectionsSummary;
  tracks?: CvTrackRecord[];
  conflicts?: CvConflictRecord[];
  unusualActivities?: UnusualActivityRecord[];
  trafficIntervals?: TrafficIntervalStat[];
  coverage?: VideoCoverageSummary;
  aiSummary?: RoadshadowAiVideoSummary;
  roadDamage?: VideoRoadDamageSummary;
  trafficIntelligence?: TrafficIntelligenceRecord;
  experimentalRisk?: RoadRiskAssessmentRecord;
  thresholds?: CvThresholds;
  createdAt: string;
  updatedAt: string;
}

export interface ProcessingJob {
  id: string;
  videoId: string;
  projectId: string;
  ownerId: string;
  status:
    | 'Queued'
    | 'Preparing Video'
    | 'Fast Scan'
    | 'Detailed Analysis'
    | 'Analyzing'
    | 'Processing'
    | 'AI Analysis'
    | 'Saving Results'
    | 'Completed'
    | 'Failed'
    | 'Cancelled';
  progress: number;
  stageMessage?: string;
  analysisQuality?: AnalysisQualityMode;
  segments?: SegmentProgressSummary[];
  timings?: ProcessingTimings;
  engineMode: EngineMode;
  modelVersion: string;
  analyzedFrames: number;
  processingTimeMs: number;
  processingFps?: number;
  etaSeconds?: number;
  deviceUsed?: string;
  stageTimings?: {
    prep_ms?: number;
    fast_scan_ms?: number;
    detailed_ms?: number;
    saving_ms?: number;
  };
  detectedObjectCount: number;
  trackingCount: number;
  conflictCount: number;
  moduleStatuses?: Array<{
    key: string;
    label: string;
    status:
      | 'Waiting'
      | 'Processing'
      | 'Completed'
      | 'Completed with limitations'
      | 'Partially completed'
      | 'Failed'
      | 'Not available';
    note?: string;
  }>;
  autoSceneId?: string;
  autoReportId?: string;
  warnings: string[];
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ConflictEvent {
  id: string;
  videoId: string;
  projectId: string;
  locationId: string;
  ownerId: string;
  timestampSec: number;
  frameNumber: number;
  occurredAt: string;
  conflictType: ConflictType;
  originalConflictType: ConflictType;
  severity?: 'low' | 'moderate' | 'medium' | 'high' | 'critical';
  locationXy?: [number, number] | null;
  locationWorldM?: [number, number] | null;
  evidenceScreenshotUrl?: string;
  detectionMethod?: string;
  riskScore: number;
  riskCategory: RiskCategory;
  detectionConfidence: number;
  measurementQuality: MeasurementQuality;
  estimatedTtcSec: number | null;
  estimatedPetSec?: number | null;
  evasiveManeuverDetected?: boolean;
  interactionTier?:
    | 'Accident candidate'
    | 'Possible collision'
    | 'Suspected accident'
    | 'Collision-like interaction'
    | 'Observed collision candidate'
    | 'Near miss'
    | 'Close interaction'
    | 'Uncertain event'
    | 'Normal traffic'
    | 'Elevated trajectory conflict'
    | 'Potential conflict';
  verificationStatus?: VerificationStatusLabel;
  eventSubtype?: string;
  evidenceScore?: number | null;
  fusionReasons?: string[];
  maxBboxIoU?: number | null;
  postBehavior?: string | null;
  trackStabilityScore?: number | null;
  durationSec?: number;
  estimatedMinSeparationPx: number | null;
  estimatedMinSeparationMeters?: number | null;
  relativeSpeedPxPerSec: number | null;
  relativeSpeedMps?: number | null;
  trajectoryConvergenceDeg: number | null;
  movementDirection: string;
  roadUsers: DetectedObjectClass[];
  involvedTrackIds: string[];
  contributingFactors: string[];
  measurementLimitations: string[];
  evidenceSummary: string;
  validationStatus: ValidationStatus;
  analystNotes?: string;
  reviewedBy?: string;
  aiExplanation?: string;
  isDemonstration: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ConflictFingerprint {
  id: string;
  projectId: string;
  locationId: string;
  ownerId: string;
  locationName: string;
  patternLabel: string;
  conflictType: ConflictType;
  conflictZone?: string;
  roadUserCombo: string;
  timeWindow: string;
  dayOfWeekPattern: string;
  movementDirection: string;
  observedCount: number;
  isPreliminary: boolean;
  riskDistribution: Record<RiskCategory, number>;
  linkedEventIds: string[];
  supportingVideoIds?: string[];
  contributingFactors: string[];
  suggestedInvestigation: string;
  investigationStatus: 'Monitoring' | 'Marked for investigation' | 'Mitigation planned' | 'Resolved';
  periodTrend: Array<{ period: string; count: number; avgRiskScore: number }>;
  avgTtcSec?: number | null;
  avgPetSec?: number | null;
  firstObservedAt?: string;
  lastObservedAt?: string;
  spatialClusterMode?: 'calibrated_meters' | 'image_space_zone';
  createdAt: string;
  updatedAt: string;
}

export interface SafetyRecommendation {
  id: string;
  projectId: string;
  locationId: string;
  fingerprintId?: string;
  ownerId: string;
  title: string;
  category:
    | 'Engineering'
    | 'Signal Timing'
    | 'Signage & Marking'
    | 'Enforcement'
    | 'Pedestrian Infrastructure';
  priority: RiskCategory;
  rationale: string;
  evidenceSummary: string;
  implementationSteps: string[];
  status: 'Proposed' | 'Under review' | 'Approved' | 'Implemented' | 'Deferred';
  generatedByAi: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SafetyReport {
  id: string;
  projectId: string;
  ownerId: string;
  title: string;
  reportType:
    | 'Location Safety Audit'
    | 'Conflict Fingerprint Brief'
    | 'Monthly Traffic Safety Review'
    | 'Executive Summary';
  dateRangeStart: string;
  dateRangeEnd: string;
  summary: string;
  aiExecutiveSummary?: string;
  includedLocationIds: string[];
  metricsSnapshot: {
    videosAnalyzed: number;
    totalEvents: number;
    criticalEvents: number;
    highEvents: number;
    verifiedEvents: number;
    fingerprintsIdentified: number;
  };
  createdAt: string;
  updatedAt: string;
}

export interface AppNotification {
  id: string;
  userId: string;
  orgId?: string;
  category?: string;
  priority?: IncidentPriority;
  dedupKey?: string;
  relatedType?: string;
  relatedId?: string;
  escalated?: boolean;
  title: string;
  message: string;
  severity: 'info' | 'warning' | 'critical' | 'success';
  read: boolean;
  linkPath?: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  orgId?: string;
  actorId: string;
  actorName: string;
  actorRole: UserRole | OrgRole;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

export interface RiskBandConfig {
  lowMax: number;
  mediumMax: number;
  highMax: number;
}

export interface WorkspaceSettings {
  riskBands: RiskBandConfig;
  maxUploadMb: number;
}

export type CameraSourceMode =
  | 'registered_camera'
  | 'uploaded_footage'
  | 'live_rtsp'
  | 'demo_camera';

export interface ActiveCameraSource {
  projectId: string;
  sourceMode: CameraSourceMode;
  sourceId: string;
  label: string;
  locationName: string;
  status: CameraStatus | 'Ready' | 'Demo Ready';
  previewUrl?: string;
  videoId?: string;
  cameraId?: string;
  isSelectable: boolean;
  disabledReason?: string;
}

export type JunctionInterventionId =
  | 'pedestrian_crossing_relocation'
  | 'lane_markings'
  | 'signal_timing'
  | 'dedicated_turning_lanes'
  | 'pedestrian_separation'
  | 'traffic_flow_modifications'
  | 'road_signage';

export interface JunctionInterventionDefinition {
  id: JunctionInterventionId;
  label: string;
  category:
    | 'Engineering'
    | 'Signal Timing'
    | 'Signage & Marking'
    | 'Pedestrian Infrastructure';
  summary: string;
  primaryTargetConflicts: string[];
  estimatedCostBand: 'Low' | 'Medium' | 'High';
  tradeoffNote: string;
}

export interface JunctionMetricSnapshot {
  simulatedConflictRatePerHr: number;
  avgWaitTimeSec: number;
  throughputVehPerHr: number;
  pedestrianCrossingSec: number;
  estimatedRiskIndex: number;
}

export interface JunctionSimulationResult {
  locationId: string;
  locationName: string;
  selectedInterventions: JunctionInterventionId[];
  engineMode: 'ANALYTICAL_MODEL' | 'SUMO_WORKER';
  isSimulationEstimate: true;
  existing: JunctionMetricSnapshot;
  proposed: JunctionMetricSnapshot;
  deltas: {
    conflictRatePctChange: number;
    waitTimeDeltaSec: number;
    throughputPctChange: number;
    pedestrianCrossingDeltaSec: number;
    riskIndexPctChange: number;
  };
  engineeringNotes: string[];
  simulationCaveats: string[];
}

export interface SpatialHotspotCluster {
  id: string;
  zoneLabel: string;
  centerNorm: [number, number];
  centerWorldM?: [number, number] | null;
  radiusNorm: number;
  eventCount: number;
  maxRiskScore: number;
  avgRiskScore: number;
  dominantType: ConflictType;
  roadUserCombos: string[];
  dominantDirection: string;
  eventIds: string[];
  videoIds: string[];
  isPedestrianHotspot: boolean;
  classificationLabel: 'Observed conflict hotspot';
}

export interface DigitalTwinInterventionSpec {
  id:
    | 'pedestrian_crossing_relocation'
    | 'dedicated_pedestrian_crossing'
    | 'lane_separation'
    | 'speed_calming'
    | 'modified_signal_timing'
    | 'dedicated_two_wheeler_zone'
    | 'improved_merging_geometry'
    | 'restricted_vehicle_movement';
  label: string;
  category:
    | 'Pedestrian Infrastructure'
    | 'Lane & Geometry'
    | 'Speed & Enforcement'
    | 'Signal Control';
  summary: string;
  targetConflictTypes: string[];
  complexity: 'Low' | 'Medium' | 'High';
  defaultPriority: 'High' | 'Medium' | 'Low';
  separationBoostFactor: number;
  ttcImprovementFactor: number;
  petImprovementFactor: number;
  exposureReductionFactor: number;
  affectedUsers: string[];
  engineeringCaveat: string;
}

export type DigitalTwinInterventionId = DigitalTwinInterventionSpec['id'];

export interface DigitalTwinScenarioAssumptions {
  speedCalmingReductionPct: number;
  crossingSetbackMeters: number;
  signalProtectionSplitSec: number;
  restrictHeavyTurnZones: boolean;
}

export interface DigitalTwinTrajectoryPath {
  trackId: string;
  objectClass: DetectedObjectClass | string;
  pointsNorm: Array<{ x: number; y: number; t: number }>;
  isInvolvedInConflict: boolean;
}

export interface DigitalTwinScenarioSnapshot {
  observedConflictCount: number;
  modelledConflictExposureScore: number;
  avgMinSeparationMeters: number | null;
  avgMinSeparationPx: number | null;
  avgTtcSec: number | null;
  avgPetSec: number | null;
  hotspotCount: number;
  pedestrianConflictCount: number;
}

export interface DigitalTwinComparisonResult {
  locationId: string;
  locationName: string;
  geometryMode: 'calibrated_ground_plane' | 'simplified_schematic';
  simulationTypeLabel: 'Geometric & Scenario-Based Simulation';
  selectedInterventions: DigitalTwinInterventionId[];
  assumptions: DigitalTwinScenarioAssumptions;
  baseline: DigitalTwinScenarioSnapshot;
  proposed: DigitalTwinScenarioSnapshot;
  deltas: {
    conflictExposureDeltaPct: number;
    estimatedSeparationGainPct: number;
    modelledTtcDeltaSec: number | null;
    modelledPetDeltaSec: number | null;
    pedestrianExposureDeltaPct: number;
  };
  overallComplexity: 'Low' | 'Medium' | 'High';
  interventionPriority: 'Critical' | 'High' | 'Medium' | 'Low';
  modifiedHotspots: Array<
    SpatialHotspotCluster & {
      residualRiskScore: number;
      mitigatedBy: string[];
    }
  >;
  assumptionsList: string[];
  limitationsList: string[];
}

export interface ActionEngineRecommendation {
  id: string;
  locationId: string;
  locationName: string;
  fingerprintId?: string;
  identifiedIssue: string;
  supportingEvidence: string;
  relevantTimestampsSec: number[];
  linkedIncidentIds: string[];
  involvedRoadUsers: string[];
  riskIndicators: {
    observedCount: number;
    maxRiskScore: number;
    avgTtcSec: number | null;
    avgPetSec: number | null;
    measurementConfidence: number;
  };
  suggestedIntervention: string;
  interventionId: DigitalTwinInterventionId;
  expectedMechanism: string;
  implementationComplexity: 'Low' | 'Medium' | 'High';
  priorityLevel: RiskCategory;
  priorityScore: number;
  evidenceSufficiency: 'Strong' | 'Moderate' | 'Preliminary';
  limitations: string[];
}

export interface RoadSafetyPriorityIndex {
  locationId: string | null;
  locationName: string;
  score: number;
  band: RiskCategory;
  label: 'Observed-Footage Priority Index';
  calibrationStatus: 'calibrated' | 'uncalibrated_pixel' | 'mixed' | 'unknown';
  analyzedFrames: number;
  analyzedDurationSec: number;
  analyzedVideoCount: number;
  comparabilityStatus: 'Comparable' | 'Limited comparability' | 'Single-site only';
  comparabilityNote: string;
  factors: Array<{
    key: string;
    label: string;
    weightPct: number;
    normalizedScore: number;
    detail: string;
  }>;
  methodologySummary: string;
  limitationDisclosure: string;
}

export interface SafetyConsultantCitation {
  incidentId: string;
  timestampSec: number;
  conflictType: string;
  riskScore: number;
  videoId?: string;
}

export interface SafetyConsultantAnswer {
  question: string;
  answer: string;
  groundedFacts: string[];
  citations: SafetyConsultantCitation[];
  unsupportedNotice?: string;
  generatedBy: 'deterministic_retrieval' | 'gemini_grounded_retrieval';
}

// =========================================================================
// Phase 6 — Command Centre, Video Sources, Incidents, Inspections & Orgs
// =========================================================================

export type OrgRole =
  | 'SUPER_ADMIN'
  | 'ORGANISATION_ADMIN'
  | 'INCIDENT_REVIEWER'
  | 'FIELD_INSPECTOR'
  | 'ANALYST'
  | 'VIEWER';

export type OrganisationType =
  | 'Municipal authority'
  | 'Highway operator'
  | 'Traffic management organisation'
  | 'Road inspection agency'
  | 'Private infrastructure operator';

export interface OrganisationRecord {
  id: string;
  name: string;
  orgType: OrganisationType;
  settings: {
    escalationHours: number;
    emailDeliveryConfigured: boolean;
    smsDeliveryConfigured: boolean;
    requireResolutionNotes: boolean;
    notifyCategories: string[];
    priorityFilter: IncidentPriority | 'ALL';
    frequency: 'immediate' | 'hourly_digest' | 'daily_digest';
  };
  createdAt: string;
  updatedAt: string;
}

export interface OrgMembershipRecord {
  id: string;
  orgId: string;
  uid: string;
  email: string;
  displayName: string;
  orgRole: OrgRole;
  department: string;
  status: 'Active' | 'Suspended';
  lastLogin?: string | null;
  createdAt: string;
  updatedAt: string;
}

export type VideoSourceType =
  | 'Uploaded video'
  | 'Uploaded image'
  | 'Authorised CCTV stream'
  | 'RTSP stream'
  | 'Dashcam / mobile survey'
  | 'Other configured source';

export type VideoSourceConnectionStatus =
  | 'CONNECTED'
  | 'CONNECTING'
  | 'DISCONNECTED'
  | 'AUTHENTICATION FAILED'
  | 'STREAM ERROR'
  | 'PROCESSING'
  | 'PAUSED'
  | 'UNAVAILABLE';

export interface VideoSourceRecord {
  id: string;
  orgId: string;
  projectId: string;
  locationId?: string;
  cameraId?: string;
  ownerId: string;
  sourceName: string;
  sourceType: VideoSourceType;
  connectionStatus: VideoSourceConnectionStatus;
  processingStatus: string;
  permissionStatus: 'AUTHORISED' | 'PENDING_AUTHORISATION' | 'REVOKED';
  lastConnectedAt?: string | null;
  lastProcessedAt?: string | null;
  lastError?: string | null;
  config: {
    protocol?: 'rtsp' | 'rtsps' | 'file' | 'http';
    streamHost?: string;
    streamPort?: number;
    streamPath?: string;
    hasCredentials?: boolean;
    inferenceFps?: number;
    maxResolutionWidth?: number;
    retryAttempts?: number;
    backoffSec?: number;
  };
  createdAt: string;
  updatedAt: string;
}

export type IncidentPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';

export type IncidentStatus =
  | 'NEW'
  | 'UNDER REVIEW'
  | 'VERIFIED'
  | 'ACTION REQUIRED'
  | 'ASSIGNED'
  | 'IN PROGRESS'
  | 'RESOLVED'
  | 'CLOSED'
  | 'REJECTED'
  | 'FALSE POSITIVE';

export interface IncidentRecord {
  id: string;
  orgId: string;
  sourceEventId: string;
  sourceEventTable: 'conflict_events' | 'road_defects' | 'traffic_analytics' | 'risk_assessments';
  videoId?: string;
  projectId: string;
  locationId?: string;
  ownerId: string;
  incidentType: string;
  title: string;
  description: string;
  aiConfidence: number | null;
  severity: 'low' | 'medium' | 'high' | 'critical';
  priority: IncidentPriority;
  status: IncidentStatus;
  assignedDepartment?: string;
  assignedToUid?: string | null;
  assignedToName?: string | null;
  timestampSec?: number | null;
  latitude?: number | null;
  longitude?: number | null;
  locationAvailable: boolean;
  evidenceUrls: string[];
  trackIds: string[];
  humanNotes?: string;
  resolutionNotes?: string;
  reviewedByUid?: string | null;
  reviewedByName?: string | null;
  reviewedAt?: string | null;
  resolvedByUid?: string | null;
  resolvedAt?: string | null;
  createdByUid: string;
  updatedByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface IncidentHistoryRecord {
  id: string;
  incidentId: string;
  orgId: string;
  actorUid: string;
  actorName: string;
  actorRole: string;
  fromStatus: string | null;
  toStatus: string;
  action: string;
  notes?: string;
  createdAt: string;
}

export type InspectionTaskStatus =
  | 'OPEN'
  | 'ASSIGNED'
  | 'ACCEPTED'
  | 'IN PROGRESS'
  | 'INSPECTION COMPLETED'
  | 'REPAIR REQUIRED'
  | 'REPAIR IN PROGRESS'
  | 'RESOLVED'
  | 'CLOSED'
  | 'REJECTED'
  | 'CANCELLED';

export type InspectionEvidenceStage = 'ai_detection' | 'field_inspection' | 'repair_completion';

export interface InspectionTaskRecord {
  id: string;
  orgId: string;
  defectIds: string[];
  riskAssessmentId?: string | null;
  incidentId?: string | null;
  videoId?: string | null;
  locationId?: string | null;
  ownerId: string;
  title: string;
  description: string;
  priority: IncidentPriority;
  assignedTeam: string;
  assignedToUid?: string | null;
  assignedToName?: string | null;
  status: InspectionTaskStatus;
  dueDate?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  locationAvailable: boolean;
  resolutionNotes?: string | null;
  repairVerifiedByUid?: string | null;
  repairVerifiedByName?: string | null;
  assignedAt?: string | null;
  completedAt?: string | null;
  closedAt?: string | null;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface InspectionFindingRecord {
  id: string;
  taskId: string;
  orgId: string;
  inspectorUid: string;
  inspectorName: string;
  notes: string;
  observedCondition: string;
  repairRequired: boolean;
  evidencePhotos: Array<{
    url: string;
    stage: InspectionEvidenceStage;
    caption?: string;
    uploadedAt: string;
  }>;
  gpsLat?: number | null;
  gpsLng?: number | null;
  gpsSource?: 'browser_gps' | 'manual_entry' | 'location_record' | 'unavailable';
  createdAt: string;
}

export interface CommandCentreOverview {
  totalVideosAnalysed: number;
  verifiedAccidents: number;
  accidentCandidatesAwaitingReview: number;
  nearMissCandidates: number;
  roadDamageObservations: number;
  highPriorityRoadDefects: number;
  trafficCongestionEvents: number;
  wrongWayCandidates: number;
  openInspectionTasks: number;
  resolvedInspectionTasks: number;
  processingJobsRunning: number;
  openIncidents: number;
  overdueInspectionTasks: number;
}

export interface CommandCentreFeedItem {
  id: string;
  category:
    | 'Accident Candidate'
    | 'Verified Accident'
    | 'Near-Miss Candidate'
    | 'Pothole / Road Defect'
    | 'Congestion Event'
    | 'Wrong-Way Candidate'
    | 'High-Priority Risk'
    | 'Incident Workflow'
    | 'Inspection Task';
  title: string;
  timestamp: string;
  videoId?: string;
  videoTitle?: string;
  locationId?: string;
  locationName?: string;
  locationAvailable: boolean;
  confidence: number | null;
  verificationStatus: string;
  priority: IncidentPriority;
  thumbnailUrl?: string;
  linkPath: string;
  sourceRecordId: string;
}

export interface OperationalMetricsSummary {
  avgReviewHours: number | null;
  avgAssignmentHours: number | null;
  avgInspectionCompletionHours: number | null;
  openIncidents: number;
  resolvedIncidents: number;
  overdueTasks: number;
  resolvedTasks: number;
  repeatedlyObservedDefects: number;
  incidentsByCategory: Record<string, number>;
  exclusionsDisclosed: string[];
}

export interface OperationalReportRecord {
  id: string;
  orgId: string;
  reportType: string;
  title: string;
  filters: Record<string, unknown>;
  metrics: OperationalMetricsSummary;
  summaryText: string;
  limitationsText: string;
  generatedByUid: string;
  generatedByName: string;
  createdAt: string;
}

// =========================================================================
// ROADSHOW 3.0 — 3D Conflict Fingerprint, Image-to-3D, VRU & Validation Lab
// =========================================================================

export type Road3DReconstructionInputType =
  | 'traffic_video'
  | 'single_photo'
  | 'multi_photo'
  | 'trajectory_output'
  | 'manual_layout';

export type Road3DReconstructionReliability =
  | 'calibrated_metric'
  | 'approximate_visual_uncalibrated'
  | 'manual_assisted';

export type RoadJunctionTopology =
  | '4_arm_intersection'
  | '3_arm_t'
  | '2_way_corridor'
  | 'merge_ramp';

export type RoadLayoutElementKind =
  | 'crosswalk'
  | 'lane_divider'
  | 'turning_channelizer'
  | 'speed_calming'
  | 'road_boundary'
  | 'lane_line';

export interface RoadLayoutElement {
  id: string;
  kind: RoadLayoutElementKind;
  label: string;
  /** Normalized 0..1 endpoints on road plane */
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  widthNorm?: number;
  isProposed?: boolean;
}

export interface Road3DPhotoReference {
  id: string;
  label: string;
  dataUrl: string;
  extractedMetrics?: {
    meanBrightness: number;
    edgeDensity: number;
    horizontalBandScore: number;
    verticalBandScore: number;
    asphaltCoveragePct: number;
    detectedTopologyHint: RoadJunctionTopology;
    estimatedOrientationDeg: number;
  };
}

export interface Road3DSceneSpec {
  id: string;
  projectId: string;
  locationId?: string;
  videoId?: string;
  ownerId: string;
  title: string;
  inputType: Road3DReconstructionInputType;
  reliability: Road3DReconstructionReliability;
  topology: RoadJunctionTopology;
  orientationDeg: number;
  laneCountPrimary: number;
  laneCountCross: number;
  /** Approximate visual dimensions in scene metres (labelled approximate unless calibrated) */
  sceneWidthM: number;
  sceneLengthM: number;
  hasSidewalks: boolean;
  hasPedestrianCrossings: boolean;
  /** Structural photo references preserved alongside the 3D scene for side-by-side comparison */
  referencePhotos: Road3DPhotoReference[];
  /** Custom / manually edited road layout overlays (boundaries, lanes, crosswalks, dividers) */
  elements: RoadLayoutElement[];
  /** Human-readable uncertainty disclosure */
  uncertaintyNote: string;
  createdAt: string;
  updatedAt: string;
}

export type Conflict3DPriorityTier =
  | 'high'
  | 'medium'
  | 'informational'
  | 'uncertain';

export interface Conflict3DPoint {
  conflictCode: string; // e.g. "#CF-001"
  eventId: string;
  videoId: string;
  locationId: string;
  fingerprintId?: string;
  timestampSec: number;
  occurredAt: string;
  conflictType: ConflictType;
  roadUsers: DetectedObjectClass[];
  movementPattern: string;
  /** Scene metres centered at (0, 0, 0) */
  position3D: [number, number, number];
  /** Normalized 0..1 image/road coordinates */
  positionNorm: [number, number];
  priorityTier: Conflict3DPriorityTier;
  priorityLabel:
    | 'High-priority candidate requiring review'
    | 'Medium-priority candidate requiring review'
    | 'Informational interaction'
    | 'Uncertain or insufficient evidence';
  ttcSec: number | null;
  petSec: number | null;
  durationSec: number;
  detectionConfidence: number;
  involvedTrackIds: string[];
  validationStatus: ValidationStatus;
  riskScore: number;
  evidenceSummary: string;
  evidenceScreenshotUrl?: string;
  isApproximateSpatial: boolean;
}

export type LightingConditionTag =
  | 'daylight'
  | 'dusk_low_light'
  | 'night'
  | 'rain_wet'
  | 'fog_haze'
  | 'unspecified';

export interface MissedEventRecord {
  id: string;
  projectId: string;
  videoId: string;
  locationId: string;
  timestampSec: number;
  roadUsers: DetectedObjectClass[];
  conflictType: ConflictType;
  lightingCondition: LightingConditionTag;
  description: string;
  loggedByUid: string;
  loggedByName: string;
  createdAt: string;
}

export interface ValidationMetricsBreakdown {
  key: string;
  label: string;
  sampleCount: number;
  tp: number;
  fp: number;
  fn: number;
  uncertain: number;
  precisionPct: number | null;
  recallPct: number | null;
  f1Pct: number | null;
  falsePositiveRatePct: number | null;
}

export interface ValidationMetricsSummary {
  totalCandidateEvents: number;
  reviewedEventsCount: number;
  pendingReviewCount: number;
  confirmedRelevantTp: number;
  falsePositivesFp: number;
  uncertainCount: number;
  missedEventsFn: number;
  /** Total labelled sample size = TP + FP + FN */
  labelledDatasetSize: number;
  precisionPct: number | null;
  recallPct: number | null;
  f1Pct: number | null;
  falsePositiveRatePct: number | null;
  meanTrackingContinuityPct: number | null;
  meanConfidenceReviewedPct: number | null;
  methodologyNote: string;
  byClass: ValidationMetricsBreakdown[];
  byLighting: ValidationMetricsBreakdown[];
}

export interface VruInteractionRecord {
  eventId: string;
  videoId: string;
  locationId: string;
  timestampSec: number;
  vruClasses: DetectedObjectClass[];
  conflictType: ConflictType;
  riskScore: number;
  ttcSec: number | null;
  petSec: number | null;
  detectionConfidence: number;
  validationStatus: ValidationStatus;
  trackContinuityScore: number | null;
  occlusionSuspected: boolean;
  uncertaintyReason: string | null;
  evidenceSummary: string;
}

export interface VruIntelligenceSummary {
  totalVruEvents: number;
  pedestrianCrossingEvents: number;
  twoWheelerTurningConflicts: number;
  cyclistInteractions: number;
  autoRickshawInteractions: number;
  highPriorityVruEvents: number;
  occlusionAffectedCount: number;
  uncertainClassificationCount: number;
  meanConfidencePct: number | null;
  meanTrackingContinuityPct: number | null;
  classDistribution: Record<string, number>;
  interactions: VruInteractionRecord[];
  limitationNote: string;
}

