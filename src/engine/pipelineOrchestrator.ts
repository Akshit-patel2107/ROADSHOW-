import type {
  CalibrationValidationResult,
  ConflictEvent,
  ConflictFingerprint,
  CvDetectionsSummary,
  CvTrackRecord,
  ProcessingJob,
  ProcessingStatus,
  Road3DSceneSpec,
  RoadLocation,
  RoadRiskAssessmentRecord,
  RoadshadowAiVideoSummary,
  SafetyReport,
  TrafficIntelligenceRecord,
  VideoRecord,
  VideoRoadDamageSummary,
  VruIntelligenceSummary,
} from '../types/roadshadow';
import { createDefaultRoad3DSceneSpec } from './road3dScene';
import { analyzeVruIntelligence } from './vruIntelligence';
import { buildConflictFingerprints } from './conflictFingerprint';
import { generateSmartSafetyRecommendations } from './actionEngine';

export type PipelineModuleRunState =
  | 'Waiting'
  | 'Processing'
  | 'Completed'
  | 'Completed with limitations'
  | 'Partially completed'
  | 'Failed'
  | 'Not available';

export interface PipelineModuleStep {
  key: string;
  label: string;
  status: PipelineModuleRunState;
  note?: string;
}

export const PIPELINE_MODULE_DEFINITIONS: Array<{ key: string; label: string }> = [
  { key: 'video_upload', label: 'Video upload & validation' },
  { key: 'frame_extraction', label: 'Frame extraction & preprocessing' },
  { key: 'object_detection', label: 'AI object detection' },
  { key: 'tracking', label: 'Multi-object tracking & classification' },
  { key: 'trajectory_analysis', label: 'Trajectory extraction & spatial analysis' },
  { key: 'conflict_detection', label: 'Conflict detection & TTC/PET verification' },
  { key: 'conflict_fingerprints', label: 'Conflict fingerprint & pattern clustering' },
  { key: '3d_mapping', label: '3D road scene generation & mapping' },
  { key: 'vru_analysis', label: 'Vulnerable road user intelligence' },
  { key: 'safety_insights', label: 'Risk insights & intervention engine' },
  { key: 'annotated_video', label: 'Annotated video generation' },
  { key: 'report_generation', label: 'Automatic report generation' },
];

function rankWorkflowStatus(status: ProcessingStatus): number {
  switch (status) {
    case 'Draft':
      return -1;
    case 'Uploading':
    case 'Uploaded':
      return 0;
    case 'Queued':
      return 1;
    case 'Preparing Video':
    case 'Processing':
      return 2;
    case 'Fast Scan':
    case 'Analyzing':
      return 3;
    case 'Detailed Analysis':
    case 'AI Analysis':
      return 4;
    case 'Saving Results':
      return 5;
    case 'Completed':
      return 6;
    case 'Failed':
    case 'Cancelled':
      return 7;
    default:
      return 1;
  }
}

/**
 * Computes honest per-module status for live pipeline feedback.
 * Never fabricates completion or accuracy if a step is still waiting, unavailable, or limited.
 */
