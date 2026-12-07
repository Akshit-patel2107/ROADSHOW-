import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateProvisionalRiskScore, classifyRiskBand } from './riskScoring';
import { computeRoadRiskAssessment } from './roadRiskEngine';
import { buildRoadshadowAiVideoSummary } from './videoIntelligenceSummary';
import { answerSafetyConsultantQuestion } from './safetyConsultant';
import { buildConflictFingerprints } from './conflictFingerprint';
import {
  analyzeDetectionsForConflicts,
  detectEvasiveManeuver,
  estimatePostEncroachmentTimeSec,
  mapCvConflictsToConflictEvents,
  runDevelopmentFallbackCvAdapter,
} from './cvTrajectoryAnalyzer';
import {
  JUNCTION_INTERVENTIONS,
  runJunctionImprovementSimulation,
} from './junctionSimulation';
import {
  canPerformAction,
  validateCoordinates,
  validateVideoFileMeta,
} from './validation';
import type { ConflictEvent, FrameDetection, RoadLocation, TrackedTrajectory } from '../types/roadshadow';

test('Risk scoring classifies provisional bands accurately and keeps confidence separate', () => {
  assert.equal(classifyRiskBand(12), 'Low');
  assert.equal(classifyRiskBand(38), 'Medium');
  assert.equal(classifyRiskBand(64), 'High');
  assert.equal(classifyRiskBand(82), 'Critical');

  const result = calculateProvisionalRiskScore({
    estimatedTtcSec: 0.9,
    estimatedPetSec: 0.7,
    evasiveManeuverDetected: true,
    estimatedMinSeparationPx: 24,
    relativeSpeedPxPerSec: 185,
    trajectoryConvergenceDeg: 90,
    roadUsers: ['person', 'car'],
    detectionConfidence: 0.65,
    measurementQuality: 'uncalibrated_pixel',
  });

  assert.equal(result.isProvisional, true);
  assert.equal(result.riskCategory, 'Critical');
  assert.equal(result.interactionTier, 'Near miss');
  assert.equal(result.detectionConfidence, 0.65);
  assert.ok(result.riskScore >= 75 && result.riskScore <= 100);
  assert.ok(
    result.measurementLimitations.some((m) => m.includes('not a validated accident probability'))
  );
  assert.ok(
    result.measurementLimitations.some((m) => m.includes('pixel-space estimates'))
  );
});

test('Risk scoring applies vulnerable road user weight to scooters', () => {
  const scooterScore = calculateProvisionalRiskScore({
    estimatedTtcSec: 1.5,
    estimatedMinSeparationPx: 40,
    relativeSpeedPxPerSec: 140,
    trajectoryConvergenceDeg: 75,
    roadUsers: ['scooter', 'truck'],
    detectionConfidence: 0.85,
    measurementQuality: 'uncalibrated_pixel',
  });
  const carScore = calculateProvisionalRiskScore({
    estimatedTtcSec: 1.5,
    estimatedMinSeparationPx: 40,
    relativeSpeedPxPerSec: 140,
    trajectoryConvergenceDeg: 75,
    roadUsers: ['car', 'car'],
    detectionConfidence: 0.85,
    measurementQuality: 'uncalibrated_pixel',
  });
  assert.ok(scooterScore.riskScore > carScore.riskScore);
});

test('Risk scoring gracefully handles missing TTC and separation measurements', () => {
  const result = calculateProvisionalRiskScore({
    estimatedTtcSec: null,
    estimatedMinSeparationPx: null,
    relativeSpeedPxPerSec: 110,
    trajectoryConvergenceDeg: 75,
    roadUsers: ['car', 'car'],
    detectionConfidence: 0.88,
    measurementQuality: 'partial_occlusion',
  });

  assert.equal(result.factorBreakdown.ttcComponent, null);
  assert.equal(result.factorBreakdown.separationComponent, null);
  assert.ok(result.riskScore >= 0 && result.riskScore <= 100);
  assert.ok(
    result.measurementLimitations.some((m) => m.includes('Time-to-collision could not be reliably estimated'))
  );
});

