import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSpatialHotspots, buildSpatialHeatmapGrid } from './spatialHeatmap.ts';
import { computeRoadSafetyPriorityIndex } from './safetyPriorityIndex.ts';
import {
  DIGITAL_TWIN_INTERVENTIONS,
  runDigitalTwinScenario,
} from './digitalTwinSimulator.ts';
import { generateSmartSafetyRecommendations } from './actionEngine.ts';
import { answerSafetyConsultantQuestion } from './safetyConsultant.ts';
import { validateVideoFileMeta } from './validation.ts';
import { calculateProvisionalRiskScore } from './riskScoring.ts';
import type {
  ConflictEvent,
  ConflictFingerprint,
  RoadLocation,
  VideoRecord,
} from '../types/roadshadow.ts';

const SAMPLE_LOC: RoadLocation = {
  id: 'loc_1',
  projectId: 'proj_1',
  ownerId: 'u_1',
  name: 'Anand Station Junction',
  address: 'Station Road',
  city: 'Anand',
  state: 'Gujarat',
  country: 'India',
  locationType: 'Intersection',
  latitude: 22.56,
  longitude: 72.93,
  description: 'Urban arterial junction',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
};

const SAMPLE_VID: VideoRecord = {
  id: 'vid_1',
  projectId: 'proj_1',
  locationId: 'loc_1',
  cameraId: 'cam_1',
  ownerId: 'u_1',
  title: 'Morning peak cam',
  fileName: 'clip.mp4',
  mimeType: 'video/mp4',
  fileSizeBytes: 2400000,
  fileUrl: '/api/uploads/files/clip.mp4',
  durationSec: 30,
  fps: 25,
  width: 1920,
  height: 1080,
  recordingDate: '2026-12-01',
  recordingTime: '10:00:00',
  roadType: 'Urban Intersection',
  description: 'Morning peak clip',
  status: 'Completed',
  detectionsSummary: {
    total_detections: 1200,
    unique_tracks: 34,
    by_class: { car: 900, person: 300 },
    unique_by_class: { car: 26, person: 8 },
  },
  isDemonstration: false,
  createdAt: '2026-12-01T10:01:00.000Z',
  updatedAt: '2026-12-01T10:02:00.000Z',
};

const SAMPLE_EVENTS: ConflictEvent[] = [
  {
    id: 'cnf_ped_1',
    videoId: 'vid_1',
    projectId: 'proj_1',
    locationId: 'loc_1',
    ownerId: 'u_1',
    timestampSec: 6.4,
    frameNumber: 160,
    occurredAt: '2026-12-01T10:00:06.400Z',
    conflictType: 'Pedestrian versus vehicle',
    originalConflictType: 'Pedestrian versus vehicle',
    severity: 'critical',
    locationXy: [960, 648],
    locationWorldM: [5.2, 6.1],
    riskScore: 88,
    riskCategory: 'Critical',
    interactionTier: 'Near miss',
    detectionConfidence: 0.84,
    measurementQuality: 'calibrated',
    estimatedTtcSec: 0.9,
    estimatedPetSec: 0.8,
    evasiveManeuverDetected: true,
    estimatedMinSeparationPx: 42,
    estimatedMinSeparationMeters: 1.35,
    relativeSpeedPxPerSec: 180,
    relativeSpeedMps: 8.4,
    trajectoryConvergenceDeg: 82,
    movementDirection: 'Northbound vs Eastbound',
    roadUsers: ['person', 'car'],
    involvedTrackIds: ['TRK-0001', 'TRK-0004'],
    contributingFactors: ['Low estimated TTC (0.9s)', 'Pedestrian exposure'],
    measurementLimitations: ['Planar homography assumption'],
    evidenceSummary: 'Car converged on pedestrian crossing path with 1.35m clearance.',
    validationStatus: 'Verified',
    isDemonstration: false,
    createdAt: '2026-12-01T10:02:00.000Z',
    updatedAt: '2026-12-01T10:02:00.000Z',
  },
  {
    id: 'cnf_ped_2',
    videoId: 'vid_1',
    projectId: 'proj_1',
    locationId: 'loc_1',
    ownerId: 'u_1',
    timestampSec: 18.2,
    frameNumber: 455,
    occurredAt: '2026-12-01T10:00:18.200Z',
    conflictType: 'Pedestrian versus vehicle',
    originalConflictType: 'Pedestrian versus vehicle',
    severity: 'high',
    locationXy: [980, 655],
    locationWorldM: [5.4, 6.2],
    riskScore: 76,
    riskCategory: 'High',
    interactionTier: 'Near miss',
    detectionConfidence: 0.81,
    measurementQuality: 'calibrated',
    estimatedTtcSec: 1.4,
    estimatedPetSec: 1.1,
    evasiveManeuverDetected: false,
    estimatedMinSeparationPx: 54,
    estimatedMinSeparationMeters: 1.8,
    relativeSpeedPxPerSec: 150,
    relativeSpeedMps: 7.1,
    trajectoryConvergenceDeg: 78,
    movementDirection: 'Northbound vs Eastbound',
    roadUsers: ['person', 'motorcycle'],
    involvedTrackIds: ['TRK-0008', 'TRK-0009'],
    contributingFactors: ['Short PET (1.1s)'],
    measurementLimitations: ['Planar homography assumption'],
    evidenceSummary: 'Motorcycle crossed near pedestrian at crosswalk.',
    validationStatus: 'Pending review',
    isDemonstration: false,
    createdAt: '2026-12-01T10:02:00.000Z',
    updatedAt: '2026-12-01T10:02:00.000Z',
  },
];

