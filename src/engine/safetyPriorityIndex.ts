import type {
  ConflictEvent,
  ConflictFingerprint,
  RiskCategory,
  RoadLocation,
  RoadSafetyPriorityIndex,
  VideoAnalysisRecord,
  VideoRecord,
} from '../types/roadshadow';
import { classifyRiskBand } from './riskScoring';

export interface PriorityIndexInput {
  location: RoadLocation | null;
  events: ConflictEvent[];
  fingerprints: ConflictFingerprint[];
  videos: VideoRecord[];
  analyses?: Array<VideoAnalysisRecord | undefined>;
  totalSiteCountForComparison?: number;
}

/**
 * Compute junction-level Road Safety Priority Index (0-100).
 * Explicitly summarizes observed-footage conditions only; never predicts validated crash probability.
 */
export function computeRoadSafetyPriorityIndex(
  input: PriorityIndexInput
): RoadSafetyPriorityIndex {
  const nonFalse = input.events.filter((e) => e.validationStatus !== 'False positive');
  const analyzedFrames = input.videos.reduce(
    (sum, v) => sum + Math.round((v.fps || 25) * (v.durationSec || 0)),
    0
  );
  const analyzedDurationSec = Math.round(
    input.videos.reduce((sum, v) => sum + (v.durationSec || 0), 0)
  );
  const durationMinutes = Math.max(0.1, analyzedDurationSec / 60);

  // Determine calibration status across analyzed videos & events
  const calModes = new Set<string>();
  for (const a of input.analyses || []) {
    if (a?.calibration?.mode) calModes.add(a.calibration.mode);
  }
  for (const ev of nonFalse) {
    if (ev.measurementQuality === 'calibrated') calModes.add('calibrated');
    else if (ev.measurementQuality === 'uncalibrated_pixel') calModes.add('uncalibrated_pixel');
  }
  const calibrationStatus: RoadSafetyPriorityIndex['calibrationStatus'] =
    calModes.size === 0
      ? 'unknown'
      : calModes.size > 1
        ? 'mixed'
        : calModes.has('calibrated')
          ? 'calibrated'
          : 'uncalibrated_pixel';

  if (nonFalse.length === 0 && input.videos.length === 0) {
    return {
      locationId: input.location?.id ?? null,
      locationName: input.location?.name ?? 'All Monitored Sites',
      score: 0,
      band: 'Low',
      label: 'Observed-Footage Priority Index',
      calibrationStatus: 'unknown',
      analyzedFrames: 0,
      analyzedDurationSec: 0,
      analyzedVideoCount: 0,
      comparabilityStatus: 'Single-site only',
      comparabilityNote: 'Upload and analyze at least one video clip to populate Priority Index metrics.',
      factors: [],
      methodologySummary:
        'Weighted summary over observed conflict rate (25%), conflict severity (25%), pedestrian exposure (18%), vehicle movement density (12%), hotspot repetition (12%), and confidence/data quality (8%).',
      limitationDisclosure:
        'Observed-footage priority index for triage only; not a validated crash-risk prediction or traffic-volume-adjusted collision rate.',
    };
  }

  // 1. Conflict frequency normalized per analyzed minute (25%)
  const conflictsPerMin = nonFalse.length / durationMinutes;
  const freqScore = Math.min(100, Math.round(conflictsPerMin * 22));

  // 2. Conflict severity indicators (25%)
  const avgSeverityScore =
    nonFalse.length > 0
      ? nonFalse.reduce((s, e) => s + e.riskScore, 0) / nonFalse.length
      : 0;
  const criticalCount = nonFalse.filter(
    (e) => e.riskCategory === 'Critical' || e.riskCategory === 'High'
  ).length;
  const severityScore = Math.min(
    100,
    Math.round(avgSeverityScore * 0.72 + Math.min(28, criticalCount * 9))
  );

  // 3. Pedestrian exposure factor (18%)
  const pedConflicts = nonFalse.filter(
    (e) => e.roadUsers.includes('person') || e.conflictType === 'Pedestrian versus vehicle'
  ).length;
  const pedTracks = input.videos.reduce(
    (s, v) =>
      s +
      (v.detectionsSummary?.unique_by_class?.person ??
        v.tracks?.filter((t) => t.class === 'person').length ??
        0),
    0
  );
  const pedExposureScore = Math.min(
    100,
    Math.round(pedConflicts * 26 + Math.min(35, pedTracks * 3.5))
  );

  // 4. Vehicle movement density factor (12%)
  const vehTracks = input.videos.reduce((s, v) => {
    const total = v.detectionsSummary?.unique_tracks ?? v.tracks?.length ?? 0;
    const peds =
      v.detectionsSummary?.unique_by_class?.person ??
      v.tracks?.filter((t) => t.class === 'person').length ??
      0;
    return s + Math.max(0, total - peds);
  }, 0);
  const vehDensityPerMin = vehTracks / durationMinutes;
  const densityScore = Math.min(100, Math.round(vehDensityPerMin * 2.2));

  // 5. Repeated conflict hotspots / fingerprint repetition (12%)
  const recurringFps = input.fingerprints.filter((fp) => fp.observedCount >= 2);
  const maxRepeat = input.fingerprints.reduce(
    (m, fp) => Math.max(m, fp.observedCount),
    0
  );
  const hotspotScore = Math.min(
    100,
    Math.round(recurringFps.length * 24 + maxRepeat * 10)
  );

  // 6. Confidence & data quality weighting (8%)
  const avgConf =
    nonFalse.length > 0
      ? nonFalse.reduce((s, e) => s + e.detectionConfidence, 0) / nonFalse.length
      : 0.7;
  const calBonus = calibrationStatus === 'calibrated' ? 15 : 0;
  const qualityScore = Math.min(100, Math.round(avgConf * 85 + calBonus));

  const factors = [
    {
      key: 'conflict_frequency',
      label: 'Conflict Frequency',
      weightPct: 25,
      normalizedScore: freqScore,
      detail: `${nonFalse.length} conflict(s) across ${analyzedDurationSec}s (${conflictsPerMin.toFixed(1)}/min).`,
    },
    {
      key: 'severity',
      label: 'Conflict Severity Indicators',
      weightPct: 25,
      normalizedScore: severityScore,
      detail:
        nonFalse.length > 0
          ? `Avg risk ${Math.round(avgSeverityScore)}/100 with ${criticalCount} high/critical event(s).`
          : 'No severe conflicts flagged.',
    },
    {
      key: 'pedestrian_exposure',
      label: 'Pedestrian Exposure',
      weightPct: 18,
      normalizedScore: pedExposureScore,
      detail: `${pedConflicts} pedestrian conflict(s) and ${pedTracks} tracked pedestrian path(s).`,
    },
    {
      key: 'vehicle_density',
      label: 'Vehicle Movement Density',
      weightPct: 12,
      normalizedScore: densityScore,
      detail: `${vehTracks} tracked vehicles (${vehDensityPerMin.toFixed(1)}/min observed).`,
    },
    {
      key: 'hotspot_repetition',
      label: 'Repeated Hotspot Patterns',
      weightPct: 12,
      normalizedScore: hotspotScore,
      detail: `${recurringFps.length} recurring fingerprint(s); peak repetition ${maxRepeat}x.`,
    },
    {
      key: 'data_confidence',
      label: 'Confidence & Data Quality',
      weightPct: 8,
      normalizedScore: qualityScore,
      detail: `Mean confidence ${Math.round(avgConf * 100)}% (${calibrationStatus.replace('_', ' ')}).`,
    },
  ];

  const totalScore =
    nonFalse.length === 0
      ? Math.min(24, Math.round(densityScore * 0.12 + pedExposureScore * 0.12))
      : Math.round(
          factors.reduce((sum, f) => sum + (f.normalizedScore * f.weightPct) / 100, 0)
        );
  const clampedScore = Math.max(0, Math.min(100, totalScore));
  const band: RiskCategory = classifyRiskBand(clampedScore);

  const siteCount = input.totalSiteCountForComparison ?? 1;
  let comparabilityStatus: RoadSafetyPriorityIndex['comparabilityStatus'] = 'Single-site only';
  let comparabilityNote = 'Single location scope selected.';
  if (siteCount > 1) {
    if (analyzedDurationSec >= 10 && calibrationStatus !== 'mixed') {
      comparabilityStatus = 'Comparable';
      comparabilityNote =
        'Sufficient footage duration and consistent calibration mode across compared records; note normalization per observed minute.';
    } else {
      comparabilityStatus = 'Limited comparability';
      comparabilityNote =
        'Footage durations or camera calibration modes differ across sites; compare priority scores qualitatively rather than as exact municipal exposure rates.';
    }
  }

  return {
    locationId: input.location?.id ?? null,
    locationName: input.location?.name ?? 'All Monitored Sites',
    score: clampedScore,
    band,
    label: 'Observed-Footage Priority Index',
    calibrationStatus,
    analyzedFrames,
    analyzedDurationSec,
    analyzedVideoCount: input.videos.length,
    comparabilityStatus,
    comparabilityNote,
    factors,
    methodologySummary:
      'Composite index combining observed conflict rate (25%), conflict severity (25%), pedestrian interaction exposure (18%), vehicle movement density (12%), hotspot repetition (12%), and tracking confidence/calibration quality (8%).',
    limitationDisclosure:
      'Observed-footage priority index summarizing processed clip evidence only — NOT a validated crash-risk prediction or long-term AADT rate.',
  };
}
