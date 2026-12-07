import type {
  ConflictEvent,
  CvDetectionsSummary,
  CvTrackRecord,
  GeminiVideoAnalysis,
  ProcessingJob,
  RoadRiskAssessmentRecord,
  RoadshadowAiVideoSummary,
  TrafficIntelligenceRecord,
  TrafficIntervalStat,
  UnusualActivityRecord,
  VideoCoverageSummary,
  VideoRecord,
  VideoRoadDamageSummary,
} from '../types/roadshadow';

export function formatVideoTimestamp(sec: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(sec) ? sec : 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function mapRiskToClassification(
  ev: ConflictEvent
): 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW' {
  if (
    ev.verificationStatus === 'ACCIDENT CANDIDATE' ||
    ev.verificationStatus === 'POSSIBLE COLLISION' ||
    ev.riskCategory === 'Critical' ||
    ev.severity === 'critical' ||
    ev.interactionTier === 'Suspected accident' ||
    ev.interactionTier === 'Possible collision' ||
    ev.interactionTier === 'Accident candidate'
  ) {
    return 'CRITICAL';
  }
  if (ev.verificationStatus === 'NEAR MISS' || ev.riskCategory === 'High' || ev.severity === 'high') {
    return 'HIGH';
  }
  if (
    ev.verificationStatus === 'UNCERTAIN EVENT' ||
    ev.riskCategory === 'Medium' ||
    ev.severity === 'moderate' ||
    ev.severity === 'medium'
  ) {
    return 'MEDIUM';
  }
  return 'LOW';
}

function severityRank(level: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW'): number {
  switch (level) {
    case 'CRITICAL':
      return 4;
    case 'HIGH':
      return 3;
    case 'MEDIUM':
      return 2;
    default:
      return 1;
  }
}

export interface BuildVideoSummaryInput {
  video: Pick<
    VideoRecord,
    | 'id'
    | 'fileName'
    | 'title'
    | 'cameraId'
    | 'durationSec'
    | 'width'
    | 'height'
    | 'fps'
    | 'status'
    | 'createdAt'
    | 'updatedAt'
    | 'detectionsSummary'
    | 'tracks'
    | 'unusualActivities'
    | 'trafficIntervals'
    | 'coverage'
    | 'geminiAnalysis'
    | 'roadDamage'
    | 'trafficIntelligence'
    | 'experimentalRisk'
  >;
  cameraName?: string;
  job?: Pick<ProcessingJob, 'createdAt' | 'updatedAt' | 'status' | 'engineMode' | 'modelVersion'> | null;
  events: ConflictEvent[];
  unusualActivities?: UnusualActivityRecord[];
  trafficIntervals?: TrafficIntervalStat[];
  coverage?: VideoCoverageSummary;
  geminiAnalysis?: GeminiVideoAnalysis;
  roadDamage?: VideoRoadDamageSummary;
  trafficIntelligence?: TrafficIntelligenceRecord;
  experimentalRisk?: RoadRiskAssessmentRecord;
}

/**
 * Stage 2 offline-first AI Video Intelligence summary engine.
 * Constructs all 8 structured sections strictly from observed YOLOv8 + ByteTrack telemetry,
 * conflict events, unusual activities, interval statistics, and optional grounded Gemini commentary.
 */