export function derivePipelineModuleStatuses(params: {
  workflowStatus: ProcessingStatus;
  job?: ProcessingJob | null;
  calibrated?: boolean;
  hasAnnotatedVideo?: boolean;
  has3DScene?: boolean;
  hasAutoReport?: boolean;
  partialCoverage?: boolean;
}): PipelineModuleStep[] {
  const { workflowStatus, job } = params;
  if (job?.moduleStatuses && job.moduleStatuses.length > 0 && workflowStatus === job.status) {
    return job.moduleStatuses.map((m) => ({
      key: m.key,
      label: m.label,
      status: m.status,
      note: m.note,
    }));
  }

  const rank = rankWorkflowStatus(workflowStatus);
  const failed = workflowStatus === 'Failed' || workflowStatus === 'Cancelled';
  const done = workflowStatus === 'Completed';
  const calibrated = Boolean(params.calibrated);

  return PIPELINE_MODULE_DEFINITIONS.map((def, idx) => {
    if (rank < 0) {
      return { ...def, status: 'Waiting' };
    }

    if (failed) {
      if (def.key === 'video_upload' && job?.videoId) {
        return { ...def, status: 'Completed', note: 'Original footage saved safely on disk' };
      }
      return {
        ...def,
        status: idx <= 2 ? 'Failed' : 'Not available',
        note: job?.errorMessage || 'Pipeline interrupted before completion',
      };
    }

    if (done) {
      if (def.key === '3d_mapping') {
        if (params.has3DScene === false) {
          return { ...def, status: 'Failed', note: '3D scene initialization failed; core detection preserved' };
        }
        return calibrated
          ? { ...def, status: 'Completed', note: 'Calibrated ground-plane projection' }
          : {
              ...def,
              status: 'Completed with limitations',
              note: 'Approximate visual 3D reconstruction (uncalibrated perspective)',
            };
      }
      if (def.key === 'annotated_video') {
        return params.hasAnnotatedVideo
          ? { ...def, status: 'Completed', note: 'H.264 overlay video saved' }
          : { ...def, status: 'Not available', note: 'Original playback & canvas overlays active' };
      }
      if (def.key === 'object_detection' && params.partialCoverage) {
        return {
          ...def,
          status: 'Partially completed',
          note: 'Partial segment coverage completed cleanly',
        };
      }
      return { ...def, status: 'Completed' };
    }

    // In-progress honest stage mapping
    if (def.key === 'video_upload') {
      return rank >= 1
        ? { ...def, status: 'Completed' }
        : { ...def, status: 'Processing', note: 'Uploading & probing file' };
    }
    if (def.key === 'frame_extraction') {
      return rank > 2
        ? { ...def, status: 'Completed' }
        : rank === 2
          ? { ...def, status: 'Processing' }
          : { ...def, status: 'Waiting' };
    }
    if (
      def.key === 'object_detection' ||
      def.key === 'tracking' ||
      def.key === 'trajectory_analysis'
    ) {
      return rank > 3
        ? { ...def, status: 'Completed' }
        : rank === 3
          ? { ...def, status: 'Processing', note: job?.stageMessage }
          : { ...def, status: 'Waiting' };
    }
    if (
      def.key === 'conflict_detection' ||
      def.key === 'conflict_fingerprints' ||
      def.key === 'vru_analysis'
    ) {
      return rank > 4
        ? { ...def, status: 'Completed' }
        : rank === 4
          ? { ...def, status: 'Processing' }
          : { ...def, status: 'Waiting' };
    }
    if (rank === 5) {
      return { ...def, status: 'Processing', note: 'Saving 3D scene, risk insights & report' };
    }
    return { ...def, status: 'Waiting' };
  });
}

/**
 * Builds the default persistent 3D Road Scene Specification linked to an uploaded video.
 */
