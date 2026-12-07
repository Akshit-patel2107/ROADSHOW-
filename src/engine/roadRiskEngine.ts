/**
 * Phase 4 — Explainable Road Risk Intelligence & Inspection Prioritisation Engine.
 *
 * Strictly labeled EXPERIMENTAL (heuristic decision-support index, NOT scientifically calibrated
 * crash-rate prediction). Keeps model confidence, event severity, risk score, data completeness,
 * and evidence quality strictly separated. Never invents GPS coordinates or treats missing/poor
 * visibility footage as "safe".
 */

import type {
  ConflictEvent,
  ExperimentalRiskCategory,
  RoadDefectRecord,
  RoadLocation,
  RoadRiskAssessmentRecord,
  TrafficIntelligenceRecord,
  VideoRecord,
  VideoRoadDamageSummary,
} from '../types/roadshadow';

export interface ExperimentalRiskWeights {
  verifiedAccidentPoints: number;
  candidateCollisionPoints: number;
  verifiedNearMissPoints: number;
  criticalDefectPoints: number;
  highDefectPoints: number;
  moderateDefectPoints: number;
  persistentCongestionPoints: number;
  wrongWayPoints: number;
  suddenBrakingPoints: number;
  veryHighDensityBonus: number;
  highDensityBonus: number;
}

export const DEFAULT_EXPERIMENTAL_RISK_WEIGHTS: ExperimentalRiskWeights = {
  verifiedAccidentPoints: 26,
  candidateCollisionPoints: 16,
  verifiedNearMissPoints: 10,
  criticalDefectPoints: 18,
  highDefectPoints: 11,
  moderateDefectPoints: 6,
  persistentCongestionPoints: 9,
  wrongWayPoints: 12,
  suddenBrakingPoints: 4,
  veryHighDensityBonus: 8,
  highDensityBonus: 4,
};

export interface ComputeRiskInput {
  scopeType: 'video' | 'location' | 'project';
  scopeId: string;
  scopeName: string;
  projectId: string;
  locationId?: string;
  videoId?: string;
  videos: VideoRecord[];
  events: ConflictEvent[];
  defects: RoadDefectRecord[];
  roadDamageSummaries?: Record<string, VideoRoadDamageSummary | undefined>;
  trafficRecords?: Record<string, TrafficIntelligenceRecord | undefined>;
  location?: RoadLocation | null;
  weights?: ExperimentalRiskWeights;
}

function isValidGps(lat?: number | null, lng?: number | null): boolean {
  if (typeof lat !== 'number' || typeof lng !== 'number') return false;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (Math.abs(lat) < 1e-6 && Math.abs(lng) < 1e-6) return false;
  return lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180;
}