test('CV trajectory analyzer rejects static bounding-box overlap without closing motion', () => {
  const staticOverlap: FrameDetection[] = [
    {
      frameNumber: 10,
      timestampSec: 0.4,
      trackingId: 'T1',
      objectClass: 'car',
      confidence: 0.92,
      bbox: { x: 0.4, y: 0.4, w: 0.15, h: 0.15 },
      velocityPxPerSec: { vx: 2, vy: 1 },
      modelVersion: 'test',
    },
    {
      frameNumber: 10,
      timestampSec: 0.4,
      trackingId: 'T2',
      objectClass: 'motorcycle',
      confidence: 0.89,
      bbox: { x: 0.42, y: 0.41, w: 0.08, h: 0.1 },
      velocityPxPerSec: { vx: 2, vy: 1 },
      modelVersion: 'test',
    },
  ];

  const conflicts = analyzeDetectionsForConflicts(staticOverlap);
  assert.equal(conflicts.length, 0);
});

test('PET estimation and evasive maneuver detector respond to crossing paths and sharp heading shifts', () => {
  const trajA: TrackedTrajectory = {
    trackingId: 'TA',
    objectClass: 'scooter',
    firstFrame: 0,
    lastFrame: 60,
    trackingConfidence: 0.9,
    directionLabel: 'Eastbound',
    positions: [
      { frameNumber: 0, timestampSec: 0, cx: 0.2, cy: 0.5 },
      { frameNumber: 25, timestampSec: 1.0, cx: 0.5, cy: 0.5 },
      { frameNumber: 50, timestampSec: 2.0, cx: 0.65, cy: 0.25 },
    ],
  };
  const trajB: TrackedTrajectory = {
    trackingId: 'TB',
    objectClass: 'car',
    firstFrame: 0,
    lastFrame: 60,
    trackingConfidence: 0.92,
    directionLabel: 'Northbound',
    positions: [
      { frameNumber: 0, timestampSec: 0, cx: 0.5, cy: 0.8 },
      { frameNumber: 40, timestampSec: 1.6, cx: 0.5, cy: 0.5 },
      { frameNumber: 65, timestampSec: 2.6, cx: 0.5, cy: 0.2 },
    ],
  };

  const pet = estimatePostEncroachmentTimeSec(trajA, trajB, 1280, 720);
  assert.ok(pet !== null && pet >= 0.5 && pet <= 0.7);
  assert.equal(detectEvasiveManeuver(trajA), true);
  assert.equal(detectEvasiveManeuver(trajB), false);
});

test('Development CV fallback adapter produces transparent warnings and valid conflict events', () => {
  const output = runDevelopmentFallbackCvAdapter({
    videoId: 'vid_test_1',
    projectId: 'proj_1',
    locationId: 'loc_1',
    ownerId: 'user_1',
    durationSec: 20,
    occurredAtIso: '2026-11-20T09:15:00.000Z',
    roadType: 'Intersection',
  });

  assert.ok(output.detections.length > 10);
  assert.ok(output.trajectories.length >= 2);
  assert.ok(output.events.length >= 1);
  assert.ok(output.warnings.some((w) => w.includes('Development CV Fallback Adapter')));
  assert.equal(output.events[0].originalConflictType, output.events[0].conflictType);
});

test('Conflict fingerprint engine requires minimum observations, marks preliminary, and supports verifiedOnly', () => {
  const locations: RoadLocation[] = [
    {
      id: 'loc_a',
      projectId: 'p1',
      ownerId: 'u1',
      name: 'Town Hall Junction',
      address: 'Station Rd',
      city: 'Anand',
      state: 'Gujarat',
      country: 'India',
      latitude: 22.5645,
      longitude: 72.9289,
      locationType: 'Intersection',
      description: '',
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
    },
  ];

  const makeEvt = (id: string, status: ConflictEvent['validationStatus'] = 'Verified'): ConflictEvent => ({
    id,
    videoId: 'v1',
    projectId: 'p1',
    locationId: 'loc_a',
    ownerId: 'u1',
    timestampSec: 12,
    frameNumber: 300,
    occurredAt: '2026-11-18T08:45:00.000Z',
    conflictType: 'Motorcycle versus turning car',
    originalConflictType: 'Motorcycle versus turning car',
    riskScore: 78,
    riskCategory: 'Critical',
    detectionConfidence: 0.9,
    measurementQuality: 'uncalibrated_pixel',
    estimatedTtcSec: 1.1,
    estimatedMinSeparationPx: 30,
    relativeSpeedPxPerSec: 160,
    trajectoryConvergenceDeg: 85,
    movementDirection: 'East-West / Turning',
    roadUsers: ['motorcycle', 'car'],
    involvedTrackIds: ['T1', 'T2'],
    contributingFactors: ['Low TTC'],
    measurementLimitations: ['Uncalibrated'],
    evidenceSummary: 'Summary',
    validationStatus: status,
    isDemonstration: false,
    createdAt: '2026-11-18T08:45:00.000Z',
    updatedAt: '2026-11-18T08:45:00.000Z',
  });

  // 1 event should NOT produce a fingerprint
  assert.equal(buildConflictFingerprints([makeEvt('e1')], locations).length, 0);

  // 2 events + 1 false positive should produce 1 preliminary fingerprint with observedCount = 2
  const fps = buildConflictFingerprints(
    [makeEvt('e1'), makeEvt('e2', 'Pending review'), makeEvt('e3', 'False positive')],
    locations
  );
  assert.equal(fps.length, 1);
  assert.equal(fps[0].observedCount, 2);
  assert.equal(fps[0].isPreliminary, true);
  assert.deepEqual(fps[0].supportingVideoIds, ['v1']);

  // verifiedOnly excludes 'Pending review', leaving only 1 verified event -> 0 fingerprints
  const verifiedFps = buildConflictFingerprints(
    [makeEvt('e1', 'Verified'), makeEvt('e2', 'Pending review')],
    locations,
    undefined,
    { verifiedOnly: true }
  );
  assert.equal(verifiedFps.length, 0);
});