export function buildAutoVideoSceneSpec(params: {
  projectId: string;
  ownerId: string;
  locationId?: string;
  video: Pick<
    VideoRecord,
    'id' | 'title' | 'projectId' | 'locationId' | 'roadType' | 'calibration'
  >;
}): Road3DSceneSpec {
  const fullVideo = {
    ...params.video,
    cameraId: 'auto',
    ownerId: params.ownerId,
    fileName: params.video.title,
    mimeType: 'video/mp4' as const,
    fileSizeBytes: 0,
    fileUrl: '',
    recordingDate: '',
    recordingTime: '',
    description: '',
    durationSec: 0,
    status: 'Completed' as const,
    isDemonstration: false,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const scene = createDefaultRoad3DSceneSpec({
    projectId: params.projectId,
    ownerId: params.ownerId,
    locationId: params.locationId,
    video: fullVideo,
    inputType: 'traffic_video',
  });
  return {
    ...scene,
    id: `scene3d_${params.video.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
  };
}

/**
 * Automatically builds a comprehensive traceable ROADSHOW 3.0 Safety Report payload
 * anchored strictly to real pipeline outputs (never fabricates stats or accuracy).
 */
export function buildAutoSafetyReportPayload(params: {
  reportId: string;
  projectId: string;
  ownerId: string;
  video: VideoRecord;
  job: ProcessingJob;
  events: ConflictEvent[];
  locations: RoadLocation[];
  tracks: CvTrackRecord[];
  detectionsSummary?: CvDetectionsSummary;
  calibration?: CalibrationValidationResult;
  roadDamage?: VideoRoadDamageSummary;
  trafficIntelligence?: TrafficIntelligenceRecord;
  experimentalRisk?: RoadRiskAssessmentRecord;
  aiSummary?: RoadshadowAiVideoSummary;
  sceneSpec?: Road3DSceneSpec | null;
}): {
  reportRecord: SafetyReport;
  artifactJson: Record<string, unknown>;
} {
  const now = new Date().toISOString();
  const fingerprints: ConflictFingerprint[] = buildConflictFingerprints(
    params.events,
    params.locations
  );
  const vruSummary: VruIntelligenceSummary = analyzeVruIntelligence(
    params.events,
    [{ ...params.video, tracks: params.tracks }],
    { videoId: params.video.id }
  );
  const recommendations = generateSmartSafetyRecommendations({
    events: params.events,
    fingerprints,
    locations: params.locations,
  });

  const conflictTypeBreakdown: Record<string, number> = {};
  for (const ev of params.events) {
    conflictTypeBreakdown[ev.conflictType] = (conflictTypeBreakdown[ev.conflictType] || 0) + 1;
  }

  const highRiskCount = params.events.filter(
    (e) => e.riskCategory === 'High' || e.riskCategory === 'Critical'
  ).length;
  const criticalCount = params.events.filter((e) => e.riskCategory === 'Critical').length;

  const summaryText =
    params.aiSummary?.executiveSummary ||
    `Automated analysis of "${params.video.title}" completed via ${params.job.engineMode} (${params.job.modelVersion}). Observed ${params.tracks.length} tracked road user(s), ${params.events.length} candidate conflict event(s), and ${vruSummary.totalVruEvents} vulnerable road user interaction(s).`;

  const reportRecord: SafetyReport = {
    id: params.reportId,
    projectId: params.projectId,
    ownerId: params.ownerId,
    title: `Auto Safety Intelligence Report · ${params.video.title}`,
    reportType: 'Executive Summary',
    dateRangeStart: now.slice(0, 10),
    dateRangeEnd: now.slice(0, 10),
    summary: summaryText,
    aiExecutiveSummary: summaryText,
    includedLocationIds: params.video.locationId ? [params.video.locationId] : [],
    metricsSnapshot: {
      videosAnalyzed: 1,
      totalEvents: params.events.length,
      criticalEvents: criticalCount,
      highEvents: highRiskCount,
      verifiedEvents: params.events.filter((e) => e.validationStatus === 'Verified').length,
      fingerprintsIdentified: fingerprints.length,
    },
    createdAt: now,
    updatedAt: now,
  };

  const artifactJson: Record<string, unknown> = {
    schemaVersion: 'roadshow-3.0-report-v1',
    generatedAt: now,
    analysisJobId: params.job.id,
    videoMetadata: {
      videoId: params.video.id,
      title: params.video.title,
      fileName: params.video.fileName,
      durationSec: params.video.durationSec,
      resolution:
        params.video.width && params.video.height
          ? `${params.video.width}x${params.video.height}`
          : 'Unknown',
      fps: params.video.fps ?? null,
    },
    processingSummary: {
      engineMode: params.job.engineMode,
      modelVersion: params.job.modelVersion,
      analyzedFrames: params.job.analyzedFrames,
      processingTimeMs: params.job.processingTimeMs,
      deviceUsed: params.job.deviceUsed ?? null,
      timings: params.job.timings ?? null,
    },
    objectDetectionSummary: params.detectionsSummary ?? null,
    trackingSummary: {
      uniqueTrackCount: params.tracks.length,
      trackNote: 'ByteTrack IDs are session-scoped temporary identities.',
    },
    conflictFingerprintRegister: params.events.map((ev, idx) => ({
      conflictCode: `CF-${String(idx + 1).padStart(4, '0')}`,
      eventId: ev.id,
      timestampSec: ev.timestampSec,
      conflictType: ev.conflictType,
      roadUsers: ev.roadUsers,
      involvedTrackIds: ev.involvedTrackIds,
      estimatedTtcSec: ev.estimatedTtcSec,
      estimatedPetSec: ev.estimatedPetSec ?? null,
      detectionConfidence: ev.detectionConfidence,
      riskCategory: ev.riskCategory,
      validationStatus: ev.validationStatus,
    })),
    conflictCategories: conflictTypeBreakdown,
    recurringClusters: fingerprints,
    vulnerableRoadUserObservations: vruSummary,
    threeDSceneReference: params.sceneSpec
      ? {
          sceneId: params.sceneSpec.id,
          reliability: params.sceneSpec.reliability,
          topology: params.sceneSpec.topology,
          uncertaintyNote: params.sceneSpec.uncertaintyNote,
        }
      : null,
    riskInsights: params.experimentalRisk ?? null,
    roadDamageSummary: params.roadDamage ?? null,
    trafficIntelligence: params.trafficIntelligence ?? null,
    interventionRecommendations: recommendations,
    validationStatus: {
      pendingReviewCount: params.events.filter((e) => e.validationStatus === 'Pending review').length,
      verifiedCount: params.events.filter((e) => e.validationStatus === 'Verified').length,
      falsePositiveCount: params.events.filter((e) => e.validationStatus === 'False positive').length,
      calibrationValid: Boolean(params.calibration?.valid && params.calibration?.mode === 'calibrated'),
    },
    limitationsAndAssumptions: [
      'Candidate conflict events require human review in Validation Lab before formal road engineering decisions.',
      params.calibration?.valid && params.calibration?.mode === 'calibrated'
        ? 'Camera ground-plane homography calibration active.'
        : 'Uncalibrated image-plane coordinates: spatial projections and 3D scene offsets are approximate visual reconstructions.',
      'Recommended interventions are investigation prompts requiring certified traffic engineering audit.',
    ],
  };

  return { reportRecord, artifactJson };
}
