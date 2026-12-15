import type {
  ConflictEvent,
  CvTrackRecord,
  DetectedObjectClass,
  LightingConditionTag,
  MissedEventRecord,
  ValidationMetricsBreakdown,
  ValidationMetricsSummary,
  VideoRecord,
} from '../types/roadshadow';

export function inferLightingCondition(
  occurredAt: string,
  video?: VideoRecord
): LightingConditionTag {
  const haystack = `${video?.title || ''} ${video?.description || ''} ${video?.recordingTime || ''}`.toLowerCase();
  if (haystack.includes('rain') || haystack.includes('wet') || haystack.includes('monsoon')) {
    return 'rain_wet';
  }
  if (haystack.includes('fog') || haystack.includes('haze')) {
    return 'fog_haze';
  }
  if (haystack.includes('night')) {
    return 'night';
  }
  if (haystack.includes('dusk') || haystack.includes('evening') || haystack.includes('dawn')) {
    return 'dusk_low_light';
  }

  // Fallback to video recordingTime or occurredAt hour if clearly stamped
  const timeMatch = (video?.recordingTime || '').match(/^(\d{1,2}):/);
  const hour = timeMatch
    ? Number(timeMatch[1])
    : (() => {
        const d = new Date(occurredAt);
        return Number.isNaN(d.getTime()) ? NaN : d.getHours();
      })();

  if (Number.isFinite(hour)) {
    if (hour >= 7 && hour <= 17) return 'daylight';
    if ((hour >= 5 && hour < 7) || (hour > 17 && hour <= 19)) return 'dusk_low_light';
    return 'night';
  }

  return 'unspecified';
}

export const LIGHTING_CONDITION_LABELS: Record<LightingConditionTag, string> = {
  daylight: 'Daylight',
  dusk_low_light: 'Dusk / Low Light',
  night: 'Night',
  rain_wet: 'Rain / Wet Surface',
  fog_haze: 'Fog / Haze',
  unspecified: 'Unspecified Lighting',
};

function computeBreakdownMetrics(
  key: string,
  label: string,
  tp: number,
  fp: number,
  fn: number,
  uncertain: number
): ValidationMetricsBreakdown {
  const reviewedTotal = tp + fp + uncertain;
  const precisionDenom = tp + fp;
  const recallDenom = tp + fn;

  const precisionPct =
    precisionDenom > 0 ? Number(((tp / precisionDenom) * 100).toFixed(1)) : null;
  const recallPct =
    recallDenom > 0 ? Number(((tp / recallDenom) * 100).toFixed(1)) : null;
  const f1Pct =
    precisionPct !== null && recallPct !== null && precisionPct + recallPct > 0
      ? Number(((2 * precisionPct * recallPct) / (precisionPct + recallPct)).toFixed(1))
      : null;
  const falsePositiveRatePct =
    precisionDenom > 0 ? Number(((fp / precisionDenom) * 100).toFixed(1)) : null;

  return {
    key,
    label,
    sampleCount: reviewedTotal + fn,
    tp,
    fp,
    fn,
    uncertain,
    precisionPct,
    recallPct,
    f1Pct,
    falsePositiveRatePct,
  };
}

/**
 * Strictly computes AI vs Human Validation Lab precision/recall/F1 metrics.
 * Never fabricates accuracy when TP/FP/FN ground truth is missing — returns null instead.
 */