const SAMPLE_FPS: ConflictFingerprint[] = [
  {
    id: 'FP-001',
    projectId: 'proj_1',
    locationId: 'loc_1',
    ownerId: 'u_1',
    locationName: 'Anand Station Junction',
    patternLabel: 'Repeated Pedestrian Crossing Conflict (Core)',
    conflictType: 'Pedestrian versus vehicle',
    conflictZone: 'Central-Core Quadrant',
    roadUserCombo: 'car + person',
    timeWindow: '10:00–10:30',
    dayOfWeekPattern: 'Weekday Morning',
    movementDirection: 'Northbound vs Eastbound',
    observedCount: 2,
    isPreliminary: false,
    riskDistribution: { Critical: 1, High: 1, Medium: 0, Low: 0 },
    linkedEventIds: ['cnf_ped_1', 'cnf_ped_2'],
    contributingFactors: ['Low estimated TTC'],
    suggestedInvestigation: 'Review pedestrian signal split.',
    investigationStatus: 'Monitoring',
    periodTrend: [{ period: 'Clip 1', count: 2, avgRiskScore: 82 }],
    avgTtcSec: 1.15,
    avgPetSec: 0.95,
    createdAt: '2026-12-01T10:02:00.000Z',
    updatedAt: '2026-12-01T10:02:00.000Z',
  },
];

test('spatialHeatmap builds observed hotspot clusters and normalized density grid', () => {
  const hotspots = buildSpatialHotspots(SAMPLE_EVENTS, [SAMPLE_VID]);
  assert.equal(hotspots.length, 1);
  assert.equal(hotspots[0].eventCount, 2);
  assert.equal(hotspots[0].isPedestrianHotspot, true);
  assert.equal(hotspots[0].classificationLabel, 'Observed conflict hotspot');

  const grid = buildSpatialHeatmapGrid(SAMPLE_EVENTS, [SAMPLE_VID]);
  assert.ok(grid.length > 0);
  assert.ok(grid.some((c) => c.intensity > 0.7));
});

test('computeRoadSafetyPriorityIndex calculates bounded 0-100 score and factors', () => {
  const rspi = computeRoadSafetyPriorityIndex({
    location: SAMPLE_LOC,
    events: SAMPLE_EVENTS,
    fingerprints: SAMPLE_FPS,
    videos: [SAMPLE_VID],
  });
  assert.ok(rspi.score > 40 && rspi.score <= 100);
  assert.equal(rspi.calibrationStatus, 'calibrated');
  assert.equal(rspi.analyzedFrames, 750);
  assert.equal(rspi.factors.length, 6);
  assert.match(rspi.limitationDisclosure, /NOT a validated crash-risk prediction/i);
});

test('digitalTwinSimulator exposes all 8 interventions and calculates baseline vs proposed deltas', () => {
  assert.equal(DIGITAL_TWIN_INTERVENTIONS.length, 8);
  const sim = runDigitalTwinScenario({
    location: SAMPLE_LOC,
    events: SAMPLE_EVENTS,
    videos: [SAMPLE_VID],
    selectedInterventions: ['dedicated_pedestrian_crossing', 'speed_calming'],
  });
  assert.equal(sim.geometryMode, 'calibrated_ground_plane');
  assert.ok(sim.proposed.modelledConflictExposureScore < sim.baseline.modelledConflictExposureScore);
  assert.ok(sim.deltas.estimatedSeparationGainPct > 0);
  assert.ok((sim.deltas.modelledTtcDeltaSec ?? 0) > 0);
});