export function buildRoadshadowAiVideoSummary(
  input: BuildVideoSummaryInput
): RoadshadowAiVideoSummary {
  const { video, job, events } = input;
  const tracks: CvTrackRecord[] = video.tracks || [];
  const detSummary: CvDetectionsSummary | undefined = video.detectionsSummary;
  const unusual = input.unusualActivities ?? video.unusualActivities ?? [];
  const intervals = input.trafficIntervals ?? video.trafficIntervals ?? [];
  const gemini = input.geminiAnalysis ?? video.geminiAnalysis;
  const cov = input.coverage ?? video.coverage;

  const durationSec = Math.max(0, Number(video.durationSec || cov?.total_duration_sec || 0));
  const decodedThrough = cov?.decoded_through_sec ?? durationSec;
  const coverageComplete =
    cov !== undefined
      ? Boolean(cov.complete_coverage)
      : video.status === 'Completed' && (!job || job.status === 'Completed');

  const coverageNote = coverageComplete
    ? `Complete video coverage verified: analyzed ${cov?.analyzed_frames ?? 'all'} decoded frames across 00:00–${formatVideoTimestamp(durationSec)}${cov?.chunks_processed && cov.chunks_processed > 1 ? ` (${cov.chunks_processed} sequential chunks)` : ''}.`
    : `Partial video coverage only: analyzed through ${formatVideoTimestamp(decodedThrough)} of ${formatVideoTimestamp(durationSec)}${cov?.incomplete_reason ? ` (${cov.incomplete_reason})` : ''}. Remaining portion was NOT analyzed and cannot be assumed incident-free.`;

  // Deduplicated road user counts (NEVER double-count per-frame boxes!)
  const uniqueByClass: Record<string, number> = {};
  if (detSummary?.unique_by_class && Object.keys(detSummary.unique_by_class).length > 0) {
    for (const [k, v] of Object.entries(detSummary.unique_by_class)) {
      uniqueByClass[k] = Number(v || 0);
    }
  } else if (tracks.length > 0) {
    for (const tr of tracks) {
      const cls = String(tr.class || 'other_vehicle');
      uniqueByClass[cls] = (uniqueByClass[cls] || 0) + 1;
    }
  }

  const cars = uniqueByClass.car || 0;
  const motorcycles = (uniqueByClass.motorcycle || 0) + (uniqueByClass.scooter || 0);
  const buses = uniqueByClass.bus || 0;
  const trucks = uniqueByClass.truck || 0;
  const bicycles = uniqueByClass.bicycle || 0;
  const pedestrians = uniqueByClass.person || 0;
  const otherVehicles = (uniqueByClass.auto_rickshaw || 0) + (uniqueByClass.other_vehicle || 0);
  const totalTrackedVehicles = cars + motorcycles + buses + trucks + bicycles + otherVehicles;
  const totalTrackedObjects = Math.max(
    tracks.length,
    detSummary?.unique_tracks ?? 0,
    totalTrackedVehicles + pedestrians
  );

  // Deduplicate conflict events by ID/near-identical timestamp + track pair
  const dedupedEvents: ConflictEvent[] = [];
  const seenSig = new Set<string>();
  for (const ev of [...events].sort((a, b) => a.timestampSec - b.timestampSec)) {
    const pairKey = [...(ev.involvedTrackIds || [])].sort().join('|');
    const sig = `${Math.round(ev.timestampSec)}_${ev.conflictType}_${pairKey}`;
    if (seenSig.has(sig)) continue;
    seenSig.add(sig);
    dedupedEvents.push(ev);
  }

  const possibleCollisions = dedupedEvents.filter(
    (e) =>
      e.verificationStatus === 'ACCIDENT CANDIDATE' ||
      e.verificationStatus === 'POSSIBLE COLLISION' ||
      e.conflictType === 'Possible collision' ||
      e.conflictType === 'Suspected accident' ||
      e.interactionTier === 'Possible collision' ||
      e.interactionTier === 'Suspected accident' ||
      e.interactionTier === 'Accident candidate'
  );

  // 1. Executive Summary (grounded in real observed metrics)
  const classParts: string[] = [];
  if (cars > 0) classParts.push(`${cars} car${cars === 1 ? '' : 's'}`);
  if (motorcycles > 0) classParts.push(`${motorcycles} motorcycle${motorcycles === 1 ? '' : 's'}`);
  if (buses > 0) classParts.push(`${buses} bus${buses === 1 ? '' : 'es'}`);
  if (trucks > 0) classParts.push(`${trucks} truck${trucks === 1 ? '' : 's'}`);
  if (bicycles > 0) classParts.push(`${bicycles} bicycle${bicycles === 1 ? '' : 's'}`);
  if (pedestrians > 0) classParts.push(`${pedestrians} pedestrian${pedestrians === 1 ? '' : 's'}`);

  const trafficSentence =
    totalTrackedObjects > 0
      ? `During ${coverageComplete ? 'the analysed' : 'the partially analysed'} ${formatVideoTimestamp(durationSec)} footage (${video.fileName}), ROADSHADOW tracked ${totalTrackedObjects} unique road user(s) including ${classParts.join(', ') || 'mixed traffic'}.`
      : coverageComplete
        ? `During the complete ${formatVideoTimestamp(durationSec)} analysis of ${video.fileName}, no persistent road-user trajectories met the minimum tracking threshold.`
        : `Processing of ${video.fileName} did not complete across the full duration (${coverageNote}).`;

  const conflictSentence =
    dedupedEvents.length > 0
      ? `${dedupedEvents.length} traffic conflict interaction(s) were flagged (${dedupedEvents.filter((e) => mapRiskToClassification(e) === 'CRITICAL').length} critical, ${dedupedEvents.filter((e) => mapRiskToClassification(e) === 'HIGH').length} high-risk).`
      : coverageComplete
        ? 'No dangerous trajectory conflicts or near-miss events were detected in the completed analysis.'
        : 'Unanalysed segments cannot be assumed free of conflicts.';

  const collisionSentence =
    possibleCollisions.length > 0
      ? `${possibleCollisions.length} event(s) showed close physical convergence with abrupt motion changes and are flagged as "Possible collision / Requires human verification".`
      : coverageComplete
        ? 'No visually supported collision was identified.'
        : 'Collision status for unanalysed segments is unknown.';

  const unusualSentence =
    unusual.length > 0
      ? `${unusual.length} unusual activity observation(s) (such as counter-flow movement or suspected corridor obstruction) were flagged separately for human review.`
      : '';

  const rd = input.roadDamage ?? video.roadDamage;
  const ti = input.trafficIntelligence ?? video.trafficIntelligence;
  const rk = input.experimentalRisk;

  const roadDamageSentence = rd
    ? rd.uniqueDefects > 0
      ? `Road-surface inspection identified ${rd.uniqueDefects} unique defect candidate(s) (${Object.entries(rd.countsByCategory).map(([k, v]) => `${v} ${k}`).join(', ')}).`
      : `Road-surface inspection status: ${rd.inspectionStatus} (${rd.uniqueDefects} defects grouped).`
    : '';

  const executiveSummary = [
    trafficSentence,
    conflictSentence,
    unusualSentence,
    collisionSentence,
    roadDamageSentence,
    !coverageComplete ? coverageNote : '',
  ]
    .filter(Boolean)
    .join(' ');

  // 3. Major Incidents
  const majorIncidents = [...dedupedEvents]
    .map((ev) => {
      const sev = mapRiskToClassification(ev);
      const minSepText =
        ev.estimatedMinSeparationMeters !== undefined && ev.estimatedMinSeparationMeters !== null
          ? `${ev.estimatedMinSeparationMeters} m`
          : ev.estimatedMinSeparationPx !== null
            ? `${ev.estimatedMinSeparationPx} px (image space)`
            : 'Unavailable';
      return {
        id: ev.id,
        category: ev.interactionTier && (ev.interactionTier === 'Possible collision' || ev.interactionTier === 'Suspected accident')
          ? `${ev.interactionTier} (${ev.conflictType})`
          : ev.conflictType,
        timestampSec: ev.timestampSec,
        timestampLabel: formatVideoTimestamp(ev.timestampSec),
        durationSec: ev.durationSec ?? 1.0,
        severity: sev,
        confidenceScore: ev.detectionConfidence,
        objectsInvolved: ev.roadUsers,
        trackIds: ev.involvedTrackIds || [],
        description: ev.evidenceSummary,
        evidenceImageUrl: ev.evidenceScreenshotUrl,
        ttcSec: ev.estimatedTtcSec,
        petSec: ev.estimatedPetSec ?? null,
        minSeparationText: minSepText,
        verificationStateLabel: ev.verificationStatus,
        eventSubtype: ev.eventSubtype,
        fusionReasons: ev.fusionReasons,
        verificationStatus:
          ev.verificationStatus === 'ACCIDENT CANDIDATE' ||
          ev.verificationStatus === 'POSSIBLE COLLISION' ||
          ev.interactionTier === 'Possible collision' ||
          ev.interactionTier === 'Suspected accident' ||
          ev.conflictType === 'Possible collision' ||
          ev.conflictType === 'Suspected accident'
            ? `${ev.verificationStatus || 'Possible collision'} / Requires human verification (${ev.validationStatus || 'Pending review'})`
            : ev.verificationStatus
              ? `${ev.verificationStatus} (${ev.validationStatus || 'Pending review'})`
              : ev.validationStatus || 'Pending review',
      };
    })
    .sort((a, b) => severityRank(b.severity) - severityRank(a.severity) || a.timestampSec - b.timestampSec);

  // 4. Chronological Event Timeline (intervals + conflicts + unusual activities + hourly rollups)
  const timelineItems: RoadshadowAiVideoSummary['chronologicalTimeline'] = [];

  for (const iv of intervals) {
    if (iv.event_count === 0) {
      const msg =
        iv.active_vehicles + iv.active_pedestrians > 0
          ? `${iv.density_level.charAt(0).toUpperCase() + iv.density_level.slice(1)} traffic movement (${iv.active_vehicles} vehicle(s), ${iv.active_pedestrians} pedestrian(s); ${iv.dominant_flow}).`
          : 'No persistent moving road users recorded in this interval.';
      timelineItems.push({
        id: `tl_iv_${iv.interval_start_sec}`,
        timestampSec: iv.interval_start_sec,
        endTimestampSec: iv.interval_end_sec,
        timestampLabel: iv.label,
        kind: durationSec >= 3600 ? 'hourly_summary' : 'normal_traffic',
        severity: 'INFO',
        title: durationSec >= 3600 ? `Period Summary (${iv.label})` : 'Traffic Flow Observation',
        description: msg,
      });
    }
  }

  for (const inc of majorIncidents) {
    timelineItems.push({
      id: `tl_cnf_${inc.id}`,
      timestampSec: inc.timestampSec,
      timestampLabel: inc.timestampLabel,
      kind: 'conflict_incident',
      severity: inc.severity,
      title: `${inc.category} (${inc.objectsInvolved.join(' + ') || 'Road users'})`,
      description: `${inc.description}${inc.ttcSec !== null ? ` TTC ${inc.ttcSec}s` : ''}${inc.petSec !== null ? `, PET ${inc.petSec}s` : ''}.`,
      evidenceImageUrl: inc.evidenceImageUrl,
    });
  }

  for (const ua of unusual) {
    timelineItems.push({
      id: `tl_un_${ua.id}`,
      timestampSec: ua.timestamp,
      endTimestampSec: ua.duration_sec > 0 ? ua.timestamp + ua.duration_sec : undefined,
      timestampLabel: formatVideoTimestamp(ua.timestamp),
      kind: 'unusual_activity',
      severity: ua.severity === 'critical' ? 'CRITICAL' : ua.severity === 'high' ? 'HIGH' : ua.severity === 'moderate' ? 'MEDIUM' : 'LOW',
      title: `${ua.activity_type} — ${ua.category_label}`,
      description: ua.description,
      evidenceImageUrl: ua.evidence_screenshot_url,
    });
  }

  timelineItems.sort((a, b) => a.timestampSec - b.timestampSec);

  // 5. Safety Analysis
  const topIncident = majorIncidents[0] ?? null;
  const topRawEvent = topIncident ? dedupedEvents.find((e) => e.id === topIncident.id) : undefined;
  const safetyAnalysis: RoadshadowAiVideoSummary['safetyAnalysis'] = topIncident
    ? {
        mostConcerningEventId: topIncident.id,
        mostConcerningTitle: `${topIncident.category} @ ${topIncident.timestampLabel} (${topIncident.severity})`,
        whyFlagged: topIncident.description,
        roadUsersInvolved: topIncident.objectsInvolved,
        collisionRiskIndicatorsAvailable:
          topIncident.ttcSec !== null || topIncident.petSec !== null,
        supportingEvidence: [
          `Tracks involved: ${topIncident.trackIds.join(' ↔ ') || 'N/A'}`,
          `Separation: ${topIncident.minSeparationText}`,
          `TTC: ${topIncident.ttcSec !== null ? `${topIncident.ttcSec}s` : 'Unavailable'} · PET: ${topIncident.petSec !== null ? `${topIncident.petSec}s` : 'Unavailable'}`,
          ...(topRawEvent?.contributingFactors || []),
        ],
        humanVerificationRequired: true,
      }
    : {
        mostConcerningEventId: null,
        mostConcerningTitle: 'No high-concern conflict interactions flagged',
        whyFlagged: coverageComplete
          ? 'No tracked road-user pairs met convergence, separation, and TTC/PET conflict thresholds.'
          : 'Analysis was incomplete; human review is required before drawing safety conclusions.',
        roadUsersInvolved: [],
        collisionRiskIndicatorsAvailable: false,
        supportingEvidence: [coverageNote],
        humanVerificationRequired: !coverageComplete || unusual.length > 0,
      };

  // Hourly rollups for >= 1 hour videos
  const hourlySummaries: TrafficIntervalStat[] = [];
  if (durationSec >= 3600 && intervals.length > 0) {
    const numHours = Math.ceil(durationSec / 3600);
    for (let h = 0; h < numHours; h += 1) {
      const hs = h * 3600;
      const he = Math.min(durationSec, (h + 1) * 3600);
      const slice = intervals.filter(
        (iv) => iv.interval_start_sec >= hs && iv.interval_start_sec < he
      );
      if (slice.length === 0) continue;
      const veh = slice.reduce((acc, s) => acc + s.active_vehicles, 0);
      const ped = slice.reduce((acc, s) => acc + s.active_pedestrians, 0);
      const evc = slice.reduce((acc, s) => acc + s.event_count, 0);
      hourlySummaries.push({
        interval_start_sec: hs,
        interval_end_sec: he,
        label: `Hour ${h + 1} (${formatVideoTimestamp(hs)}–${formatVideoTimestamp(he)})`,
        active_vehicles: veh,
        active_pedestrians: ped,
        by_class: {},
        density_level: veh + ped >= 25 ? 'high' : veh + ped >= 8 ? 'moderate' : 'low',
        dominant_flow: slice[0].dominant_flow,
        event_count: evc,
      });
    }
  }

  // 8. Grounded Recommendations (explicitly marked automated & needing engineering review)
  const recommendations: RoadshadowAiVideoSummary['recommendations'] = [];
  if (possibleCollisions.length > 0) {
    recommendations.push({
      title: 'Conduct immediate operator verification of possible collision interaction',
      rationale:
        `${possibleCollisions.length} severe interaction(s) exhibited near-zero separation and abrupt speed drop. Inspect linked video frames and verify corridor conflict geometry before formal incident reporting.`,
      isAutomatedRecommendation: true,
      requiresEngineeringReview: true,
    });
  }
  if (dedupedEvents.some((e) => e.conflictType === 'Pedestrian versus vehicle')) {
    recommendations.push({
      title: 'Review pedestrian crossing visibility and signal timing',
      rationale:
        'Automated detection flagged close vehicle-pedestrian interactions. Verify crosswalk markings, sightlines, and pedestrian clearance intervals on site.',
      isAutomatedRecommendation: true,
      requiresEngineeringReview: true,
    });
  }
  if (unusual.some((u) => u.activity_type === 'Suspected obstruction')) {
    recommendations.push({
      title: 'Inspect suspected corridor obstruction zone',
      rationale:
        'A vehicle remained stationary inside the active corridor while traffic bypassed it. Verify parking restrictions, breakdown response, or curb-lane enforcement.',
      isAutomatedRecommendation: true,
      requiresEngineeringReview: true,
    });
  }
  if (
    dedupedEvents.some((e) => e.conflictType === 'Wrong-direction movement') ||
    unusual.some((u) => u.category_label.toLowerCase().includes('counter-flow'))
  ) {
    recommendations.push({
      title: 'Evaluate one-way signage and lane channelization clarity',
      rationale:
        'Automated tracking observed counter-flow vehicle trajectory against dominant traffic direction. Confirm median barriers and entry signage visibility.',
      isAutomatedRecommendation: true,
      requiresEngineeringReview: true,
    });
  }
  if (dedupedEvents.some((e) => e.conflictType === 'Unsafe merging' || e.conflictType === 'Crossing conflict')) {
    recommendations.push({
      title: 'Examine merging tapers and turning conflict geometry',
      rationale:
        'Repeated crossing or merging trajectories with elevated convergence were recorded. Field engineering inspection of yield markings and signal phasing is advised.',
      isAutomatedRecommendation: true,
      requiresEngineeringReview: true,
    });
  }
  if (recommendations.length === 0) {
    recommendations.push({
      title: 'Maintain periodic CCTV safety audits',
      rationale: coverageComplete
        ? 'No major traffic conflicts met alert thresholds in this recording; continue baseline monitoring during peak hours.'
        : 'Re-run full-duration analysis cleanly before making engineering conclusions.',
      isAutomatedRecommendation: true,
      requiresEngineeringReview: true,
    });
  }

  const roadDamageAnalysis = rd
    ? {
        inspectionStatus: rd.inspectionStatus,
        uniqueDefects: rd.uniqueDefects,
        countsByCategory: rd.countsByCategory || {},
        countsBySeverity: rd.countsBySeverity || {},
        limitationsNote: rd.limitationsNote,
        topDefects: (rd.defects || []).slice(0, 6).map((d) => ({
          defectId: d.defectId,
          category: d.category,
          severity: d.severity,
          confidence: d.peakConfidence,
          timestampSec: d.bestTimestampSec,
          observationCount: d.observationCount,
        })),
      }
    : undefined;

  const trafficOverviewExtended = ti
    ? {
        overallDensityLevel: ti.overallDensityLevel,
        peakConcurrentVehicles: ti.peakConcurrentVehicles,
        congestionEventsCount: (ti.congestionEvents || []).length,
        wrongWayStatus: ti.wrongWayStatus,
        wrongWayCount: (ti.wrongWayEvents || []).length,
        suddenBrakingCount: (ti.suddenBrakingEvents || []).length,
        measurementDisclaimer: ti.measurementDisclaimer,
      }
    : undefined;

  const riskInsights = rk
    ? {
        isExperimentalModel: true as const,
        riskCategory: rk.riskCategory,
        riskScore: rk.riskScore,
        dataCompletenessPct: rk.dataCompletenessPct,
        suggestedNextAction: rk.suggestedNextAction,
        contributingFactors: rk.contributingFactors.map((f) => ({
          factor: f.factor,
          source: f.source,
          detail: f.detail,
          points: f.points,
        })),
      }
    : undefined;

  // Phase 5.7 Consistency Audit against real structured records
  const auditWarnings: string[] = [];
  if (possibleCollisions.length === 0 && /confirmed crash|confirmed accident/i.test(executiveSummary)) {
    auditWarnings.push('Executive summary wording must not claim confirmed crashes when 0 collision candidates exist.');
  }
  const trackIdSet = new Set(tracks.map((t) => t.id));
  for (const inc of majorIncidents) {
    for (const tid of inc.trackIds) {
      if (trackIdSet.size > 0 && !trackIdSet.has(tid)) {
        auditWarnings.push(`Incident ${inc.id} references Track ID ${tid} missing from persistent tracks.`);
      }
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    generatorMode: gemini ? 'local_cv_plus_gemini' : 'local_deterministic_cv',
    coverageComplete,
    coverageNote,
    executiveSummary,
    videoOverview: {
      fileName: video.fileName,
      durationSec,
      resolution:
        video.width && video.height ? `${video.width}x${video.height}` : 'Unknown',
      fps: Number(video.fps || 0),
      cameraIdentifier: input.cameraName || video.cameraId || 'Local Camera',
      analysisStartedAt: job?.createdAt || video.createdAt,
      analysisCompletedAt: job?.updatedAt || video.updatedAt,
      totalTrackedVehicles,
      totalPedestrians: pedestrians,
      totalDetectedEvents: dedupedEvents.length + unusual.length,
    },
    majorIncidents,
    chronologicalTimeline: timelineItems,
    safetyAnalysis,
    unusualActivityReport: unusual,
    trafficStatistics: {
      cars,
      motorcycles,
      buses,
      trucks,
      bicycles,
      pedestrians,
      otherVehicles,
      totalTrackedObjects,
      totalFlaggedEvents: dedupedEvents.length,
      totalUnusualActivities: unusual.length,
      intervals,
      hourlySummaries,
    },
    recommendations,
    roadDamageAnalysis,
    trafficOverviewExtended,
    riskInsights,
    consistencyAudit: {
      passed: auditWarnings.length === 0,
      warnings: auditWarnings,
      checkedAt: new Date().toISOString(),
    },
  };
}
