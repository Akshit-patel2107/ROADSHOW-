import type {
  ActionEngineRecommendation,
  ConflictEvent,
  ConflictFingerprint,
  DigitalTwinComparisonResult,
  RoadLocation,
  RoadDefectRecord,
  RoadRiskAssessmentRecord,
  RoadSafetyPriorityIndex,
  SafetyConsultantAnswer,
  SafetyConsultantCitation,
  TrafficIntelligenceRecord,
} from '../types/roadshadow';

export interface ConsultantContextInput {
  events: ConflictEvent[];
  fingerprints: ConflictFingerprint[];
  locations: RoadLocation[];
  priorityIndex?: RoadSafetyPriorityIndex | null;
  recommendations?: ActionEngineRecommendation[];
  digitalTwinComparison?: DigitalTwinComparisonResult | null;
  roadDefects?: RoadDefectRecord[];
  trafficRecords?: TrafficIntelligenceRecord[];
  riskAssessments?: RoadRiskAssessmentRecord[];
}

function toCitation(ev: ConflictEvent): SafetyConsultantCitation {
  return {
    incidentId: ev.id,
    timestampSec: ev.timestampSec,
    conflictType: ev.conflictType,
    riskScore: ev.riskScore,
    videoId: ev.videoId,
  };
}

/**
 * Deterministic evidence-grounded AI Safety Consultant engine.
 * Cites actual incident IDs and timestamps, never fabricates metrics, and refuses unsupported claims.
 */
