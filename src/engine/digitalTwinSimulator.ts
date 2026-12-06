import type {
  ConflictEvent,
  CvTrackRecord,
  DigitalTwinComparisonResult,
  DigitalTwinInterventionId,
  DigitalTwinInterventionSpec,
  DigitalTwinScenarioAssumptions,
  DigitalTwinTrajectoryPath,
  RoadLocation,
  VideoAnalysisRecord,
  VideoRecord,
} from '../types/roadshadow';
import { buildSpatialHotspots } from './spatialHeatmap';

export const DIGITAL_TWIN_INTERVENTIONS: DigitalTwinInterventionSpec[] = [
  {
    id: 'pedestrian_crossing_relocation',
    label: 'Pedestrian Crossing Relocation',
    category: 'Pedestrian Infrastructure',
    summary:
      'Set crosswalk back away from turning sweep radius to eliminate vehicle blind-spot conflicts.',
    targetConflictTypes: ['Pedestrian versus vehicle', 'Crossing conflict'],
    complexity: 'Low',
    defaultPriority: 'High',
    separationBoostFactor: 0.16,
    ttcImprovementFactor: 0.14,
    petImprovementFactor: 0.18,
    exposureReductionFactor: 0.16,
    affectedUsers: ['person', 'car', 'motorcycle'],
    engineeringCaveat:
      'Increases pedestrian walk distance slightly; requires curb-ramp alignment.',
  },
  {
    id: 'dedicated_pedestrian_crossing',
    label: 'Dedicated Pedestrian Crossing & Refuge',
    category: 'Pedestrian Infrastructure',
    summary:
      'Add high-visibility raised crosswalk with central refuge island and protective bollards.',
    targetConflictTypes: ['Pedestrian versus vehicle'],
    complexity: 'Medium',
    defaultPriority: 'High',
    separationBoostFactor: 0.22,
    ttcImprovementFactor: 0.18,
    petImprovementFactor: 0.25,
    exposureReductionFactor: 0.22,
    affectedUsers: ['person', 'car', 'bus', 'truck'],
    engineeringCaveat:
      'Requires minimum roadway width audit for 1.8m median refuge island.',
  },
  {
    id: 'lane_separation',
    label: 'Physical Lane Separation',
    category: 'Lane & Geometry',
    summary:
      'Install mountable channelization curbs and solid lane dividers separating turning and through streams.',
    targetConflictTypes: [
      'Crossing conflict',
      'Vehicle intersection conflict',
      'Unsafe merging',
    ],
    complexity: 'Medium',
    defaultPriority: 'High',
    separationBoostFactor: 0.18,
    ttcImprovementFactor: 0.16,
    petImprovementFactor: 0.14,
    exposureReductionFactor: 0.19,
    affectedUsers: ['car', 'bus', 'truck', 'motorcycle'],
    engineeringCaveat:
      'Check sweeping path clearance for buses and heavy trucks before fixing curbs.',
  },
  {
    id: 'speed_calming',
    label: 'Speed Calming & Gateway Treatment',
    category: 'Speed & Enforcement',
    summary:
      'Add sinusoidal speed tables, optical narrowing strips, and approach rumble markings.',
    targetConflictTypes: [
      'Sudden braking',
      'Pedestrian versus vehicle',
      'Crossing conflict',
    ],
    complexity: 'Low',
    defaultPriority: 'High',
    separationBoostFactor: 0.12,
    ttcImprovementFactor: 0.26,
    petImprovementFactor: 0.16,
    exposureReductionFactor: 0.17,
    affectedUsers: ['car', 'motorcycle', 'person'],
    engineeringCaveat:
      'Lower approach speed yields more reaction time (higher TTC) with modest delay.',
  },
  {
    id: 'modified_signal_timing',
    label: 'Modified Signal Timing & All-Red Buffer',
    category: 'Signal Control',
    summary:
      'Introduce protected turning phase, +2s all-red clearance, and leading pedestrian interval.',
    targetConflictTypes: [
      'Crossing conflict',
      'Motorcycle versus turning car',
      'Vehicle intersection conflict',
      'Pedestrian versus vehicle',
    ],
    complexity: 'Low',
    defaultPriority: 'High',
    separationBoostFactor: 0.14,
    ttcImprovementFactor: 0.21,
    petImprovementFactor: 0.28,
    exposureReductionFactor: 0.23,
    affectedUsers: ['car', 'motorcycle', 'person', 'bus'],
    engineeringCaveat:
      'May increase off-peak per-cycle wait time (+4s to +7s) for minor approaches.',
  },
  {
    id: 'dedicated_two_wheeler_zone',
    label: 'Dedicated Two-Wheeler Movement Zone',
    category: 'Lane & Geometry',
    summary:
      'Paint protected motorcycle/bicycle pocket lane and advance stop box ahead of heavy vehicles.',
    targetConflictTypes: ['Motorcycle versus turning car', 'Unsafe merging'],
    complexity: 'Low',
    defaultPriority: 'Medium',
    separationBoostFactor: 0.15,
    ttcImprovementFactor: 0.15,
    petImprovementFactor: 0.15,
    exposureReductionFactor: 0.16,
    affectedUsers: ['motorcycle', 'bicycle', 'car', 'truck'],
    engineeringCaveat:
      'Requires enforcement against encroachment by four-wheelers during peak queues.',
  },
  {
    id: 'improved_merging_geometry',
    label: 'Improved Merging Geometry & Taper',
    category: 'Lane & Geometry',
    summary:
      'Lengthen acceleration taper with flexible delineators and clear sight-line chevron hatching.',
    targetConflictTypes: ['Unsafe merging', 'Sudden braking'],
    complexity: 'Medium',
    defaultPriority: 'Medium',
    separationBoostFactor: 0.17,
    ttcImprovementFactor: 0.19,
    petImprovementFactor: 0.14,
    exposureReductionFactor: 0.18,
    affectedUsers: ['car', 'truck', 'bus', 'motorcycle'],
    engineeringCaveat:
      'Requires shoulder or verge width availability along the merging leg.',
  },
  {
    id: 'restricted_vehicle_movement',
    label: 'Restricted Vehicle Movement / Turn Ban',
    category: 'Speed & Enforcement',
    summary:
      'Close informal median gaps and restrict conflicting cross-movements or heavy turns at peak hours.',
    targetConflictTypes: ['Wrong-direction movement', 'Crossing conflict'],
    complexity: 'Medium',
    defaultPriority: 'Medium',
    separationBoostFactor: 0.21,
    ttcImprovementFactor: 0.20,
    petImprovementFactor: 0.22,
    exposureReductionFactor: 0.22,
    affectedUsers: ['car', 'motorcycle', 'truck'],
    engineeringCaveat:
      'Reroutes prohibited movements to downstream U-turns; audit diversion impact.',
  },
];