test('Junction Improvement Lab simulation computes diminishing-return deltas and labels estimate transparently', () => {
  assert.equal(JUNCTION_INTERVENTIONS.length, 7);

  const location: RoadLocation = {
    id: 'loc_anand_th',
    projectId: 'proj_1',
    ownerId: 'u1',
    name: 'Town Hall Junction',
    address: 'Station Road',
    city: 'Anand',
    state: 'Gujarat',
    country: 'India',
    latitude: 22.5645,
    longitude: 72.9289,
    locationType: 'Intersection',
    description: 'Four-arm municipal intersection',
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
  };

  const baselineOnly = runJunctionImprovementSimulation({
    location,
    locationEvents: [],
    locationFingerprints: [],
    selectedInterventions: [],
  });
  assert.equal(baselineOnly.isSimulationEstimate, true);
  assert.equal(baselineOnly.deltas.conflictRatePctChange, 0);

  const improved = runJunctionImprovementSimulation({
    location,
    locationEvents: [],
    locationFingerprints: [],
    selectedInterventions: ['pedestrian_crossing_relocation', 'signal_timing', 'dedicated_turning_lanes'],
  });
  assert.equal(improved.isSimulationEstimate, true);
  assert.ok(improved.proposed.simulatedConflictRatePerHr < improved.existing.simulatedConflictRatePerHr);
  assert.ok(improved.deltas.conflictRatePctChange < 0);
  assert.ok(improved.proposed.estimatedRiskIndex < improved.existing.estimatedRiskIndex);
  assert.ok(improved.simulationCaveats.some((c) => c.includes('Simulation Estimate Only')));
});

test('Validation guards reject invalid coordinates, unsupported video formats, and unauthorized RBAC actions', () => {
  assert.equal(validateCoordinates(22.56, 72.92).valid, true);
  assert.equal(validateCoordinates(95, 72.92).valid, false);
  assert.equal(validateCoordinates(0, 0).valid, false);

  assert.equal(validateVideoFileMeta('clip.mp4', 'video/mp4', 1024 * 1024, 250).valid, true);
  assert.equal(validateVideoFileMeta('clip.exe', 'application/octet-stream', 1024, 250).valid, false);
  assert.equal(validateVideoFileMeta('huge.mp4', 'video/mp4', 300 * 1024 * 1024, 250).valid, false);

  assert.equal(canPerformAction('ADMINISTRATOR', 'manage_users'), true);
  assert.equal(canPerformAction('ANALYST', 'manage_users'), false);
  assert.equal(canPerformAction('ANALYST', 'review_events'), true);
  assert.equal(canPerformAction('VIEWER', 'upload_video'), false);
});