export function computeRoadRiskAssessment(input: ComputeRiskInput): RoadRiskAssessmentRecord {
  const w = input.weights ?? DEFAULT_EXPERIMENTAL_RISK_WEIGHTS;
  const completedVideos = input.videos.filter((v) => v.status === 'Completed');
  const activeEvents = input.events.filter((e) => e.validationStatus !== 'False positive');
  const defects = input.defects;

  // Determine GPS strictly from verified video or location metadata (NEVER invented!)
  let gpsLat: number | null = null;
  let gpsLng: number | null = null;
  for (const v of input.videos) {
    if (isValidGps(v.latitude, v.longitude)) {
      gpsLat = v.latitude ?? null;
      gpsLng = v.longitude ?? null;
      break;
    }
  }
  if (gpsLat === null && input.location && isValidGps(input.location.latitude, input.location.longitude)) {
    gpsLat = input.location.latitude;
    gpsLng = input.location.longitude;
  }
  const locationAvailable = gpsLat !== null && gpsLng !== null;
  const locationStatusLabel = locationAvailable
    ? `${gpsLat!.toFixed(5)}, ${gpsLng!.toFixed(5)}`
    : 'LOCATION NOT AVAILABLE';

  // Assess data completeness & visual quality across analyzed videos
  let completenessSlots = 0;
  const maxSlots = 4; // 1: completed CV analysis, 2: road damage pass, 3: traffic intel pass, 4: GPS / calibration
  if (completedVideos.length > 0) completenessSlots += 1;

  const hasRoadDamage = completedVideos.some(
    (v) => Boolean(input.roadDamageSummaries?.[v.id] || v.roadDamage)
  );
  if (hasRoadDamage) completenessSlots += 1;

  const hasTrafficIntel = completedVideos.some(
    (v) => Boolean(input.trafficRecords?.[v.id] || v.trafficIntelligence)
  );
  if (hasTrafficIntel) completenessSlots += 1;

  const hasCalibrationOrGps =
    locationAvailable || completedVideos.some((v) => v.calibration?.valid);
  if (hasCalibrationOrGps) completenessSlots += 1;

  const dataCompletenessPct = Math.round((completenessSlots / maxSlots) * 100);

  // Check if video visibility was explicitly insufficient
  const damageSummaries = completedVideos
    .map((v) => input.roadDamageSummaries?.[v.id] || v.roadDamage)
    .filter(Boolean) as VideoRoadDamageSummary[];
  const allInsufficientQuality =
    damageSummaries.length > 0 &&
    damageSummaries.every((d) => d.inspectionStatus === 'LOW_VISIBILITY_INSUFFICIENT_EVIDENCE' || d.inspectionStatus === 'INSUFFICIENT_EVIDENCE');
  const anyDegradedQuality =
    damageSummaries.some((d) => d.inspectionStatus !== 'COMPLETED');

  const limitations: string[] = [
    'EXPERIMENTAL multi-source heuristic index — weights are not calibrated on multi-year crash epidemiology.',
  ];
  if (!locationAvailable) {
    limitations.push('LOCATION NOT AVAILABLE: No verified GPS metadata attached; coordinates are never fabricated.');
  }
  if (!completedVideos.some((v) => v.calibration?.valid)) {
    limitations.push('Uncalibrated camera geometry: physical speeds and metric clearings remain unmeasured.');
  }
  if (anyDegradedQuality) {
    limitations.push('Partial visibility / motion-blur / low-light frames degraded road inspection certainty.');
  }

  // Missing/unusable data must NEVER return "LOW" safe status
  if (completedVideos.length === 0 || allInsufficientQuality) {
    return {
      id: `risk_${input.scopeType}_${input.scopeId}`,
      scopeType: input.scopeType,
      scopeId: input.scopeId,
      scopeName: input.scopeName,
      projectId: input.projectId,
      locationId: input.locationId,
      videoId: input.videoId,
      isExperimentalModel: true,
      experimentalLabel: 'EXPERIMENTAL — Uncalibrated heuristic index',
      riskCategory: 'INSUFFICIENT DATA',
      riskScore: null,
      dataCompletenessPct,
      evidenceQuality: 'INSUFFICIENT',
      latitude: gpsLat,
      longitude: gpsLng,
      locationStatusLabel,
      locationAvailable,
      contributingFactors: [
        {
          factor: 'Insufficient Visual Evidence / No Completed Video',
          source: 'Quality Gate',
          points: 0,
          detail:
            completedVideos.length === 0
              ? 'No completed analysis records exist in this scope yet; missing data cannot be treated as safe.'
              : 'Frames flagged insufficient visibility (dark/blur/occlusion); cannot rule out hazards.',
          verifiedStatus: 'INSUFFICIENT_DATA',
        },
      ],
      supportingEventIds: [],
      supportingDefectIds: [],
      timeRangeAnalyzed: 'N/A',
      confidenceLimitations: limitations,
      inspectionPriorityRank: 'INSPECTION_NEEDED_POOR_EVIDENCE',
      suggestedNextAction:
        'Capture clearer daytime footage or verify completed pipeline telemetry before drawing safety conclusions.',
      computedAt: new Date().toISOString(),
    };
  }

  const contributingFactors: RoadRiskAssessmentRecord['contributingFactors'] = [];
  const supportingEventIds: string[] = [];
  const supportingDefectIds: string[] = [];
  let rawPoints = 0;

  // 1. Accident & Verified Near-Miss inputs (never count UNCERTAIN or NORMAL as confirmed collision!)
  const verifiedAccidents = activeEvents.filter(
    (e) =>
      e.validationStatus === 'Verified' &&
      (e.verificationStatus === 'ACCIDENT CANDIDATE' ||
        e.verificationStatus === 'POSSIBLE COLLISION' ||
        e.conflictType === 'Possible collision' ||
        e.conflictType === 'Suspected accident')
  );
  const candidateCollisions = activeEvents.filter(
    (e) =>
      e.validationStatus !== 'Verified' &&
      e.validationStatus !== 'Uncertain' &&
      (e.verificationStatus === 'ACCIDENT CANDIDATE' ||
        e.verificationStatus === 'POSSIBLE COLLISION')
  );
  const nearMisses = activeEvents.filter(
    (e) =>
      e.verificationStatus === 'NEAR MISS' ||
      (e.verificationStatus === undefined && e.riskScore >= 55)
  );
  const uncertainEvents = activeEvents.filter(
    (e) => e.verificationStatus === 'UNCERTAIN EVENT' || e.validationStatus === 'Uncertain'
  );

  if (verifiedAccidents.length > 0) {
    const pts = Math.min(52, verifiedAccidents.length * w.verifiedAccidentPoints);
    rawPoints += pts;
    supportingEventIds.push(...verifiedAccidents.map((e) => e.id));
    contributingFactors.push({
      factor: 'Operator-Verified Collision Events',
      source: 'Accident Verification Engine',
      points: pts,
      detail: `${verifiedAccidents.length} operator-verified collision event(s).`,
      verifiedStatus: 'VERIFIED',
    });
  }

  if (candidateCollisions.length > 0) {
    const pts = Math.min(32, candidateCollisions.length * w.candidateCollisionPoints);
    rawPoints += pts;
    supportingEventIds.push(...candidateCollisions.map((e) => e.id));
    contributingFactors.push({
      factor: 'Collision Candidates (Pending Operator Verification)',
      source: 'Stage A-D Collision Verifier',
      points: pts,
      detail: `${candidateCollisions.length} multi-stage collision candidate(s) awaiting human review.`,
      verifiedStatus: 'CANDIDATE',
    });
  }

  if (nearMisses.length > 0) {
    const pts = Math.min(28, nearMisses.length * w.verifiedNearMissPoints);
    rawPoints += pts;
    supportingEventIds.push(...nearMisses.map((e) => e.id));
    contributingFactors.push({
      factor: 'Near-Miss Trajectory Conflicts',
      source: 'TTC/PET Conflict Engine',
      points: pts,
      detail: `${nearMisses.length} near-miss conflict interaction(s) recorded.`,
      verifiedStatus: 'CANDIDATE',
    });
  }

  if (uncertainEvents.length > 0) {
    limitations.push(
      `${uncertainEvents.length} uncertain event(s) were withheld from collision escalation pending visual review.`
    );
  }

  // 2. Road Damage Defects (grouped unique defects only — duplicate frame observations excluded!)
  const critDef = defects.filter((d) => d.severity === 'CRITICAL');
  const highDef = defects.filter((d) => d.severity === 'HIGH');
  const modDef = defects.filter((d) => d.severity === 'MODERATE');
  const unkDef = defects.filter((d) => d.severity === 'UNKNOWN');

  if (critDef.length + highDef.length + modDef.length > 0) {
    const defPts = Math.min(
      30,
      critDef.length * w.criticalDefectPoints +
        highDef.length * w.highDefectPoints +
        modDef.length * w.moderateDefectPoints
    );
    rawPoints += defPts;
    supportingDefectIds.push(...[...critDef, ...highDef, ...modDef].map((d) => d.id));
    contributingFactors.push({
      factor: 'Grouped Surface Defects (RDD2022)',
      source: 'Road Damage Pipeline',
      points: defPts,
      detail: `${critDef.length} critical, ${highDef.length} high, ${modDef.length} moderate unique defect(s).`,
      verifiedStatus: 'CANDIDATE_REQUIRES_INSPECTION',
    });
  }
  if (unkDef.length > 0) {
    limitations.push(`${unkDef.length} defect candidate(s) have UNKNOWN severity due to visibility/size limits.`);
  }

  // 3. Traffic Intelligence (Congestion, Density, Wrong-Way, Sudden Braking)
  let persistentCongCount = 0;
  let wrongWayCount = 0;
  let brakingCount = 0;
  let maxDensity = 'LOW';
  const rankD: Record<string, number> = { LOW: 1, MODERATE: 2, HIGH: 3, 'VERY HIGH': 4 };

  for (const v of completedVideos) {
    const ti = input.trafficRecords?.[v.id] || v.trafficIntelligence;
    if (!ti) continue;
    persistentCongCount += ti.congestionEvents.filter((c) => c.status === 'Persistent Congestion').length;
    wrongWayCount += ti.wrongWayEvents.length;
    brakingCount += ti.suddenBrakingEvents.length;
    if ((rankD[ti.overallDensityLevel] || 0) > (rankD[maxDensity] || 0)) {
      maxDensity = ti.overallDensityLevel;
    }
  }

  if (persistentCongCount > 0) {
    const pts = Math.min(18, persistentCongCount * w.persistentCongestionPoints);
    rawPoints += pts;
    contributingFactors.push({
      factor: 'Persistent Traffic Congestion Queues',
      source: 'Traffic Intelligence',
      points: pts,
      detail: `${persistentCongCount} persistent queue formation window(s) observed.`,
      verifiedStatus: 'OBSERVED',
    });
  }
  if (wrongWayCount > 0) {
    const pts = Math.min(24, wrongWayCount * w.wrongWayPoints);
    rawPoints += pts;
    contributingFactors.push({
      factor: 'Wrong-Way Movement Candidates',
      source: 'Direction-Configured Traffic Flow',
      points: pts,
      detail: `${wrongWayCount} vehicle track(s) opposed configured corridor direction.`,
      verifiedStatus: 'CANDIDATE',
    });
  }
  if (brakingCount > 0) {
    const pts = Math.min(12, brakingCount * w.suddenBrakingPoints);
    rawPoints += pts;
    contributingFactors.push({
      factor: 'Sudden Deceleration Events',
      source: 'Kinematic Behaviour',
      points: pts,
      detail: `${brakingCount} sudden apparent deceleration candidate(s).`,
      verifiedStatus: 'OBSERVED',
    });
  }
  if (maxDensity === 'VERY HIGH' || maxDensity === 'HIGH') {
    const pts = maxDensity === 'VERY HIGH' ? w.veryHighDensityBonus : w.highDensityBonus;
    rawPoints += pts;
    contributingFactors.push({
      factor: `Elevated Traffic Density (${maxDensity})`,
      source: 'Road Occupancy',
      points: pts,
      detail: `Peak density classified as ${maxDensity} across analyzed corridor frames.`,
      verifiedStatus: 'OBSERVED',
    });
  }

  const boundedScore = Math.max(0, Math.min(100, Math.round(rawPoints)));
  let riskCategory: ExperimentalRiskCategory;
  if (boundedScore >= 72) riskCategory = 'VERY HIGH';
  else if (boundedScore >= 48) riskCategory = 'HIGH';
  else if (boundedScore >= 22) riskCategory = 'MODERATE';
  else riskCategory = 'LOW';

  const evidenceQuality: RoadRiskAssessmentRecord['evidenceQuality'] =
    dataCompletenessPct >= 75 && !anyDegradedQuality
      ? 'HIGH'
      : dataCompletenessPct >= 50
        ? 'MODERATE'
        : 'LOW';

  let priorityRank: RoadRiskAssessmentRecord['inspectionPriorityRank'];
  let suggestedNextAction: string;
  if (riskCategory === 'VERY HIGH' || (verifiedAccidents.length + critDef.length) >= 2) {
    priorityRank = 'PRIORITY_HIGH';
    suggestedNextAction =
      'Inspection recommended: multiple observations show recurring severe traffic conflict candidates and/or critical visible road deterioration. Subject to field engineering verification.';
  } else if (riskCategory === 'HIGH' || riskCategory === 'MODERATE') {
    priorityRank = 'PRIORITY_MEDIUM';
    suggestedNextAction =
      'Targeted review recommended: verify flagged conflict timestamps, near-misses, or surface defect evidence frames prior to maintenance scheduling.';
  } else if (anyDegradedQuality) {
    priorityRank = 'INSPECTION_NEEDED_POOR_EVIDENCE';
    suggestedNextAction =
      'Additional daylight inspection suggested because degraded video quality reduced certainty across some frames.';
  } else {
    priorityRank = 'PRIORITY_LOW';
    suggestedNextAction =
      'Continue baseline monitoring; current analyzed segments showed low conflict and surface-defect indicators.';
  }

  const dates = completedVideos
    .map((v) => v.recordingDate)
    .filter(Boolean)
    .sort();
  const timeRangeAnalyzed =
    dates.length > 0
      ? dates[0] === dates[dates.length - 1]
        ? dates[0]
        : `${dates[0]} to ${dates[dates.length - 1]}`
      : 'Analyzed clip(s)';

  return {
    id: `risk_${input.scopeType}_${input.scopeId}`,
    scopeType: input.scopeType,
    scopeId: input.scopeId,
    scopeName: input.scopeName,
    projectId: input.projectId,
    locationId: input.locationId,
    videoId: input.videoId,
    isExperimentalModel: true,
    experimentalLabel: 'EXPERIMENTAL — Uncalibrated heuristic multi-factor decision-support score',
    riskCategory,
    riskScore: boundedScore,
    dataCompletenessPct,
    evidenceQuality,
    latitude: gpsLat,
    longitude: gpsLng,
    locationStatusLabel,
    locationAvailable,
    contributingFactors:
      contributingFactors.length > 0
        ? contributingFactors
        : [
            {
              factor: 'No Elevated Hazards Observed',
              source: 'Completed Multi-Modal Analysis',
              points: 0,
              detail: `${completedVideos.length} completed video(s) analyzed without collisions, high-severity defects, or persistent congestion.`,
              verifiedStatus: 'OBSERVED',
            },
          ],
    supportingEventIds: Array.from(new Set(supportingEventIds)),
    supportingDefectIds: Array.from(new Set(supportingDefectIds)),
    timeRangeAnalyzed,
    confidenceLimitations: limitations,
    inspectionPriorityRank: priorityRank,
    suggestedNextAction,
    computedAt: new Date().toISOString(),
  };
}
