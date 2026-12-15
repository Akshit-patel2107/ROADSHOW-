import type {
  ConflictEvent,
  DetectedObjectClass,
  VideoRecord,
  VruIntelligenceSummary,
  VruInteractionRecord,
} from '../types/roadshadow';

const VRU_CLASSES = new Set<DetectedObjectClass>([
  'person',
  'motorcycle',
  'scooter',
  'bicycle',
  'auto_rickshaw',
]);

export function isVruClass(cls: string): boolean {
  return VRU_CLASSES.has(cls as DetectedObjectClass);
}

/**
 * Analyzes Vulnerable Road User (pedestrian, two-wheeler, cyclist, auto-rickshaw)
 * interactions purely from persisted ConflictEvent + VideoRecord track evidence.
 */
export function analyzeVruIntelligence(
  events: ConflictEvent[],
  videos: VideoRecord[] = [],
  filters: { projectId?: string; videoId?: string; vruClass?: string } = {}
): VruIntelligenceSummary {
  const trackConfidenceByVideo = new Map<string, Map<string, { frames: number; occlusionHint: boolean }>>();
  for (const vid of videos) {
    const trkMap = new Map<string, { frames: number; occlusionHint: boolean }>();
    for (const trk of vid.tracks || []) {
      const frames = trk.frame_count ?? trk.trajectory.length;
      trkMap.set(trk.id, {
        frames,
        occlusionHint: frames < 8 || trk.avg_confidence < 0.45,
      });
    }
    trackConfidenceByVideo.set(vid.id, trkMap);
  }

  const classDistribution: Record<string, number> = {
    person: 0,
    motorcycle: 0,
    scooter: 0,
    bicycle: 0,
    auto_rickshaw: 0,
  };

  let pedestrianCrossingEvents = 0;
  let twoWheelerTurningConflicts = 0;
  let cyclistInteractions = 0;
  let autoRickshawInteractions = 0;
  let highPriorityVruEvents = 0;
  let occlusionAffectedCount = 0;
  let uncertainClassificationCount = 0;

  const interactions: VruInteractionRecord[] = [];
  const confidences: number[] = [];
  const continuityScores: number[] = [];

  for (const ev of events) {
    if (ev.validationStatus === 'False positive') continue;
    if (filters.projectId && ev.projectId !== filters.projectId) continue;
    if (filters.videoId && filters.videoId !== 'all' && ev.videoId !== filters.videoId) continue;

    const vruClasses = ev.roadUsers.filter((u) => VRU_CLASSES.has(u));
    if (vruClasses.length === 0) continue;

    if (
      filters.vruClass &&
      filters.vruClass !== 'all' &&
      !vruClasses.includes(filters.vruClass as DetectedObjectClass)
    ) {
      continue;
    }

    const uniqueVru = [...new Set(vruClasses)];
    for (const u of uniqueVru) {
      classDistribution[u] = (classDistribution[u] ?? 0) + 1;
    }

    if (uniqueVru.includes('person') || ev.conflictType === 'Pedestrian versus vehicle') {
      pedestrianCrossingEvents += 1;
    }
    if (
      uniqueVru.includes('motorcycle') ||
      uniqueVru.includes('scooter') ||
      ev.conflictType === 'Motorcycle versus turning car'
    ) {
      twoWheelerTurningConflicts += 1;
    }
    if (uniqueVru.includes('bicycle')) {
      cyclistInteractions += 1;
    }
    if (uniqueVru.includes('auto_rickshaw')) {
      autoRickshawInteractions += 1;
    }
    if (ev.riskCategory === 'High' || ev.riskCategory === 'Critical' || ev.riskScore >= 70) {
      highPriorityVruEvents += 1;
    }

    let continuityScore: number | null = ev.trackStabilityScore ?? null;
    let occlusionSuspected = ev.measurementQuality === 'partial_occlusion';
    const trkMap = trackConfidenceByVideo.get(ev.videoId);
    if (trkMap && ev.involvedTrackIds.length > 0) {
      const matched = ev.involvedTrackIds
        .map((id) => trkMap.get(id))
        .filter((item): item is { frames: number; occlusionHint: boolean } => Boolean(item));
      if (matched.length > 0) {
        if (continuityScore === null) {
          continuityScore = Number(
            (
              matched.reduce((s, m) => s + Math.min(1, m.frames / 25), 0) / matched.length
            ).toFixed(2)
          );
        }
        if (matched.some((m) => m.occlusionHint)) {
          occlusionSuspected = true;
        }
      }
    }

    if (occlusionSuspected) occlusionAffectedCount += 1;

    let uncertaintyReason: string | null = null;
    if (ev.validationStatus === 'Uncertain') {
      uncertaintyReason = 'Marked Uncertain by human reviewer.';
    } else if (ev.detectionConfidence < 0.55) {
      uncertaintyReason = `Low VRU detection confidence (${Math.round(ev.detectionConfidence * 100)}%) — verify class identity visually.`;
    } else if (occlusionSuspected) {
      uncertaintyReason = 'Short track span or partial occlusion detected around interaction.';
    }
    if (uncertaintyReason) uncertainClassificationCount += 1;

    confidences.push(ev.detectionConfidence);
    if (continuityScore !== null) continuityScores.push(continuityScore);

    interactions.push({
      eventId: ev.id,
      videoId: ev.videoId,
      locationId: ev.locationId,
      timestampSec: ev.timestampSec,
      vruClasses: uniqueVru,
      conflictType: ev.conflictType,
      riskScore: ev.riskScore,
      ttcSec: ev.estimatedTtcSec,
      petSec: ev.estimatedPetSec ?? null,
      detectionConfidence: ev.detectionConfidence,
      validationStatus: ev.validationStatus,
      trackContinuityScore: continuityScore,
      occlusionSuspected,
      uncertaintyReason,
      evidenceSummary: ev.evidenceSummary,
    });
  }

  interactions.sort((a, b) => b.riskScore - a.riskScore || a.timestampSec - b.timestampSec);

  return {
    totalVruEvents: interactions.length,
    pedestrianCrossingEvents,
    twoWheelerTurningConflicts,
    cyclistInteractions,
    autoRickshawInteractions,
    highPriorityVruEvents,
    occlusionAffectedCount,
    uncertainClassificationCount,
    meanConfidencePct:
      confidences.length > 0
        ? Number(((confidences.reduce((a, b) => a + b, 0) / confidences.length) * 100).toFixed(1))
        : null,
    meanTrackingContinuityPct:
      continuityScores.length > 0
        ? Number(
            ((continuityScores.reduce((a, b) => a + b, 0) / continuityScores.length) * 100).toFixed(
              1
            )
          )
        : null,
    classDistribution,
    interactions,
    limitationNote:
      'Small VRU targets (pedestrians, bicycles, scooters, auto-rickshaws) are susceptible to occlusion and class ambiguity under standard YOLOv8n COCO weights; interactions below 55% confidence are explicitly flagged for visual verification.',
  };
}