test('mapCvConflictsToConflictEvents maps Python CV conflicts cleanly without NaN or fabricated metrics', () => {
  const mapped = mapCvConflictsToConflictEvents({
    conflicts: [
      {
        id: 'cnf_1',
        track_a: 'TRK-0001',
        track_b: 'TRK-0002',
        types: ['person', 'car'],
        conflict_type: 'Pedestrian versus vehicle',
        timestamp: 4.2,
        frame_number: 105,
        ttc: 1.3,
        pet: 0.9,
        severity: 'high',
        location_xy: [640, 420],
        location_world_m: [4.5, 6.2],
        method: 'calibrated_homography_ttc_pet',
        measurement_mode: 'calibrated',
        movement_direction: 'Westbound vs Northbound',
        confidence: 0.88,
        evidence: {
          ttc_s: 1.3,
          pet_s: 0.9,
          min_separation_px: 48,
          min_separation_m: 1.65,
          relative_speed_px_per_s: 175,
          relative_speed_m_per_s: 7.4,
          convergence_deg: 88,
          evasive_maneuver_detected: true,
          measurement_mode: 'calibrated',
          explanation: 'Pedestrian and car converged at crosswalk.',
        },
      },
    ],
    videoId: 'vid_cv_1',
    projectId: 'proj_1',
    locationId: 'loc_1',
    ownerId: 'u1',
    fps: 25,
    occurredAtIso: '2026-12-01T08:30:00.000Z',
  });

  assert.equal(mapped.length, 1);
  assert.equal(mapped[0].conflictType, 'Pedestrian versus vehicle');
  assert.equal(mapped[0].measurementQuality, 'calibrated');
  assert.equal(mapped[0].estimatedTtcSec, 1.3);
  assert.equal(mapped[0].estimatedPetSec, 0.9);
  assert.equal(mapped[0].estimatedMinSeparationMeters, 1.65);
  assert.deepEqual(mapped[0].locationWorldM, [4.5, 6.2]);
  assert.ok(Number.isFinite(mapped[0].riskScore));
});

test('mapCvConflictsToConflictEvents propagates multi-stage verification_status, event_subtype, fusion_reasons, and deduplicated single-track IDs', () => {
  const mapped = mapCvConflictsToConflictEvents({
    conflicts: [
      {
        id: 'cnf_acc_1',
        track_a: 'TRK-0010',
        track_b: 'TRK-0011',
        types: ['car', 'car'],
        conflict_type: 'Rear-end collision candidate',
        verification_status: 'ACCIDENT CANDIDATE',
        event_subtype: 'rear_end_collision',
        evidence_score: 0.84,
        timestamp: 8.5,
        frame_number: 212,
        ttc: 0.4,
        pet: 0.3,
        severity: 'critical',
        risk_score: 92,
        location_xy: [700, 440],
        method: 'multi_stage_image_space_flow',
        measurement_mode: 'uncalibrated_pixel',
        interaction_tier: 'Accident candidate',
        confidence: 0.91,
        evidence: {
          ttc_s: 0.4,
          pet_s: 0.3,
          max_bbox_iou: 0.31,
          post_behavior: 'abrupt_disruption',
          track_stability_score: 0.95,
          fusion_reasons: [
            'Intersecting corridor geometry (rear_end_approach).',
            'Post-interaction speed dropped sharply (Track A drop 62%).',
          ],
          explanation: '[ACCIDENT CANDIDATE · rear_end_collision] Close contact with post-impact speed collapse.',
        },
      },
      {
        id: 'cnf_single_1',
        track_a: 'TRK-0022',
        track_b: 'TRK-0022',
        types: ['car'],
        conflict_type: 'Single-vehicle rollover suspected',
        verification_status: 'POSSIBLE COLLISION',
        event_subtype: 'rollover_suspected',
        evidence_score: 0.64,
        timestamp: 12.1,
        frame_number: 302,
        ttc: null,
        pet: null,
        severity: 'high',
        risk_score: 74,
        location_xy: [510, 390],
        method: 'single_vehicle_kinematic_disruption',
        measurement_mode: 'uncalibrated_pixel',
        interaction_tier: 'Possible collision',
        confidence: 0.78,
        evidence: {
          abrupt_deceleration_detected: true,
          explanation: 'Isolated speed collapse with bounding-box aspect distortion.',
        },
      },
    ],
    videoId: 'vid_cv_2',
    projectId: 'proj_1',
    locationId: 'loc_1',
    ownerId: 'u1',
    fps: 25,
    occurredAtIso: '2026-12-01T08:30:00.000Z',
  });

  assert.equal(mapped.length, 2);
  assert.equal(mapped[0].verificationStatus, 'ACCIDENT CANDIDATE');
  assert.equal(mapped[0].eventSubtype, 'rear_end_collision');
  assert.equal(mapped[0].conflictType, 'Suspected accident');
  assert.equal(mapped[0].riskScore, 92);
  assert.equal(mapped[0].maxBboxIoU, 0.31);
  assert.equal(mapped[0].postBehavior, 'abrupt_disruption');
  assert.ok(mapped[0].fusionReasons && mapped[0].fusionReasons.length === 2);

  assert.equal(mapped[1].verificationStatus, 'POSSIBLE COLLISION');
  assert.equal(mapped[1].eventSubtype, 'rollover_suspected');
  assert.deepEqual(mapped[1].involvedTrackIds, ['TRK-0022']);
});

