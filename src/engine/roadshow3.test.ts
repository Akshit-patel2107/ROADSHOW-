import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeRoadPhotoPixels,
  buildConflict3DPoints,
  buildSimulatedProposedTrajectories,
  createDefaultRoad3DSceneSpec,
  interpolateRoadUsersAtTime,
} from './road3dScene';
import { computeValidationMetrics, exportValidationReportCsv } from './validationLab';
import { analyzeVruIntelligence } from './vruIntelligence';
import { buildConflictFingerprints, buildFingerprintExplainabilityNote } from './conflictFingerprint';
import type {
  ConflictEvent,
  CvTrackRecord,
  DigitalTwinTrajectoryPath,
  MissedEventRecord,
  RoadLocation,
  VideoRecord,
} from '../types/roadshadow';

const MOCK_LOCATION: RoadLocation = {
  id: 'loc_test_1',
  projectId: 'proj_test_1',
  ownerId: 'u_1',
  name: 'Guindy Kathipara Junction',
  address: 'GST Road',
  city: 'Chennai',
  state: 'TN',
  country: 'India',
  latitude: 13.0067,
  longitude: 80.2206,
  locationType: 'Intersection',
  description: 'Test intersection',
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
};

const MOCK_VIDEO: VideoRecord = {
  id: 'vid_1',
  projectId: 'proj_test_1',
  locationId: 'loc_test_1',
  cameraId: 'cam_1',
  ownerId: 'u_1',
  title: 'Evening Junction Daylight Clip',
  fileName: 'junction.mp4',
  mimeType: 'video/mp4',
  fileSizeBytes: 1024000,
  fileUrl: '/api/media/junction.mp4',
  recordingDate: '2026-12-01',
  recordingTime: '17:30',
  roadType: 'Intersection',
  description: 'Clear daylight intersection footage',
  durationSec: 30,
  status: 'Completed',
  isDemonstration: false,
  tracks: [
    {
      id: '101',
      class: 'car',
      avg_confidence: 0.88,
      speed_px_per_s: 40,
      trajectory: [
        { frame: 0, t: 0, x: 0.2, y: 0.5, w: 0.1, h: 0.1 },
        { frame: 30, t: 5, x: 0.5, y: 0.5, w: 0.1, h: 0.1 },
        { frame: 60, t: 10, x: 0.8, y: 0.5, w: 0.1, h: 0.1 },
      ],
    },
    {
      id: '102',
      class: 'person',
      avg_confidence: 0.42,
      speed_px_per_s: 12,
      trajectory: [
        { frame: 20, t: 4, x: 0.5, y: 0.4, w: 0.04, h: 0.09 },
        { frame: 35, t: 6, x: 0.5, y: 0.52, w: 0.04, h: 0.09 },
      ],
    },
  ],
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
};

