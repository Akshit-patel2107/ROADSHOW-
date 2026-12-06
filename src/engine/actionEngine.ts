import type {
  ActionEngineRecommendation,
  ConflictEvent,
  ConflictFingerprint,
  DigitalTwinInterventionId,
  RiskCategory,
  RoadLocation,
} from '../types/roadshadow';

interface ActionRuleTemplate {
  id: string;
  match: (ev: ConflictEvent) => boolean;
  issueTitle: string;
  interventionId: DigitalTwinInterventionId;
  suggestedIntervention: string;
  expectedMechanism: string;
  complexity: 'Low' | 'Medium' | 'High';
  minCountForMediumHighInfra: number;
  limitation: string;
}

const ACTION_RULES: ActionRuleTemplate[] = [
  {
    id: 'pedestrian_crossing_protection',
    match: (ev) =>
      ev.roadUsers.includes('person') || ev.conflictType === 'Pedestrian versus vehicle',
    issueTitle: 'Pedestrian-vehicle path conflicts near crossing zone',
    interventionId: 'dedicated_pedestrian_crossing',
    suggestedIntervention:
      'Improve crossing visibility, relocate/set back crosswalk outside turning sweep, and introduce pedestrian refuge space or leading pedestrian interval.',
    expectedMechanism:
      'Increases temporal and spatial separation between turning motor vehicles and crossing pedestrians while improving mutual sight lines.',
    complexity: 'Medium',
    minCountForMediumHighInfra: 2,
    limitation:
      'Sidewalk curb width and pedestrian crossing demand counts should be audited before physical refuge island civil work.',
  },
  {
    id: 'crossing_angle_signal_separation',
    match: (ev) =>
      ev.conflictType === 'Crossing conflict' || ev.conflictType === 'Vehicle intersection conflict',
    issueTitle: 'High-angle intersecting vehicle trajectories in junction core',
    interventionId: 'modified_signal_timing',
    suggestedIntervention:
      'Review signal phase separation (protected turn phase / +2s all-red clearance) and reinforce lane channelization.',
    expectedMechanism:
      'Separates conflicting movement phases in time so crossing streams do not share the same clearance interval.',
    complexity: 'Low',
    minCountForMediumHighInfra: 1,
    limitation:
      'Uncontrolled junctions without signal hardware require geometric channelization or speed calming instead of phase edits.',
  },
  {
    id: 'two_wheeler_turning_shield',
    match: (ev) =>
      ev.conflictType === 'Motorcycle versus turning car' ||
      ((ev.roadUsers.includes('motorcycle') || ev.roadUsers.includes('bicycle')) &&
        ev.riskScore >= 55),
    issueTitle: 'Two-wheeler / vulnerable rider weaving conflicts against turning traffic',
    interventionId: 'dedicated_two_wheeler_zone',
    suggestedIntervention:
      'Establish a dedicated two-wheeler advance stop box / shoulder lane with contrast pavement markings and turning clearance delineation.',
    expectedMechanism:
      'Removes two-wheelers from right/left-turning blind spots of wider four-wheelers and heavy vehicles at start-up.',
    complexity: 'Low',
    minCountForMediumHighInfra: 1,
    limitation:
      'Requires lane-discipline compliance and clear pre-monsoon thermoplastic striping.',
  },
  {
    id: 'merging_taper_alignment',
    match: (ev) => ev.conflictType === 'Unsafe merging',
    issueTitle: 'Abrupt lateral merges and converging lane-change conflicts',
    interventionId: 'improved_merging_geometry',
    suggestedIntervention:
      'Extend slip-road merging taper length, apply chevron gore hatching, and deploy flexible lane delineators.',
    expectedMechanism:
      'Gives merging drivers longer distance to match mainline speed and smooths convergence angles.',
    complexity: 'Medium',
    minCountForMediumHighInfra: 2,
    limitation:
      'Physical taper extension depends on available roadside shoulder right-of-way.',
  },
  {
    id: 'speed_calming_braking',
    match: (ev) =>
      ev.conflictType === 'Sudden braking' ||
      ev.contributingFactors.some((f) => f.toLowerCase().includes('braking')),
    issueTitle: 'High approach speeds triggering late sudden braking reactions',
    interventionId: 'speed_calming',
    suggestedIntervention:
      'Evaluate approach speed management via transverse rumble strips, gateway narrowing, and high-visibility advance warning signage.',
    expectedMechanism:
      'Reduces approach kinetic energy and increases driver reaction window (extending TTC before conflict zones).',
    complexity: 'Low',
    minCountForMediumHighInfra: 1,
    limitation:
      'Rumble strips require noise-impact check near residential or hospital zones.',
  },
  {
    id: 'wrong_way_restriction',
    match: (ev) =>
      ev.conflictType === 'Wrong-direction movement' ||
      (ev.trajectoryConvergenceDeg !== null && ev.trajectoryConvergenceDeg >= 145),
    issueTitle: 'Opposing / counter-flow movement entering opposing traffic path',
    interventionId: 'restricted_vehicle_movement',
    suggestedIntervention:
      'Restrict unauthorized turn/median gap movements with mountable median barriers, clear one-way signage, and camera enforcement.',
    expectedMechanism:
      'Eliminates head-on trajectory convergence caused by shortcutting across divided approaches.',
    complexity: 'Medium',
    minCountForMediumHighInfra: 2,
    limitation:
      'Ensure emergency vehicle access and nearby legal U-turn capacity before closing median openings.',
  },
];

function scorePriorityLevel(score: number): RiskCategory {
  if (score >= 78) return 'Critical';
  if (score >= 58) return 'High';
  if (score >= 38) return 'Medium';
  return 'Low';
}