test('Phase 4 roadRiskEngine guards missing/poor data as INSUFFICIENT DATA and never invents GPS', () => {
  const emptyAssessment = computeRoadRiskAssessment({
    scopeType: 'video',
    scopeId: 'vid_empty',
    scopeName: 'Dark / Unanalyzed Clip',
    projectId: 'proj_1',
    videos: [],
    events: [],
    defects: [],
  });
  assert.equal(emptyAssessment.isExperimentalModel, true);
  assert.equal(emptyAssessment.riskCategory, 'INSUFFICIENT DATA');
  assert.equal(emptyAssessment.riskScore, null);
  assert.equal(emptyAssessment.locationAvailable, false);
  assert.equal(emptyAssessment.locationStatusLabel, 'LOCATION NOT AVAILABLE');

  const poorQualityAssessment = computeRoadRiskAssessment({
    scopeType: 'video',
    scopeId: 'vid_dark',
    scopeName: 'Low Visibility Clip',
    projectId: 'proj_1',
    videos: [
      {
        id: 'vid_dark',
        projectId: 'proj_1',
        locationId: 'loc_1',
        cameraId: 'cam_1',
        ownerId: 'u1',
        title: 'Dark',
        fileName: 'dark.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: 1000,
        fileUrl: '/x.mp4',
        recordingDate: '2026-12-06',
        recordingTime: '22:00',
        roadType: 'Highway',
        description: '',
        durationSec: 10,
        status: 'Completed',
        isDemonstration: false,
        roadDamage: {
          status: 'COMPLETED',
          modelName: 'rdd2022_yolov8n',
          supportedCategories: ['longitudinal_crack', 'transverse_crack', 'alligator_crack', 'pothole'],
          unsupportedCategories: ['waterlogging'],
          inspectionStatus: 'LOW_VISIBILITY_INSUFFICIENT_EVIDENCE',
          sampledFrames: 10,
          suitableFrames: 0,
          degradedFrames: 2,
          insufficientFrames: 8,
          skippedCorruptFrames: 0,
          rawDefectObservations: 0,
          uniqueDefects: 0,
          duplicatesGrouped: 0,
          qualityFlags: ['low_lighting'],
          countsByCategory: {},
          countsBySeverity: {},
          limitationsNote: 'Too dark',
          defects: [],
        },
        createdAt: '2026-12-06T22:00:00Z',
        updatedAt: '2026-12-06T22:00:00Z',
      },
    ],
    events: [],
    defects: [],
  });
  assert.equal(poorQualityAssessment.riskCategory, 'INSUFFICIENT DATA');
  assert.equal(poorQualityAssessment.riskScore, null);
});