export const DEFAULT_DIGITAL_TWIN_ASSUMPTIONS: DigitalTwinScenarioAssumptions = {
  speedCalmingReductionPct: 20,
  crossingSetbackMeters: 5,
  signalProtectionSplitSec: 8,
  restrictHeavyTurnZones: false,
};

export function extractDigitalTwinTrajectories(
  tracks: CvTrackRecord[],
  events: ConflictEvent[],
  maxTracks = 24
): DigitalTwinTrajectoryPath[] {
  const involvedIds = new Set(events.flatMap((e) => e.involvedTrackIds || []));
  return tracks
    .slice()
    .sort((a, b) => {
      const aHit = involvedIds.has(a.id) ? 1 : 0;
      const bHit = involvedIds.has(b.id) ? 1 : 0;
      if (aHit !== bHit) return bHit - aHit;
      return b.trajectory.length - a.trajectory.length;
    })
    .slice(0, maxTracks)
    .map((trk) => {
      const stride = Math.max(1, Math.floor(trk.trajectory.length / 20));
      const sampled = trk.trajectory.filter((_, idx) => idx % stride === 0 || idx === trk.trajectory.length - 1);
      return {
        trackId: trk.id,
        objectClass: trk.class,
        isInvolvedInConflict: involvedIds.has(trk.id),
        pointsNorm: sampled.map((p) => ({
          x: Math.max(0.02, Math.min(0.98, p.x)),
          y: Math.max(0.02, Math.min(0.98, p.y)),
          t: p.t,
        })),
      };
    });
}

function meanOrNull(nums: Array<number | null | undefined>): number | null {
  const valid = nums.filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
  if (valid.length === 0) return null;
  return Number((valid.reduce((s, v) => s + v, 0) / valid.length).toFixed(2));
}

/**
 * Run transparent geometric & scenario-based Digital Twin comparison between
 * observed baseline and proposed intervention layout.
 * Never fabricates proven real-world accident reduction percentages.
 */