export function answerSafetyConsultantQuestion(
  rawQuestion: string,
  ctx: ConsultantContextInput
): SafetyConsultantAnswer {
  const question = rawQuestion.trim();
  const q = question.toLowerCase();
  const active = ctx.events.filter((e) => e.validationStatus !== 'False positive');
  const locMap = new Map(ctx.locations.map((l) => [l.id, l]));

  if (!question || question.length < 3) {
    return {
      question,
      answer: 'Ask a specific question about observed conflicts, road damage/potholes, traffic conditions, hotspots, or TTC/PET evidence.',
      groundedFacts: [],
      citations: [],
      generatedBy: 'deterministic_retrieval',
    };
  }

  // Phase 2 retrieval: Potholes / cracks / road damage defects
  if (q.includes('pothole') || q.includes('crack') || q.includes('damage') || q.includes('defect') || q.includes('road surface')) {
    const defs = ctx.roadDefects || [];
    if (defs.length === 0) {
      return {
        question,
        answer: 'No unique road damage defects (RDD2022 D00/D10/D20/D40) are stored in the current scope. Note: waterlogging, road debris, and lane markings are unsupported without specialized weights.',
        groundedFacts: ['0 grouped road defect records in current filter scope.'],
        citations: [],
        unsupportedNotice: 'No stored RDD2022 defect records in scope.',
        generatedBy: 'deterministic_retrieval',
      };
    }
    const sorted = defs.slice().sort((a, b) => b.peakConfidence - a.peakConfidence);
    return {
      question,
      answer: `Identified ${defs.length} grouped road defect(s): ${sorted.slice(0, 4).map((d) => `${d.defectId} ${d.category} (${d.rddCode}, severity ${d.severity}, conf ${Math.round(d.peakConfidence * 100)}%, t=${d.bestTimestampSec.toFixed(1)}s)`).join('; ')}. Note: monocular video cannot measure physical depth in cm.`,
      groundedFacts: sorted.slice(0, 5).map((d) => `${d.defectId}: ${d.displayLabel} | Severity=${d.severity} | Conf=${Math.round(d.peakConfidence * 100)}% | Obs=${d.observationCount} @ ${d.bestTimestampSec.toFixed(1)}s`),
      citations: [],
      generatedBy: 'deterministic_retrieval',
    };
  }

  // Phase 3 retrieval: Traffic density / congestion / wrong-way / braking
  if (q.includes('traffic') || q.includes('congest') || q.includes('wrong-way') || q.includes('wrong way') || q.includes('density') || q.includes('braking')) {
    const recs = ctx.trafficRecords || [];
    if (recs.length === 0) {
      return {
        question,
        answer: 'No stored traffic intelligence telemetry is available for the current video scope yet.',
        groundedFacts: ['0 traffic_analytics records found in scope.'],
        citations: [],
        generatedBy: 'deterministic_retrieval',
      };
    }
    const totVeh = recs.reduce((s, r) => s + r.totalUniqueVehicles, 0);
    const totCong = recs.reduce((s, r) => s + r.congestionEvents.length, 0);
    const totWw = recs.reduce((s, r) => s + r.wrongWayEvents.length, 0);
    const totBrk = recs.reduce((s, r) => s + r.suddenBrakingEvents.length, 0);
    return {
      question,
      answer: `Across ${recs.length} analyzed video(s): ${totVeh} unique tracked vehicles (peak density ${recs[0].overallDensityLevel}), ${totCong} congestion queue window(s), ${totWw} wrong-way candidate(s) (status: ${recs[0].wrongWayStatus}), and ${totBrk} sudden braking candidate(s).`,
      groundedFacts: recs.slice(0, 4).map((r) => `Video ${r.videoId}: ${r.totalUniqueVehicles} vehicles, density=${r.overallDensityLevel}, congestion=${r.congestionEvents.length}, wrongWay=${r.wrongWayStatus}`),
      citations: active.slice(0, 2).map(toCitation),
      generatedBy: 'deterministic_retrieval',
    };
  }

  // Phase 4 retrieval: Road risk assessment
  if (q.includes('risk') || q.includes('priority') || q.includes('inspection')) {
    const rks = ctx.riskAssessments || [];
    if (rks.length > 0) {
      const top = rks[0];
      return {
        question,
        answer: `[EXPERIMENTAL] ${top.scopeName} carries Risk Category ${top.riskCategory}${top.riskScore !== null ? ` (${top.riskScore}/100)` : ''} with ${top.dataCompletenessPct}% data completeness (${top.locationStatusLabel}). Next action: ${top.suggestedNextAction}`,
        groundedFacts: top.contributingFactors.map((f) => `${f.factor} (+${f.points} pts, ${f.verifiedStatus}): ${f.detail}`),
        citations: active.slice(0, 2).map(toCitation),
        generatedBy: 'deterministic_retrieval',
      };
    }
  }

  if (active.length === 0) {
    return {
      question,
      answer:
        'No non-false-positive conflict incidents exist in the current workspace scope. Upload and analyze a video clip first so the consultant can cite real evidence.',
      groundedFacts: ['0 active conflict events in selected scope.'],
      citations: [],
      unsupportedNotice: 'Insufficient analyzed footage data in current filter scope.',
      generatedBy: 'deterministic_retrieval',
    };
  }

  // Unsupported external / non-footage questions check
  const unsupportedKeywords = [
    'weather',
    'alcohol',
    'drunk',
    'police challan',
    'license plate',
    'insurance',
    'last year accident',
    'fatalities last year',
    'hospital',
  ];
  const matchedUnsupported = unsupportedKeywords.find((k) => q.includes(k));
  if (matchedUnsupported) {
    return {
      question,
      answer: `I cannot answer questions about "${matchedUnsupported}" from the analyzed traffic video data. ROADSHADOW only observes road-user trajectories, bounding boxes, speeds, TTC/PET, and conflict hotspots inside uploaded clips.`,
      groundedFacts: [
        `Active dataset has ${active.length} observed conflict event(s) across ${ctx.locations.length} location(s).`,
      ],
      citations: active.slice(0, 2).map(toCitation),
      unsupportedNotice: `Metric "${matchedUnsupported}" is not captured by camera detection/tracking telemetry.`,
      generatedBy: 'deterministic_retrieval',
    };
  }

  // 1. Compare baseline vs proposed Digital Twin
  if (
    q.includes('baseline') ||
    q.includes('proposed') ||
    q.includes('layout') ||
    q.includes('digital twin') ||
    q.includes('simulate')
  ) {
    const dt = ctx.digitalTwinComparison;
    if (!dt) {
      return {
        question,
        answer:
          'No Digital Twin scenario comparison is currently loaded for this query scope. Open Digital Twin / Junction Improvement Lab and select one or more engineering interventions to generate a Baseline vs. Proposed scenario comparison.',
        groundedFacts: [`${active.length} baseline conflict event(s) available.`],
        citations: active.slice(0, 3).map(toCitation),
        unsupportedNotice: 'No active scenario interventions selected in this context.',
        generatedBy: 'deterministic_retrieval',
      };
    }

    const ttcNote =
      dt.baseline.avgTtcSec !== null && dt.proposed.avgTtcSec !== null
        ? `Modelled mean TTC shifts from ${dt.baseline.avgTtcSec}s to ${dt.proposed.avgTtcSec}s.`
        : 'TTC comparison unavailable because baseline conflicts did not record valid positive TTC.';
    return {
      question,
      answer: `In ${dt.locationName} (${dt.geometryMode.replace('_', ' ')} · ${dt.simulationTypeLabel}), applying [${dt.selectedInterventions.join(', ') || 'none'}] changes modelled conflict exposure from ${dt.baseline.modelledConflictExposureScore}/100 to ${dt.proposed.modelledConflictExposureScore}/100 (${dt.deltas.conflictExposureDeltaPct}%), and increases estimated conflict-point separation by +${dt.deltas.estimatedSeparationGainPct}%. ${ttcNote} These are scenario estimates, not proven crash-reduction percentages.`,
      groundedFacts: [
        `Baseline observed conflicts: ${dt.baseline.observedConflictCount}; modelled proposed: ${dt.proposed.observedConflictCount}.`,
        `Implementation complexity: ${dt.overallComplexity}; priority: ${dt.interventionPriority}.`,
        `Geometry mode: ${dt.geometryMode}.`,
      ],
      citations: active.slice(0, 4).map(toCitation),
      generatedBy: 'deterministic_retrieval',
    };
  }

  // 2. Pedestrian incidents
  if (q.includes('pedestrian') || q.includes('foot') || q.includes('walk')) {
    const peds = active
      .filter(
        (e) =>
          e.roadUsers.includes('person') ||
          e.conflictType === 'Pedestrian versus vehicle'
      )
      .sort((a, b) => b.riskScore - a.riskScore);
    if (peds.length === 0) {
      return {
        question,
        answer: `None of the ${active.length} observed conflict event(s) in the current scope involved a pedestrian ('person') class.`,
        groundedFacts: [`Observed conflict classes: ${Array.from(new Set(active.flatMap((e) => e.roadUsers))).join(', ')}.`],
        citations: [],
        generatedBy: 'deterministic_retrieval',
      };
    }
    const top = peds[0];
    return {
      question,
      answer: `${peds.length} pedestrian-involved conflict(s) were observed. The highest-risk pedestrian event is ${top.id} at t=${top.timestampSec}s (${locMap.get(top.locationId)?.name || top.locationId}) with provisional risk ${top.riskScore}/100 (${top.riskCategory}). ${top.evidenceSummary}`,
      groundedFacts: peds.slice(0, 5).map(
        (e) =>
          `${e.id} @ ${e.timestampSec}s — tracks [${e.involvedTrackIds.join(', ')}], risk ${e.riskScore}/100, TTC=${e.estimatedTtcSec ?? 'N/A'}s, PET=${e.estimatedPetSec ?? 'N/A'}s`
      ),
      citations: peds.slice(0, 5).map(toCitation),
      generatedBy: 'deterministic_retrieval',
    };
  }

  // 3. Location with highest conflict frequency
  if (q.includes('location') || q.includes('where') || q.includes('hotspot') || q.includes('junction')) {
    const byLoc = new Map<string, ConflictEvent[]>();
    for (const ev of active) {
      const arr = byLoc.get(ev.locationId) ?? [];
      arr.push(ev);
      byLoc.set(ev.locationId, arr);
    }
    const ranked = Array.from(byLoc.entries()).sort((a, b) => b[1].length - a[1].length);
    const [topLocId, topEvents] = ranked[0];
    const topLocName = locMap.get(topLocId)?.name || topLocId;
    const avgRisk = Math.round(
      topEvents.reduce((s, e) => s + e.riskScore, 0) / topEvents.length
    );
    return {
      question,
      answer: `${topLocName} has the highest observed conflict frequency in this scope with ${topEvents.length} incident(s) (average provisional risk ${avgRisk}/100).`,
      groundedFacts: ranked.slice(0, 4).map(
        ([lid, list]) => `${locMap.get(lid)?.name || lid}: ${list.length} observed event(s)`
      ),
      citations: topEvents.slice(0, 4).map(toCitation),
      generatedBy: 'deterministic_retrieval',
    };
  }

  // 4. Most common conflict type
  if (q.includes('common') || q.includes('type') || q.includes('pattern') || q.includes('frequent')) {
    const byType = new Map<string, ConflictEvent[]>();
    for (const ev of active) {
      const arr = byType.get(ev.conflictType) ?? [];
      arr.push(ev);
      byType.set(ev.conflictType, arr);
    }
    const ranked = Array.from(byType.entries()).sort((a, b) => b[1].length - a[1].length);
    const [topType, list] = ranked[0];
    return {
      question,
      answer: `The most common conflict classification is "${topType}", accounting for ${list.length} of ${active.length} observed incident(s) (${Math.round((list.length / active.length) * 100)}%).`,
      groundedFacts: ranked.map(([t, evs]) => `${t}: ${evs.length} event(s)`),
      citations: list.slice(0, 4).map(toCitation),
      generatedBy: 'deterministic_retrieval',
    };
  }

  // 5. Interventions / recommendations
  if (
    q.includes('intervention') ||
    q.includes('recommend') ||
    q.includes('improve') ||
    q.includes('fix') ||
    q.includes('solution')
  ) {
    const recs = ctx.recommendations || [];
    if (recs.length === 0) {
      return {
        question,
        answer:
          'No ranked engineering recommendations were generated for this scope yet. Review Conflict Fingerprints or open Safety Recommendations after video analysis.',
        groundedFacts: [],
        citations: active.slice(0, 3).map(toCitation),
        generatedBy: 'deterministic_retrieval',
      };
    }
    const topRec = recs[0];
    return {
      question,
      answer: `Top-ranked intervention (${topRec.priorityLevel} priority, score ${topRec.priorityScore}/100, ${topRec.implementationComplexity} complexity): ${topRec.suggestedIntervention} Expected mechanism: ${topRec.expectedMechanism}`,
      groundedFacts: recs.slice(0, 4).map(
        (r) =>
          `[${r.priorityLevel} · ${r.priorityScore}] ${r.identifiedIssue} -> ${r.interventionId} (${r.linkedIncidentIds.length} linked event(s))`
      ),
      citations: active
        .filter((e) => topRec.linkedIncidentIds.includes(e.id))
        .slice(0, 4)
        .map(toCitation),
      generatedBy: 'deterministic_retrieval',
    };
  }

  // 6. Specific incident ID or highest-risk incident / why risky / evidence
  const explicitEvent = active.find((e) => q.includes(e.id.toLowerCase()));
  const targetEvent =
    explicitEvent || active.slice().sort((a, b) => b.riskScore - a.riskScore)[0];
  const targetLocName = locMap.get(targetEvent.locationId)?.name || targetEvent.locationId;
  const sepDisplay =
    targetEvent.estimatedMinSeparationMeters !== null &&
    targetEvent.estimatedMinSeparationMeters !== undefined
      ? `${targetEvent.estimatedMinSeparationMeters}m`
      : targetEvent.estimatedMinSeparationPx !== null
        ? `${targetEvent.estimatedMinSeparationPx}px (uncalibrated)`
        : 'not measured';

  return {
    question,
    answer: `Incident ${targetEvent.id} (${targetEvent.conflictType} at ${targetLocName}, t=${targetEvent.timestampSec}s, frame #${targetEvent.frameNumber}) carries provisional risk ${targetEvent.riskScore}/100 (${targetEvent.riskCategory}, confidence ${Math.round(targetEvent.detectionConfidence * 100)}%). Evidence: ${targetEvent.evidenceSummary} Units are in ${targetEvent.measurementQuality.replace('_', ' ')} mode (separation=${sepDisplay}, TTC=${targetEvent.estimatedTtcSec ?? 'N/A'}s, PET=${targetEvent.estimatedPetSec ?? 'N/A'}s).`,
    groundedFacts: [
      `Involved track IDs: ${targetEvent.involvedTrackIds.join(', ') || 'not tagged'} (${targetEvent.roadUsers.join(' + ')})`,
      ...targetEvent.contributingFactors.slice(0, 4),
    ],
    citations: [toCitation(targetEvent)],
    generatedBy: 'deterministic_retrieval',
  };
}