test('Phase 4 roadRiskEngine scores traceable multi-source hazards and ignores uncertain events in collision count', () => {
  const assessment = computeRoadRiskAssessment({
    scopeType: 'location',
    scopeId: 'loc_1',
    scopeName: 'Koramangala Junction',
    projectId: 'proj_1',
    locationId: 'loc_1',
    videos: [
      {
        id: 'vid_full_1',
        projectId: 'proj_1',
        locationId: 'loc_1',
        cameraId: 'cam_1',
        ownerId: 'u1',
        title: 'Day Clip',
        fileName: 'day.mp4',
        mimeType: 'video/mp4',
        fileSizeBytes: 5000,
        fileUrl: '/day.mp4',
        recordingDate: '2026-12-06',
        recordingTime: '11:00',
        latitude: 12.9352,
        longitude: 77.6245,
        roadType: 'Intersection',
        description: '',
        durationSec: 20,
        status: 'Completed',
        isDemonstration: false,
        createdAt: '2026-12-06T11:00:00Z',
        updatedAt: '2026-12-06T11:01:00Z',
      },
    ],
    events: [
      {
        id: 'ev_uncertain_1',
        videoId: 'vid_full_1',
        projectId: 'proj_1',
        locationId: 'loc_1',
        ownerId: 'u1',
        timestampSec: 4,
        frameNumber: 100,
        occurredAt: '2026-12-06T11:00:04Z',
        conflictType: 'Possible collision',
        originalConflictType: 'Possible collision',
        verificationStatus: 'UNCERTAIN EVENT',
        severity: 'high',
        riskScore: 75,
        riskCategory: 'High',
        detectionConfidence: 0.72,
        measurementQuality: 'uncalibrated_pixel',
        estimatedTtcSec: null,
        estimatedMinSeparationPx: 30,
        relativeSpeedPxPerSec: 120,
        trajectoryConvergenceDeg: 45,
        movementDirection: 'Crossing',
        roadUsers: ['car', 'car'],
        involvedTrackIds: ['T1', 'T2'],
        contributingFactors: ['Low visibility'],
        measurementLimitations: ['Uncalibrated'],
        evidenceSummary: 'Uncertain pair',
        validationStatus: 'Uncertain',
        isDemonstration: false,
        createdAt: '2026-12-06T11:00:00Z',
        updatedAt: '2026-12-06T11:00:00Z',
      },
      {
        id: 'ev_nearmiss_1',
        videoId: 'vid_full_1',
        projectId: 'proj_1',
        locationId: 'loc_1',
        ownerId: 'u1',
        timestampSec: 9,
        frameNumber: 225,
        occurredAt: '2026-12-06T11:00:09Z',
        conflictType: 'Crossing conflict',
        originalConflictType: 'Crossing conflict',
        verificationStatus: 'NEAR MISS',
        severity: 'high',
        riskScore: 70,
        riskCategory: 'High',
        detectionConfidence: 0.9,
        measurementQuality: 'uncalibrated_pixel',
        estimatedTtcSec: 1.1,
        estimatedMinSeparationPx: 18,
        relativeSpeedPxPerSec: 145,
        trajectoryConvergenceDeg: 78,
        movementDirection: 'Crossing',
        roadUsers: ['car', 'motorcycle'],
        involvedTrackIds: ['T3', 'T4'],
        contributingFactors: ['Crossing paths'],
        measurementLimitations: ['Uncalibrated'],
        evidenceSummary: 'Near miss pair',
        validationStatus: 'Pending review',
        isDemonstration: false,
        createdAt: '2026-12-06T11:00:00Z',
        updatedAt: '2026-12-06T11:00:00Z',
      },
    ],
    defects: [
      {
        id: 'def_row_1',
        defectId: 'DEF-001',
        videoId: 'vid_full_1',
        projectId: 'proj_1',
        locationId: 'loc_1',
        ownerId: 'u1',
        category: 'pothole',
        rddCode: 'D40',
        displayLabel: 'Pothole',
        firstTimestampSec: 2,
        lastTimestampSec: 3,
        bestTimestampSec: 2.5,
        bestFrameNumber: 62,
        observationCount: 4,
        peakConfidence: 0.82,
        meanConfidence: 0.75,
        bbox: { x: 0.4, y: 0.7, w: 0.1, h: 0.08 },
        areaRatio: 0.02,
        inDrivingPath: true,
        severity: 'HIGH',
        severityReason: 'Driving path pothole',
        verificationStatus: 'DETECTED',
        qualityFlags: [],
        evidenceFrameNumbers: [62],
        requiresHumanInspection: true,
        createdAt: '2026-12-06T11:00:00Z',
        updatedAt: '2026-12-06T11:00:00Z',
      },
    ],
  });

  assert.equal(assessment.locationAvailable, true);
  assert.match(assessment.locationStatusLabel, /12\.93520, 77\.62450/);
  assert.ok(assessment.riskScore !== null && assessment.riskScore > 0);
  assert.ok(assessment.supportingEventIds.includes('ev_nearmiss_1'));
  assert.ok(!assessment.supportingEventIds.includes('ev_uncertain_1'));
  assert.ok(assessment.supportingDefectIds.includes('def_row_1'));
  assert.ok(assessment.confidenceLimitations.some((l) => /uncertain/i.test(l)));
});

