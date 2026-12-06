import assert from 'node:assert/strict';
import test from 'node:test';
import { buildRoadshadowAiVideoSummary, formatVideoTimestamp } from './videoIntelligenceSummary';
import type {
  ConflictEvent,
  TrafficIntervalStat,
  UnusualActivityRecord,
  VideoCoverageSummary,
} from '../types/roadshadow';

test('formatVideoTimestamp handles seconds, minutes, and multi-hour durations', () => {
  assert.equal(formatVideoTimestamp(0), '00:00');
  assert.equal(formatVideoTimestamp(65), '01:05');
  assert.equal(formatVideoTimestamp(3661), '01:01:01');
  assert.equal(formatVideoTimestamp(28800), '08:00:00');
});

test('buildRoadshadowAiVideoSummary reports partial coverage honestly and counts unique track IDs without double counting', () => {
  const partialCoverage: VideoCoverageSummary = {
    total_duration_sec: 120,
    total_frames: 3600,
    analyzed_frames: 1500,
    decoded_through_sec: 50,
    complete_coverage: false,
    chunks_processed: 1,
    incomplete_reason: 'Processing cancelled by operator at 50s',
  };

  const summary = buildRoadshadowAiVideoSummary({
    video: {
      id: 'vid_partial_1',
      fileName: 'junction_partial.mp4',
      title: 'Junction Partial',
      cameraId: 'cam_1',
      durationSec: 120,
      width: 1280,
      height: 720,
      fps: 30,
      status: 'Completed',
      createdAt: '2026-12-06T00:00:00.000Z',
      updatedAt: '2026-12-06T00:02:00.000Z',
      detectionsSummary: {
        total_detections: 900,
        unique_tracks: 4,
        by_class: { car: 600, person: 300 },
        unique_by_class: { car: 3, person: 1 },
      },
      tracks: [
        { id: 'car_1', class: 'car', avg_confidence: 0.9, trajectory: [], speed_px_per_s: 20 },
        { id: 'car_2', class: 'car', avg_confidence: 0.88, trajectory: [], speed_px_per_s: 22 },
        { id: 'car_3', class: 'car', avg_confidence: 0.85, trajectory: [], speed_px_per_s: 19 },
        { id: 'person_4', class: 'person', avg_confidence: 0.8, trajectory: [], speed_px_per_s: 5 },
      ],
    },
    events: [],
    coverage: partialCoverage,
  });

  assert.equal(summary.coverageComplete, false);
  assert.ok(summary.executiveSummary.includes('partially analysed'));
  assert.ok(summary.coverageNote.includes('cancelled'));
  assert.equal(summary.trafficStatistics.cars, 3);
  assert.equal(summary.trafficStatistics.pedestrians, 1);
  assert.equal(summary.trafficStatistics.totalTrackedObjects, 4);
  assert.equal(summary.majorIncidents.length, 0);
});

test('buildRoadshadowAiVideoSummary handles 8-hour CCTV timeline with hourly summaries, possible collision caution, and neutral unusual activity', () => {
  const events: ConflictEvent[] = [
    {
      id: 'evt_coll_1',
      videoId: 'vid_8h',
      projectId: 'proj_1',
      locationId: 'loc_1',
      ownerId: 'u_1',
      timestampSec: 19450,
      frameNumber: 583500,
      occurredAt: '2026-12-06T05:24:10.000Z',
      conflictType: 'Possible collision',
      originalConflictType: 'Possible collision',
      severity: 'critical',
      interactionTier: 'Possible collision',
      durationSec: 1.8,
      riskScore: 91,
      riskCategory: 'Critical',
      detectionConfidence: 0.87,
      measurementQuality: 'calibrated',
      estimatedTtcSec: 0.35,
      estimatedPetSec: 0.4,
      estimatedMinSeparationPx: 6,
      estimatedMinSeparationMeters: 0.45,
      relativeSpeedPxPerSec: 120,
      trajectoryConvergenceDeg: 132,
      movementDirection: 'Cross-traffic intersection approach',
      roadUsers: ['car', 'motorcycle'],
      involvedTrackIds: ['car_91', 'motorcycle_14'],
      contributingFactors: ['Near-zero gap combined with abrupt deceleration'],
      measurementLimitations: ['Requires human review'],
      evidenceSummary: 'Tight convergence with abrupt speed drop between Car #91 and Motorcycle #14.',
      validationStatus: 'Pending review',
      isDemonstration: false,
      createdAt: '2026-12-06T08:00:00.000Z',
      updatedAt: '2026-12-06T08:00:00.000Z',
    },
  ];

  const unusual: UnusualActivityRecord[] = [
    {
      id: 'ua_1',
      activity_type: 'Suspected obstruction',
      category_label: 'Stationary corridor obstruction',
      timestamp: 7300,
      duration_sec: 18,
      frame_number: 219000,
      severity: 'high',
      confidence: 0.81,
      track_ids: ['truck_5'],
      object_classes: ['truck'],
      description: 'Detected stationary truck inside active corridor for 18.0s.',
      requires_human_review: true,
    },
  ];

  const intervals: TrafficIntervalStat[] = Array.from({ length: 8 }, (_, h) => ({
    interval_start_sec: h * 3600,
    interval_end_sec: (h + 1) * 3600,
    label: `Hour ${String(h + 1).padStart(2, '0')} (${formatVideoTimestamp(h * 3600)}-${formatVideoTimestamp((h + 1) * 3600)})`,
    active_vehicles: 40 + h * 5,
    active_pedestrians: 12 + h,
    by_class: { car: 30 + h * 4, motorcycle: 10 + h, person: 12 + h },
    density_level: h === 5 ? 'high' : 'moderate',
    dominant_flow: 'Eastbound',
    event_count: h === 5 ? 1 : 0,
  }));

  const summary = buildRoadshadowAiVideoSummary({
    video: {
      id: 'vid_8h',
      fileName: 'corridor_8h.mp4',
      title: 'Corridor 8h Surveillance',
      cameraId: 'cam_highway_4',
      durationSec: 28800,
      width: 1920,
      height: 1080,
      fps: 30,
      status: 'Completed',
      createdAt: '2026-12-06T00:00:00.000Z',
      updatedAt: '2026-12-06T08:15:00.000Z',
      detectionsSummary: {
        total_detections: 120000,
        unique_tracks: 420,
        by_class: { car: 85000, truck: 15000, motorcycle: 12000, person: 8000 },
        unique_by_class: { car: 250, truck: 45, motorcycle: 65, person: 60 },
      },
      tracks: [],
    },
    events,
    unusualActivities: unusual,
    trafficIntervals: intervals,
    coverage: {
      total_duration_sec: 28800,
      total_frames: 864000,
      analyzed_frames: 432000,
      decoded_through_sec: 28800,
      complete_coverage: true,
      chunks_processed: 96,
      incomplete_reason: null,
    },
  });

  assert.equal(summary.coverageComplete, true);
  assert.equal(summary.trafficStatistics.hourlySummaries.length, 8);
  assert.equal(summary.majorIncidents.length, 1);
  assert.ok(summary.majorIncidents[0].verificationStatus.includes('Possible collision'));
  assert.equal(summary.safetyAnalysis.humanVerificationRequired, true);
  assert.equal(summary.unusualActivityReport.length, 1);
  assert.ok(summary.chronologicalTimeline.some((c) => c.kind === 'hourly_summary'));
  assert.ok(summary.chronologicalTimeline.some((c) => c.kind === 'unusual_activity'));
  assert.ok(summary.chronologicalTimeline.some((c) => c.kind === 'conflict_incident'));
  assert.ok(summary.recommendations.length >= 2);
});