const MOCK_EVENTS: ConflictEvent[] = [
  {
    id: 'ev_1',
    videoId: 'vid_1',
    projectId: 'proj_test_1',
    locationId: 'loc_test_1',
    ownerId: 'u_1',
    timestampSec: 5.0,
    frameNumber: 150,
    occurredAt: '2026-12-01T17:30:05Z',
    conflictType: 'Pedestrian versus vehicle',
    originalConflictType: 'Pedestrian versus vehicle',
    locationXy: [0.5, 0.5],
    riskScore: 84,
    riskCategory: 'Critical',
    detectionConfidence: 0.85,
    measurementQuality: 'uncalibrated_pixel',
    estimatedTtcSec: 0.9,
    estimatedPetSec: 0.7,
    estimatedMinSeparationPx: 14,
    relativeSpeedPxPerSec: 36,
    trajectoryConvergenceDeg: 78,
    movementDirection: 'Crosswalk N-S vs E-W car',
    roadUsers: ['person', 'car'],
    involvedTrackIds: ['101', '102'],
    contributingFactors: ['Turn blind spot'],
    measurementLimitations: ['Uncalibrated camera'],
    evidenceSummary: 'Car turning through crosswalk near pedestrian #102',
    validationStatus: 'Verified',
    isDemonstration: false,
    createdAt: '2026-12-01T17:31:00Z',
    updatedAt: '2026-12-01T17:31:00Z',
  },
  {
    id: 'ev_2',
    videoId: 'vid_1',
    projectId: 'proj_test_1',
    locationId: 'loc_test_1',
    ownerId: 'u_1',
    timestampSec: 12.0,
    frameNumber: 360,
    occurredAt: '2026-12-01T17:45:12Z',
    conflictType: 'Pedestrian versus vehicle',
    originalConflictType: 'Pedestrian versus vehicle',
    locationXy: [0.51, 0.49],
    riskScore: 54,
    riskCategory: 'Medium',
    detectionConfidence: 0.42,
    measurementQuality: 'uncalibrated_pixel',
    estimatedTtcSec: 1.8,
    estimatedPetSec: 1.5,
    estimatedMinSeparationPx: 26,
    relativeSpeedPxPerSec: 22,
    trajectoryConvergenceDeg: 45,
    movementDirection: 'Crosswalk N-S vs E-W car',
    roadUsers: ['person', 'car'],
    involvedTrackIds: ['102'],
    contributingFactors: ['Mixed traffic'],
    measurementLimitations: ['Uncalibrated camera'],
    evidenceSummary: 'Low-confidence pedestrian close pass',
    validationStatus: 'Uncertain',
    isDemonstration: false,
    createdAt: '2026-12-01T17:46:00Z',
    updatedAt: '2026-12-01T17:46:00Z',
  },
  {
    id: 'ev_3_fp',
    videoId: 'vid_1',
    projectId: 'proj_test_1',
    locationId: 'loc_test_1',
    ownerId: 'u_1',
    timestampSec: 18.0,
    frameNumber: 540,
    occurredAt: '2026-12-01T17:50:18Z',
    conflictType: 'Motorcycle versus turning car',
    originalConflictType: 'Motorcycle versus turning car',
    locationXy: [0.3, 0.6],
    riskScore: 68,
    riskCategory: 'High',
    detectionConfidence: 0.72,
    measurementQuality: 'uncalibrated_pixel',
    estimatedTtcSec: 1.3,
    estimatedMinSeparationPx: 19,
    relativeSpeedPxPerSec: 28,
    trajectoryConvergenceDeg: 60,
    movementDirection: 'Parallel shadow false alarm',
    roadUsers: ['motorcycle', 'car'],
    involvedTrackIds: ['101'],
    contributingFactors: [],
    measurementLimitations: [],
    evidenceSummary: 'Rejected shadow false positive',
    validationStatus: 'False positive',
    isDemonstration: false,
    createdAt: '2026-12-01T17:51:00Z',
    updatedAt: '2026-12-01T17:51:00Z',
  },
  {
    id: 'ev_4_pending',
    videoId: 'vid_1',
    projectId: 'proj_test_1',
    locationId: 'loc_test_1',
    ownerId: 'u_1',
    timestampSec: 24.0,
    frameNumber: 720,
    occurredAt: '2026-12-01T17:55:24Z',
    conflictType: 'Crossing conflict',
    originalConflictType: 'Crossing conflict',
    locationXy: [0.6, 0.55],
    riskScore: 32,
    riskCategory: 'Low',
    detectionConfidence: 0.77,
    measurementQuality: 'uncalibrated_pixel',
    estimatedTtcSec: 2.6,
    estimatedMinSeparationPx: 38,
    relativeSpeedPxPerSec: 15,
    trajectoryConvergenceDeg: 35,
    movementDirection: 'Auto rickshaw passing car',
    roadUsers: ['auto_rickshaw', 'car'],
    involvedTrackIds: ['101'],
    contributingFactors: [],
    measurementLimitations: [],
    evidenceSummary: 'Informational passing event awaiting review',
    validationStatus: 'Pending review',
    isDemonstration: false,
    createdAt: '2026-12-01T17:56:00Z',
    updatedAt: '2026-12-01T17:56:00Z',
  },
];

test('analyzeRoadPhotoPixels extracts deterministic structural road cues from RGBA buffer', () => {
  const w = 32;
  const h = 32;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const idx = (y * w + x) * 4;
      // Dark asphalt corridor down the middle columns x in [10..21]
      const inRoad = x >= 10 && x <= 21;
      const val = inRoad ? 65 : 190;
      rgba[idx] = val;
      rgba[idx + 1] = val;
      rgba[idx + 2] = inRoad ? 68 : 165;
      rgba[idx + 3] = 255;
    }
  }
  const metrics = analyzeRoadPhotoPixels(rgba, w, h);
  assert.ok(metrics.asphaltCoveragePct > 25);
  assert.equal(metrics.detectedTopologyHint, '2_way_corridor');
});

test('buildConflict3DPoints assigns #CF codes, restrained tiers, and excludes False Positives by default', () => {
  const scene = createDefaultRoad3DSceneSpec({
    projectId: 'proj_test_1',
    ownerId: 'u_1',
    video: MOCK_VIDEO,
  });
  assert.equal(scene.reliability, 'approximate_visual_uncalibrated');

  const points = buildConflict3DPoints(MOCK_EVENTS, [MOCK_VIDEO], scene);
  // ev_3_fp excluded by default -> 3 points
  assert.equal(points.length, 3);
  assert.equal(points[0].conflictCode, '#CF-001');
  assert.equal(points[0].priorityTier, 'high');
  assert.equal(points[1].conflictCode, '#CF-002');
  assert.equal(points[1].priorityTier, 'uncertain');
  assert.equal(points[2].conflictCode, '#CF-003');
  assert.equal(points[2].priorityTier, 'informational');
});