/**
 * Deterministic Smart Road Safety Action Engine.
 * Ranks recommendations strictly on observed conflict frequency, severity, affected road users,
 * underlying measurement confidence, and implementation feasibility.
 */
export function generateSmartSafetyRecommendations(params: {
  events: ConflictEvent[];
  fingerprints: ConflictFingerprint[];
  locations: RoadLocation[];
}): ActionEngineRecommendation[] {
  const nonFalse = params.events.filter((e) => e.validationStatus !== 'False positive');
  if (nonFalse.length === 0) return [];

  const locMap = new Map(params.locations.map((l) => [l.id, l]));
  const eventsByLoc = new Map<string, ConflictEvent[]>();
  for (const ev of nonFalse) {
    const list = eventsByLoc.get(ev.locationId) ?? [];
    list.push(ev);
    eventsByLoc.set(ev.locationId, list);
  }

  const recommendations: ActionEngineRecommendation[] = [];

  for (const [locId, locEvents] of eventsByLoc.entries()) {
    const loc = locMap.get(locId);
    const locName = loc?.name || locId;
    const locFps = params.fingerprints.filter((fp) => fp.locationId === locId);

    for (const rule of ACTION_RULES) {
      const matched = locEvents.filter(rule.match);
      if (matched.length === 0) continue;

      const maxRisk = Math.max(...matched.map((e) => e.riskScore));
      const avgConf =
        matched.reduce((s, e) => s + e.detectionConfidence, 0) / matched.length;
      const ttcVals = matched
        .map((e) => e.estimatedTtcSec)
        .filter((v): v is number => v !== null && Number.isFinite(v));
      const petVals = matched
        .map((e) => e.estimatedPetSec)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      const avgTtc =
        ttcVals.length > 0
          ? Number((ttcVals.reduce((s, v) => s + v, 0) / ttcVals.length).toFixed(2))
          : null;
      const avgPet =
        petVals.length > 0
          ? Number((petVals.reduce((s, v) => s + v, 0) / petVals.length).toFixed(2))
          : null;

      const users = Array.from(new Set(matched.flatMap((e) => e.roadUsers)));
      const timestamps = Array.from(
        new Set(matched.map((e) => Number(e.timestampSec.toFixed(2))))
      ).sort((a, b) => a - b);

      // Guard against recommending higher-complexity civil works on weak single-event evidence
      const sufficientForInfra = matched.length >= rule.minCountForMediumHighInfra;
      const effectiveComplexity: 'Low' | 'Medium' | 'High' = sufficientForInfra
        ? rule.complexity
        : 'Low';
      const suggestedText = sufficientForInfra
        ? rule.suggestedIntervention
        : `Preliminary monitoring & low-cost visibility upgrade: add advance warning signage / high-contrast markings first before committing to capital civil changes (${matched.length} event observed so far).`;

      const evidenceSufficiency: ActionEngineRecommendation['evidenceSufficiency'] =
        matched.length >= 3 && avgConf >= 0.65
          ? 'Strong'
          : matched.length >= 2 || maxRisk >= 75
            ? 'Moderate'
            : 'Preliminary';

      // Transparent multi-factor ranking
      const freqPts = Math.min(30, matched.length * 9);
      const sevPts = Math.round(maxRisk * 0.35);
      const userPts = users.includes('person') ? 15 : users.length >= 2 ? 10 : 5;
      const confPts = Math.round(avgConf * 12);
      const feasPts = effectiveComplexity === 'Low' ? 8 : effectiveComplexity === 'Medium' ? 4 : 1;
      const priorityScore = Math.max(10, Math.min(100, freqPts + sevPts + userPts + confPts + feasPts));

      const linkedFp = locFps.find((fp) =>
        matched.some((e) => fp.linkedEventIds.includes(e.id))
      );

      const ttcStr = avgTtc !== null ? `, mean TTC ${avgTtc}s` : '';
      const petStr = avgPet !== null ? `, mean PET ${avgPet}s` : '';
      const hasUncal = matched.some((e) => e.measurementQuality === 'uncalibrated_pixel');

      recommendations.push({
        id: `ACT-${locId}-${rule.id}`.replace(/[^a-zA-Z0-9_-]/g, '_'),
        locationId: locId,
        locationName: locName,
        fingerprintId: linkedFp?.id,
        identifiedIssue: rule.issueTitle,
        supportingEvidence: `${matched.length} observed ${matched[0].conflictType} interaction(s) at ${locName} involving ${users.join(', ')} (peak provisional risk ${maxRisk}/100${ttcStr}${petStr}, confidence ${Math.round(avgConf * 100)}%).`,
        relevantTimestampsSec: timestamps.slice(0, 8),
        linkedIncidentIds: matched.map((e) => e.id),
        involvedRoadUsers: users,
        riskIndicators: {
          observedCount: matched.length,
          maxRiskScore: maxRisk,
          avgTtcSec: avgTtc,
          avgPetSec: avgPet,
          measurementConfidence: Number(avgConf.toFixed(2)),
        },
        suggestedIntervention: suggestedText,
        interventionId: rule.interventionId,
        expectedMechanism: rule.expectedMechanism,
        implementationComplexity: effectiveComplexity,
        priorityLevel: scorePriorityLevel(priorityScore),
        priorityScore,
        evidenceSufficiency,
        limitations: [
          rule.limitation,
          ...(hasUncal
            ? ['Camera was uncalibrated in part of this evidence set; physical meter distances are not confirmed.']
            : []),
          'Priority rank reflects observed footage evidence and heuristic feasibility, not a cost-benefit civil tender study.',
        ],
      });
    }
  }

  return recommendations.sort((a, b) => b.priorityScore - a.priorityScore);
}