export function computeValidationMetrics(
  events: ConflictEvent[],
  missedEvents: MissedEventRecord[],
  tracks: CvTrackRecord[] = [],
  videos: VideoRecord[] = [],
  filters: { projectId?: string; videoId?: string; roadUser?: string } = {}
): ValidationMetricsSummary {
  const videoMap = new Map(videos.map((v) => [v.id, v]));

  const filteredEvents = events.filter((ev) => {
    if (filters.projectId && ev.projectId !== filters.projectId) return false;
    if (filters.videoId && filters.videoId !== 'all' && ev.videoId !== filters.videoId) return false;
    if (
      filters.roadUser &&
      filters.roadUser !== 'all' &&
      !ev.roadUsers.includes(filters.roadUser as DetectedObjectClass)
    ) {
      return false;
    }
    return true;
  });

  const filteredMissed = missedEvents.filter((m) => {
    if (filters.projectId && m.projectId !== filters.projectId) return false;
    if (filters.videoId && filters.videoId !== 'all' && m.videoId !== filters.videoId) return false;
    if (
      filters.roadUser &&
      filters.roadUser !== 'all' &&
      !m.roadUsers.includes(filters.roadUser as DetectedObjectClass)
    ) {
      return false;
    }
    return true;
  });

  let tp = 0;
  let fp = 0;
  let uncertainCount = 0;
  let pendingReviewCount = 0;
  const reviewedConfidences: number[] = [];

  const classCounters = new Map<
    string,
    { tp: number; fp: number; fn: number; uncertain: number }
  >();
  const lightCounters = new Map<
    LightingConditionTag,
    { tp: number; fp: number; fn: number; uncertain: number }
  >();

  const bump = <K extends string>(
    map: Map<K, { tp: number; fp: number; fn: number; uncertain: number }>,
    key: K,
    field: 'tp' | 'fp' | 'fn' | 'uncertain'
  ) => {
    const entry = map.get(key) ?? { tp: 0, fp: 0, fn: 0, uncertain: 0 };
    entry[field] += 1;
    map.set(key, entry);
  };

  for (const ev of filteredEvents) {
    const vid = videoMap.get(ev.videoId);
    const lighting = inferLightingCondition(ev.occurredAt, vid);
    const uniqueUsers = ev.roadUsers.length > 0 ? [...new Set(ev.roadUsers)] : ['unspecified'];

    if (ev.validationStatus === 'Verified') {
      tp += 1;
      reviewedConfidences.push(ev.detectionConfidence);
      uniqueUsers.forEach((cls) => bump(classCounters, cls, 'tp'));
      bump(lightCounters, lighting, 'tp');
    } else if (ev.validationStatus === 'False positive') {
      fp += 1;
      reviewedConfidences.push(ev.detectionConfidence);
      uniqueUsers.forEach((cls) => bump(classCounters, cls, 'fp'));
      bump(lightCounters, lighting, 'fp');
    } else if (ev.validationStatus === 'Uncertain') {
      uncertainCount += 1;
      reviewedConfidences.push(ev.detectionConfidence);
      uniqueUsers.forEach((cls) => bump(classCounters, cls, 'uncertain'));
      bump(lightCounters, lighting, 'uncertain');
    } else {
      pendingReviewCount += 1;
    }
  }

  const fn = filteredMissed.length;
  for (const m of filteredMissed) {
    const uniqueUsers = m.roadUsers.length > 0 ? [...new Set(m.roadUsers)] : ['unspecified'];
    uniqueUsers.forEach((cls) => bump(classCounters, cls, 'fn'));
    bump(lightCounters, m.lightingCondition || 'unspecified', 'fn');
  }

  const reviewedEventsCount = tp + fp + uncertainCount;
  const labelledDatasetSize = tp + fp + fn;
  const overall = computeBreakdownMetrics('overall', 'Overall', tp, fp, fn, uncertainCount);

  // Tracking continuity across stored track records (fraction of tracks with >= 10 frames)
  let meanTrackingContinuityPct: number | null = null;
  if (tracks.length > 0) {
    const continuityScores = tracks.map((t) => Math.min(1, t.trajectory.length / 24));
    const avg = continuityScores.reduce((a, b) => a + b, 0) / continuityScores.length;
    meanTrackingContinuityPct = Number((avg * 100).toFixed(1));
  }

  const meanConfidenceReviewedPct =
    reviewedConfidences.length > 0
      ? Number(
          (
            (reviewedConfidences.reduce((a, b) => a + b, 0) / reviewedConfidences.length) *
            100
          ).toFixed(1)
        )
      : null;

  const byClass: ValidationMetricsBreakdown[] = Array.from(classCounters.entries())
    .map(([cls, c]) =>
      computeBreakdownMetrics(cls, cls.replace(/_/g, ' '), c.tp, c.fp, c.fn, c.uncertain)
    )
    .sort((a, b) => b.sampleCount - a.sampleCount);

  const byLighting: ValidationMetricsBreakdown[] = Array.from(lightCounters.entries())
    .map(([tag, c]) =>
      computeBreakdownMetrics(
        tag,
        LIGHTING_CONDITION_LABELS[tag] ?? tag,
        c.tp,
        c.fp,
        c.fn,
        c.uncertain
      )
    )
    .sort((a, b) => b.sampleCount - a.sampleCount);

  const methodologyNote =
    labelledDatasetSize === 0
      ? 'No human-labelled ground truth samples recorded yet. Review candidate events (Verified / False positive) or log missed events below to compute verified Precision, Recall, and F1.'
      : `Metrics strictly computed over ${labelledDatasetSize} human-labelled interactions (TP=${tp} Verified, FP=${fp} False Positives, FN=${fn} Missed Events; ${uncertainCount} Uncertain and ${pendingReviewCount} Pending Review excluded from TP/FP ratios).`;

  return {
    totalCandidateEvents: filteredEvents.length,
    reviewedEventsCount,
    pendingReviewCount,
    confirmedRelevantTp: tp,
    falsePositivesFp: fp,
    uncertainCount,
    missedEventsFn: fn,
    labelledDatasetSize,
    precisionPct: overall.precisionPct,
    recallPct: overall.recallPct,
    f1Pct: overall.f1Pct,
    falsePositiveRatePct: overall.falsePositiveRatePct,
    meanTrackingContinuityPct,
    meanConfidenceReviewedPct,
    methodologyNote,
    byClass,
    byLighting,
  };
}

