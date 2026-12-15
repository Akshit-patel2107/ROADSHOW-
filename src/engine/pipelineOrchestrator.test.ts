import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAutoSafetyReportPayload,
  buildAutoVideoSceneSpec,
  derivePipelineModuleStatuses,
} from './pipelineOrchestrator';
import type {
  ConflictEvent,
  CvTrackRecord,
  ProcessingJob,
  RoadLocation,
  VideoRecord,
} from '../types/roadshadow';

const MOCK_LOC: RoadLocation = {
  id: 'loc_orch_1',
  projectId: 'proj_orch_1',
  ownerId: 'u_1',
  name: 'Chennai Adyar Junction',
  address: 'LB Road',
  city: 'Chennai',
  state: 'TN',
  country: 'India',
  latitude: 13.001,
  longitude: 80.256,
  locationType: 'Intersection',
  description: 'Signalized urban junction',
  createdAt: '2026-12-01T08:00:00Z',
  updatedAt: '2026-12-01T08:00:00Z',
};

const MOCK_VIDEO: VideoRecord = {
  id: 'vid_orch_1',
  projectId: 'proj_orch_1',
  locationId: 'loc_orch_1',
  cameraId: 'cam_1',
  ownerId: 'u_1',
  title: 'Adyar Junction Peak Clip',
  fileName: 'adyar_peak.mp4',
  mimeType: 'video/mp4',
  fileSizeBytes: 2048000,
  fileUrl: '/api/media/adyar_peak.mp4',
  recordingDate: '2026-12-01',
  recordingTime: '18:10',
  roadType: 'Intersection',
  description: 'Peak hour traffic',
  durationSec: 25,
  width: 1280,
  height: 720,
  fps: 30,
  status: 'Completed',
  isDemonstration: false,
  createdAt: '2026-12-01T18:10:00Z',
  updatedAt: '2026-12-01T18:11:00Z',
};

const MOCK_JOB: ProcessingJob = {
  id: 'job_orch_1',
  videoId: 'vid_orch_1',
  projectId: 'proj_orch_1',
  ownerId: 'u_1',
  status: 'Completed',
  progress: 100,
  engineMode: 'CV_SERVICE',
  modelVersion: 'YOLOv8 + ByteTrack',
  analyzedFrames: 750,
  processingTimeMs: 4200,
  detectedObjectCount: 18,
  trackingCount: 9,
  conflictCount: 1,
  warnings: [],
  createdAt: '2026-12-01T18:10:00Z',
  updatedAt: '2026-12-01T18:11:00Z',
};

const MOCK_TRACKS: CvTrackRecord[] = [
  {
    id: '201',
    class: 'motorcycle',
    avg_confidence: 0.82,
    speed_px_per_s: 34,
    trajectory: [
      { frame: 10, t: 1, x: 0.3, y: 0.5, w: 0.05, h: 0.07 },
      { frame: 40, t: 3, x: 0.5, y: 0.5, w: 0.05, h: 0.07 },
    ],
  },
];

const MOCK_EVENTS: ConflictEvent[] = [
  {
    id: 'ev_orch_1',
    videoId: 'vid_orch_1',
    projectId: 'proj_orch_1',
    locationId: 'loc_orch_1',
    ownerId: 'u_1',
    timestampSec: 3.0,
    frameNumber: 90,
    occurredAt: '2026-12-01T18:10:03Z',
    conflictType: 'Motorcycle versus turning car',
    originalConflictType: 'Motorcycle versus turning car',
    locationXy: [0.5, 0.5],
    riskScore: 76,
    riskCategory: 'High',
    detectionConfidence: 0.82,
    measurementQuality: 'uncalibrated_pixel',
    estimatedTtcSec: 1.2,
    estimatedPetSec: 0.9,
    estimatedMinSeparationPx: 18,
    relativeSpeedPxPerSec: 28,
    trajectoryConvergenceDeg: 64,
    movementDirection: 'N-S two-wheeler vs turning car',
    roadUsers: ['motorcycle', 'car'],
    involvedTrackIds: ['201'],
    contributingFactors: ['Turning conflict'],
    measurementLimitations: ['Uncalibrated camera'],
    evidenceSummary: 'Candidate turning interaction near junction center',
    validationStatus: 'Pending review',
    isDemonstration: false,
    createdAt: '2026-12-01T18:11:00Z',
    updatedAt: '2026-12-01T18:11:00Z',
  },
];

test('derivePipelineModuleStatuses reports honest intermediate, failed, and uncalibrated limitation states', () => {
  const waiting = derivePipelineModuleStatuses({ workflowStatus: 'Draft' });
  assert.equal(waiting.length, 12);
  assert.ok(waiting.every((m) => m.status === 'Waiting'));

  const scanning = derivePipelineModuleStatuses({ workflowStatus: 'Fast Scan' });
  assert.equal(scanning.find((m) => m.key === 'video_upload')?.status, 'Completed');
  assert.equal(scanning.find((m) => m.key === 'object_detection')?.status, 'Processing');
  assert.equal(scanning.find((m) => m.key === 'report_generation')?.status, 'Waiting');

  const uncalibratedDone = derivePipelineModuleStatuses({
    workflowStatus: 'Completed',
    calibrated: false,
    hasAnnotatedVideo: false,
    has3DScene: true,
    hasAutoReport: true,
  });
  assert.equal(
    uncalibratedDone.find((m) => m.key === '3d_mapping')?.status,
    'Completed with limitations'
  );
  assert.equal(
    uncalibratedDone.find((m) => m.key === 'annotated_video')?.status,
    'Not available'
  );

  const failed = derivePipelineModuleStatuses({
    workflowStatus: 'Failed',
    job: { ...MOCK_JOB, status: 'Failed', errorMessage: 'Corrupt stream' },
  });
  assert.equal(failed.find((m) => m.key === 'video_upload')?.status, 'Completed');
  assert.equal(failed.find((m) => m.key === 'object_detection')?.status, 'Failed');
});

test('buildAutoVideoSceneSpec and buildAutoSafetyReportPayload produce connected zero-fabrication artifacts', () => {
  const scene = buildAutoVideoSceneSpec({
    projectId: 'proj_orch_1',
    ownerId: 'u_1',
    locationId: 'loc_orch_1',
    video: MOCK_VIDEO,
  });
  assert.equal(scene.id, 'scene3d_vid_orch_1');
  assert.equal(scene.reliability, 'approximate_visual_uncalibrated');

  const { reportRecord, artifactJson } = buildAutoSafetyReportPayload({
    reportId: 'rep_auto_vid_orch_1',
    projectId: 'proj_orch_1',
    ownerId: 'u_1',
    video: MOCK_VIDEO,
    job: MOCK_JOB,
    events: MOCK_EVENTS,
    locations: [MOCK_LOC],
    tracks: MOCK_TRACKS,
    sceneSpec: scene,
  });

  assert.equal(reportRecord.id, 'rep_auto_vid_orch_1');
  assert.equal(reportRecord.metricsSnapshot.totalEvents, 1);
  assert.equal(reportRecord.metricsSnapshot.verifiedEvents, 0);
  assert.equal(artifactJson.analysisJobId, 'job_orch_1');
  const reg = artifactJson.conflictFingerprintRegister as Array<{ conflictCode: string }>;
  assert.equal(reg.length, 1);
  assert.equal(reg[0].conflictCode, 'CF-0001');
});