test('generateSmartSafetyRecommendations ranks pedestrian protection from repeated evidence', () => {
  const recs = generateSmartSafetyRecommendations({
    events: SAMPLE_EVENTS,
    fingerprints: SAMPLE_FPS,
    locations: [SAMPLE_LOC],
  });
  assert.ok(recs.length >= 1);
  assert.equal(recs[0].interventionId, 'dedicated_pedestrian_crossing');
  assert.deepEqual(recs[0].linkedIncidentIds, ['cnf_ped_1', 'cnf_ped_2']);
  assert.ok(recs[0].limitations.length > 0);
});

test('answerSafetyConsultantQuestion retrieves exact incident citations and guards unsupported topics', () => {
  const recs = generateSmartSafetyRecommendations({
    events: SAMPLE_EVENTS,
    fingerprints: SAMPLE_FPS,
    locations: [SAMPLE_LOC],
  });
  const dt = runDigitalTwinScenario({
    location: SAMPLE_LOC,
    events: SAMPLE_EVENTS,
    videos: [SAMPLE_VID],
    selectedInterventions: ['modified_signal_timing'],
  });

  const pedAns = answerSafetyConsultantQuestion('Which incidents involved pedestrians?', {
    events: SAMPLE_EVENTS,
    fingerprints: SAMPLE_FPS,
    locations: [SAMPLE_LOC],
    recommendations: recs,
    digitalTwinComparison: dt,
  });
  assert.ok(pedAns.citations.some((c) => c.incidentId === 'cnf_ped_1'));
  assert.match(pedAns.answer, /cnf_ped_1/);

  const dtAns = answerSafetyConsultantQuestion('Compare baseline and proposed junction layouts', {
    events: SAMPLE_EVENTS,
    fingerprints: SAMPLE_FPS,
    locations: [SAMPLE_LOC],
    digitalTwinComparison: dt,
  });
  assert.match(dtAns.answer, /Scenario/i);

  const badAns = answerSafetyConsultantQuestion('What was the weather and license plate number?', {
    events: SAMPLE_EVENTS,
    fingerprints: SAMPLE_FPS,
    locations: [SAMPLE_LOC],
  });
  assert.ok(badAns.unsupportedNotice);
});

test('validateVideoFileMeta supports AVI alongside MP4/MOV/WebM and riskScoring differentiates collision candidates', () => {
  assert.equal(validateVideoFileMeta('junction.avi', 'video/x-msvideo', 2048, 250).valid, true);
  assert.equal(validateVideoFileMeta('junction.avi', '', 2048, 250).valid, true);
  assert.equal(validateVideoFileMeta('malware.bat', 'text/plain', 2048, 250).valid, false);

  const collisionTier = calculateProvisionalRiskScore({
    estimatedTtcSec: 0.2,
    estimatedPetSec: 0.15,
    estimatedMinSeparationPx: 10,
    estimatedMinSeparationMeters: 0.4,
    relativeSpeedPxPerSec: 260,
    relativeSpeedMps: 12.0,
    trajectoryConvergenceDeg: 95,
    roadUsers: ['car', 'motorcycle'],
    detectionConfidence: 0.85,
    measurementQuality: 'calibrated',
    abruptDecelerationDetected: true,
    evasiveManeuverDetected: true,
  });
  assert.equal(collisionTier.interactionTier, 'Observed collision candidate');

  const elevatedTier = calculateProvisionalRiskScore({
    estimatedTtcSec: 2.2,
    estimatedPetSec: 1.9,
    estimatedMinSeparationPx: 85,
    estimatedMinSeparationMeters: 2.8,
    relativeSpeedPxPerSec: 110,
    relativeSpeedMps: 5.5,
    trajectoryConvergenceDeg: 55,
    roadUsers: ['car', 'car'],
    detectionConfidence: 0.85,
    measurementQuality: 'calibrated',
  });
  assert.equal(elevatedTier.interactionTier, 'Elevated trajectory conflict');
});