export function exportValidationReportCsv(
  summary: ValidationMetricsSummary,
  events: ConflictEvent[],
  missedEvents: MissedEventRecord[]
): string {
  const lines: string[] = [
    'SECTION,KEY,SAMPLE_COUNT,TP,FP,FN,UNCERTAIN,PRECISION_PCT,RECALL_PCT,F1_PCT,FPR_PCT',
    `Summary,Overall,${summary.labelledDatasetSize},${summary.confirmedRelevantTp},${summary.falsePositivesFp},${summary.missedEventsFn},${summary.uncertainCount},${summary.precisionPct ?? 'N/A'},${summary.recallPct ?? 'N/A'},${summary.f1Pct ?? 'N/A'},${summary.falsePositiveRatePct ?? 'N/A'}`,
  ];

  for (const row of summary.byClass) {
    lines.push(
      `RoadUserClass,"${row.label}",${row.sampleCount},${row.tp},${row.fp},${row.fn},${row.uncertain},${row.precisionPct ?? 'N/A'},${row.recallPct ?? 'N/A'},${row.f1Pct ?? 'N/A'},${row.falsePositiveRatePct ?? 'N/A'}`
    );
  }
  for (const row of summary.byLighting) {
    lines.push(
      `LightingCondition,"${row.label}",${row.sampleCount},${row.tp},${row.fp},${row.fn},${row.uncertain},${row.precisionPct ?? 'N/A'},${row.recallPct ?? 'N/A'},${row.f1Pct ?? 'N/A'},${row.falsePositiveRatePct ?? 'N/A'}`
    );
  }

  lines.push('');
  lines.push('RECORD_TYPE,ID,VIDEO_ID,TIMESTAMP_SEC,CONFLICT_TYPE,ROAD_USERS,STATUS,CONFIDENCE');
  for (const ev of events) {
    lines.push(
      `AI_CANDIDATE,${ev.id},${ev.videoId},${ev.timestampSec},"${ev.conflictType}","${ev.roadUsers.join('+')}",${ev.validationStatus},${ev.detectionConfidence.toFixed(2)}`
    );
  }
  for (const m of missedEvents) {
    lines.push(
      `HUMAN_MISSED,${m.id},${m.videoId},${m.timestampSec},"${m.conflictType}","${m.roadUsers.join('+')}",Missed Event,N/A`
    );
  }

  return lines.join('\n');
}