test('Phase 5 videoIntelligenceSummary consistencyAudit & safetyConsultant retrieve Phase 2-4 evidence cleanly', () => {
  const defect = {
    id: 'def_row_2',
    defectId: 'DEF-002',
    videoId: 'vid_sum_1',
    projectId: 'proj_1',
    locationId: 'loc_1',
    ownerId: 'u1',
    category: 'alligator_crack' as const,
    rddCode: 'D20',
    displayLabel: 'Alligator Crack',
    firstTimestampSec: 1,
    lastTimestampSec: 2,
    bestTimestampSec: 1.5,
    bestFrameNumber: 37,
    observationCount: 3,
    peakConfidence: 0.66,
    meanConfidence: 0.61,
    bbox: { x: 0.3, y: 0.6, w: 0.2, h: 0.1 },
    areaRatio: 0.03,
    inDrivingPath: true,
    severity: 'MODERATE' as const,
    severityReason: 'Lane fatigue cracking',
    verificationStatus: 'DETECTED',
    qualityFlags: [],
    evidenceFrameNumbers: [37],
    requiresHumanInspection: true,
    createdAt: '2026-12-06T11:00:00Z',
    updatedAt: '2026-12-06T11:00:00Z',
  };

  const trafficIntel = {
    videoId: 'vid_sum_1',
    projectId: 'proj_1',
    locationId: 'loc_1',
    totalUniqueVehicles: 5,
    totalUniquePedestrians: 1,
    countsByClass: { car: 4, motorcycle: 1 },
    countsByDirection: { N: 5 },
    identityCompleteness: { complete: true, discardedShortTracklets: 0, fragmentationRatio: 0, note: 'OK' },
    countingLines: [],
    virtualZones: [],
    overallDensityLevel: 'MODERATE' as const,
    peakConcurrentVehicles: 4,
    peakOccupancyRatio: 0.12,
    densityTimeline: [],
    congestionEvents: [],
    wrongWayStatus: 'REQUIRES_DIRECTION_CONFIG' as const,
    wrongWayNote: 'No corridor flow direction configured.',
    wrongWayEvents: [],
    suddenBrakingEvents: [],
    abruptManeuverEvents: [],
    nearMissCount: 0,
    measurementDisclaimer: 'Uncalibrated pixel-space motion.',
  };

  const summary = buildRoadshadowAiVideoSummary({
    video: {
      id: 'vid_sum_1',
      fileName: 'road.mp4',
      title: 'Road Clip',
      cameraId: 'cam_1',
      durationSec: 12,
      width: 1280,
      height: 720,
      fps: 25,
      status: 'Completed',
      createdAt: '2026-12-06T11:00:00Z',
      updatedAt: '2026-12-06T11:01:00Z',
    },
    events: [],
    roadDamage: {
      status: 'COMPLETED',
      modelName: 'rdd2022_yolov8n',
      supportedCategories: ['longitudinal_crack', 'transverse_crack', 'alligator_crack', 'pothole'],
      unsupportedCategories: ['waterlogging'],
      inspectionStatus: 'COMPLETED',
      sampledFrames: 12,
      suitableFrames: 12,
      degradedFrames: 0,
      insufficientFrames: 0,
      skippedCorruptFrames: 0,
      rawDefectObservations: 3,
      uniqueDefects: 1,
      duplicatesGrouped: 2,
      qualityFlags: [],
      countsByCategory: { alligator_crack: 1 },
      countsBySeverity: { MODERATE: 1 },
      limitationsNote: 'No physical depth estimate',
      defects: [defect],
    },
    trafficIntelligence: trafficIntel,
  });

  assert.equal(summary.consistencyAudit?.passed, true);
  assert.equal(summary.roadDamageAnalysis?.uniqueDefects, 1);
  assert.equal(summary.trafficOverviewExtended?.wrongWayStatus, 'REQUIRES_DIRECTION_CONFIG');

  const rdAnswer = answerSafetyConsultantQuestion('Were any potholes or cracks found?', {
    events: [],
    fingerprints: [],
    locations: [],
    roadDefects: [defect],
  });
  assert.match(rdAnswer.answer, /DEF-002/);

  const missingAnswer = answerSafetyConsultantQuestion('Were any potholes found?', {
    events: [],
    fingerprints: [],
    locations: [],
    roadDefects: [],
  });
  assert.ok(Boolean(missingAnswer.unsupportedNotice));
});