export function runDigitalTwinScenario(params: {
  location: RoadLocation;
  events: ConflictEvent[];
  videos: VideoRecord[];
  analysis?: VideoAnalysisRecord | null;
  selectedInterventions: DigitalTwinInterventionId[];
  assumptions?: Partial<DigitalTwinScenarioAssumptions>;
}): DigitalTwinComparisonResult {
  const assumptions: DigitalTwinScenarioAssumptions = {
    ...DEFAULT_DIGITAL_TWIN_ASSUMPTIONS,
    ...params.assumptions,
  };
  const nonFalse = params.events.filter((e) => e.validationStatus !== 'False positive');
  const hotspots = buildSpatialHotspots(nonFalse, params.videos);

  const isCalibrated =
    params.analysis?.calibration?.mode === 'calibrated' ||
    nonFalse.some((e) => e.measurementQuality === 'calibrated');
  const geometryMode: DigitalTwinComparisonResult['geometryMode'] = isCalibrated
    ? 'calibrated_ground_plane'
    : 'simplified_schematic';

  const baselineExposure =
    nonFalse.length > 0
      ? Math.round(nonFalse.reduce((s, e) => s + e.riskScore, 0) / nonFalse.length)
      : 0;
  const baselineSepM = meanOrNull(nonFalse.map((e) => e.estimatedMinSeparationMeters));
  const baselineSepPx = meanOrNull(nonFalse.map((e) => e.estimatedMinSeparationPx));
  const baselineTtc = meanOrNull(nonFalse.map((e) => e.estimatedTtcSec));
  const baselinePet = meanOrNull(nonFalse.map((e) => e.estimatedPetSec));
  const pedCount = nonFalse.filter(
    (e) => e.roadUsers.includes('person') || e.conflictType === 'Pedestrian versus vehicle'
  ).length;

  const chosenSpecs = params.selectedInterventions
    .map((id) => DIGITAL_TWIN_INTERVENTIONS.find((s) => s.id === id))
    .filter((s): s is DigitalTwinInterventionSpec => Boolean(s));

  // Diminishing-returns combination weighted by how strongly each intervention targets observed conflicts
  let remainingExposureRatio = 1.0;
  let separationGainRatio = 0.0;
  let ttcGainRatio = 0.0;
  let petGainRatio = 0.0;
  let pedExposureRemainingRatio = 1.0;

  for (const spec of chosenSpecs) {
    const matchCount = nonFalse.filter((e) =>
      spec.targetConflictTypes.includes(e.conflictType)
    ).length;
    const relevance =
      nonFalse.length > 0 ? 0.45 + 0.55 * (matchCount / nonFalse.length) : 0.6;

    // Parameter scaling from interactive sliders
    let paramScale = 1.0;
    if (spec.id === 'speed_calming') {
      paramScale = Math.max(0.5, Math.min(1.5, assumptions.speedCalmingReductionPct / 20));
    } else if (spec.id === 'pedestrian_crossing_relocation') {
      paramScale = Math.max(0.6, Math.min(1.5, assumptions.crossingSetbackMeters / 5));
    } else if (spec.id === 'modified_signal_timing') {
      paramScale = Math.max(0.6, Math.min(1.5, assumptions.signalProtectionSplitSec / 8));
    } else if (spec.id === 'restricted_vehicle_movement' && assumptions.restrictHeavyTurnZones) {
      paramScale = 1.2;
    }

    const effExp = Math.min(0.45, spec.exposureReductionFactor * relevance * paramScale);
    remainingExposureRatio *= 1 - effExp;
    separationGainRatio += spec.separationBoostFactor * relevance * paramScale * 0.7;
    ttcGainRatio += spec.ttcImprovementFactor * relevance * paramScale * 0.7;
    petGainRatio += spec.petImprovementFactor * relevance * paramScale * 0.7;

    if (spec.affectedUsers.includes('person')) {
      pedExposureRemainingRatio *= 1 - Math.min(0.5, spec.exposureReductionFactor * 1.15);
    }
  }

  // Cap modelled gains to stay conservative and physically realistic
  remainingExposureRatio = Math.max(0.32, remainingExposureRatio);
  separationGainRatio = Math.min(0.65, separationGainRatio);
  ttcGainRatio = Math.min(0.65, ttcGainRatio);
  petGainRatio = Math.min(0.75, petGainRatio);
  pedExposureRemainingRatio = Math.max(0.28, pedExposureRemainingRatio);

  const proposedExposure = Math.round(baselineExposure * remainingExposureRatio);
  const proposedSepM =
    baselineSepM !== null
      ? Number((baselineSepM * (1 + separationGainRatio)).toFixed(2))
      : null;
  const proposedSepPx =
    baselineSepPx !== null
      ? Number((baselineSepPx * (1 + separationGainRatio)).toFixed(1))
      : null;
  const proposedTtc =
    baselineTtc !== null
      ? Number((baselineTtc * (1 + ttcGainRatio)).toFixed(2))
      : null;
  const proposedPet =
    baselinePet !== null
      ? Number((baselinePet * (1 + petGainRatio)).toFixed(2))
      : null;

  const modifiedHotspots = hotspots.map((h) => {
    const matched = chosenSpecs.filter(
      (s) =>
        s.targetConflictTypes.includes(h.dominantType) ||
        (h.isPedestrianHotspot && s.affectedUsers.includes('person'))
    );
    const localFactor =
      matched.length === 0
        ? chosenSpecs.length > 0
          ? 0.92
          : 1.0
        : matched.reduce((acc, s) => acc * (1 - s.exposureReductionFactor * 0.75), 1.0);
    return {
      ...h,
      residualRiskScore: Math.round(h.avgRiskScore * Math.max(0.35, localFactor)),
      mitigatedBy: matched.map((m) => m.label),
    };
  });

  const hasHigh = chosenSpecs.some((s) => s.complexity === 'High');
  const hasMedium = chosenSpecs.some((s) => s.complexity === 'Medium');
  const overallComplexity: DigitalTwinComparisonResult['overallComplexity'] = hasHigh
    ? 'High'
    : hasMedium
      ? 'Medium'
      : 'Low';

  const interventionPriority: DigitalTwinComparisonResult['interventionPriority'] =
    baselineExposure >= 75
      ? 'Critical'
      : baselineExposure >= 55
        ? 'High'
        : baselineExposure >= 35
          ? 'Medium'
          : 'Low';

  return {
    locationId: params.location.id,
    locationName: params.location.name,
    geometryMode,
    simulationTypeLabel: 'Geometric & Scenario-Based Simulation',
    selectedInterventions: params.selectedInterventions,
    assumptions,
    baseline: {
      observedConflictCount: nonFalse.length,
      modelledConflictExposureScore: baselineExposure,
      avgMinSeparationMeters: baselineSepM,
      avgMinSeparationPx: baselineSepPx,
      avgTtcSec: baselineTtc,
      avgPetSec: baselinePet,
      hotspotCount: hotspots.length,
      pedestrianConflictCount: pedCount,
    },
    proposed: {
      observedConflictCount: Math.max(
        0,
        Math.round(nonFalse.length * remainingExposureRatio)
      ),
      modelledConflictExposureScore: proposedExposure,
      avgMinSeparationMeters: proposedSepM,
      avgMinSeparationPx: proposedSepPx,
      avgTtcSec: proposedTtc,
      avgPetSec: proposedPet,
      hotspotCount: modifiedHotspots.filter((h) => h.residualRiskScore >= 40).length,
      pedestrianConflictCount: Math.max(
        0,
        Math.round(pedCount * pedExposureRemainingRatio)
      ),
    },
    deltas: {
      conflictExposureDeltaPct: Math.round((remainingExposureRatio - 1) * 100),
      estimatedSeparationGainPct: Math.round(separationGainRatio * 100),
      modelledTtcDeltaSec:
        baselineTtc !== null && proposedTtc !== null
          ? Number((proposedTtc - baselineTtc).toFixed(2))
          : null,
      modelledPetDeltaSec:
        baselinePet !== null && proposedPet !== null
          ? Number((proposedPet - baselinePet).toFixed(2))
          : null,
      pedestrianExposureDeltaPct:
        pedCount > 0 ? Math.round((pedExposureRemainingRatio - 1) * 100) : 0,
    },
    overallComplexity,
    interventionPriority,
    modifiedHotspots,
    assumptionsList: [
      `Scenario applies ${assumptions.speedCalmingReductionPct}% speed-calming sensitivity when Speed Calming is active.`,
      `Crosswalk setback modeled at ${assumptions.crossingSetbackMeters}m when Crossing Relocation is active.`,
      `Protected turning / leading pedestrian phase split modeled at ${assumptions.signalProtectionSplitSec}s when Signal Timing is active.`,
      isCalibrated
        ? 'Spatial separation baselines derived from validated homography road-plane coordinates (meters).'
        : 'Uncalibrated camera mode: baseline separation uses pixel-space geometry shown on a simplified schematic.',
    ],
    limitationsList: [
      'Geometric & scenario-based model only — not a dynamic microscopic car-following simulation (such as VISSIM/SUMO calibration).',
      'Modelled exposure and TTC/PET shifts reflect parametric engineering assumptions and are NOT proven crash-reduction percentages.',
      'Field geometric survey, sight-distance measurement, and municipal utility checks are required before civil construction.',
    ],
  };
}