test('interpolateRoadUsersAtTime synchronizes 3D actor position smoothly at video tSec', () => {
  const scene = createDefaultRoad3DSceneSpec({
    projectId: 'proj_test_1',
    ownerId: 'u_1',
    video: MOCK_VIDEO,
  });
  const actorsAtMid = interpolateRoadUsersAtTime(
    MOCK_VIDEO.tracks as CvTrackRecord[],
    MOCK_EVENTS,
    5.0,
    scene
  );
  assert.equal(actorsAtMid.length, 2);
  const carActor = actorsAtMid.find((a) => a.trackId === '101');
  assert.ok(carActor);
  assert.ok(Math.abs(carActor.position3D[0]) < 0.5);
  assert.equal(carActor.isInvolvedInConflict, true);
});

test('buildSimulatedProposedTrajectories adjusts paths cleanly when proposed elements exist', () => {
  const baseline: DigitalTwinTrajectoryPath[] = [
    {
      trackId: 'p1',
      objectClass: 'person',
      isInvolvedInConflict: true,
      pointsNorm: [
        { x: 0.4, y: 0.6, t: 1 },
        { x: 0.6, y: 0.6, t: 2 },
      ],
    },
  ];
  const proposed = buildSimulatedProposedTrajectories(
    baseline,
    [
      {
        id: 'cw_1',
        kind: 'crosswalk',
        label: 'Proposed Crosswalk',
        x1: 0.35,
        y1: 0.72,
        x2: 0.65,
        y2: 0.72,
        isProposed: true,
      },
    ],
    ['pedestrian_crossing_relocation']
  );
  assert.ok(proposed[0].pointsNorm[0].y > baseline[0].pointsNorm[0].y);
});

test('Validation Lab computes exact TP/FP/FN precision, recall, F1 and never fakes metrics on empty GT', () => {
  const emptySummary = computeValidationMetrics([MOCK_EVENTS[3]], [], [], [MOCK_VIDEO]);
  assert.equal(emptySummary.precisionPct, null);
  assert.equal(emptySummary.recallPct, null);
  assert.equal(emptySummary.f1Pct, null);
  assert.equal(emptySummary.pendingReviewCount, 1);

  const missed: MissedEventRecord[] = [
    {
      id: 'fn_1',
      projectId: 'proj_test_1',
      videoId: 'vid_1',
      locationId: 'loc_test_1',
      timestampSec: 9.4,
      roadUsers: ['person', 'car'],
      conflictType: 'Pedestrian versus vehicle',
      lightingCondition: 'daylight',
      description: 'Missed jaywalking near miss',
      loggedByUid: 'u_1',
      loggedByName: 'Akshit',
      createdAt: '2026-12-01T18:00:00Z',
    },
  ];

  // From MOCK_EVENTS: 1 Verified (TP), 1 False positive (FP), 1 Uncertain, 1 Pending + 1 Missed (FN)
  const summary = computeValidationMetrics(
    MOCK_EVENTS,
    missed,
    MOCK_VIDEO.tracks as CvTrackRecord[],
    [MOCK_VIDEO]
  );
  assert.equal(summary.confirmedRelevantTp, 1);
  assert.equal(summary.falsePositivesFp, 1);
  assert.equal(summary.missedEventsFn, 1);
  assert.equal(summary.uncertainCount, 1);
  assert.equal(summary.pendingReviewCount, 1);
  assert.equal(summary.precisionPct, 50);
  assert.equal(summary.recallPct, 50);
  assert.equal(summary.f1Pct, 50);
  assert.equal(summary.falsePositiveRatePct, 50);
  assert.equal(summary.labelledDatasetSize, 3);

  const csv = exportValidationReportCsv(summary, MOCK_EVENTS, missed);
  assert.ok(csv.includes('AI_CANDIDATE,ev_1'));
  assert.ok(csv.includes('HUMAN_MISSED,fn_1'));
});

test('VRU Intelligence & Explainable Fingerprints analyze vulnerable road users and cluster reasoning', () => {
  const vru = analyzeVruIntelligence(MOCK_EVENTS, [MOCK_VIDEO]);
  // ev_3_fp excluded -> ev_1 (person), ev_2 (person), ev_4_pending (auto_rickshaw)
  assert.equal(vru.totalVruEvents, 3);
  assert.equal(vru.pedestrianCrossingEvents, 2);
  assert.equal(vru.autoRickshawInteractions, 1);
  assert.ok(vru.uncertainClassificationCount >= 1);

  const fps = buildConflictFingerprints(MOCK_EVENTS, [MOCK_LOCATION]);
  assert.ok(fps.length >= 1);
  const note = buildFingerprintExplainabilityNote(fps[0], MOCK_EVENTS.slice(0, 2));
  assert.ok(note.includes('Guindy Kathipara Junction'));
  assert.ok(note.includes('Pedestrian versus vehicle'));
});
