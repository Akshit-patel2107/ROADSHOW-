import type {
  Conflict3DPriorityTier,
  Conflict3DPoint,
  ConflictEvent,
  ConflictFingerprint,
  CvTrackRecord,
  DigitalTwinInterventionId,
  DigitalTwinTrajectoryPath,
  Road3DPhotoReference,
  Road3DReconstructionInputType,
  Road3DReconstructionReliability,
  Road3DSceneSpec,
  RoadJunctionTopology,
  RoadLayoutElement,
  VideoRecord,
} from '../types/roadshadow';
import { resolveNormalizedEventPoint } from './spatialHeatmap';

export const CONFLICT_PRIORITY_META: Record<
  Conflict3DPriorityTier,
  {
    colorHex: string;
    label: Conflict3DPoint['priorityLabel'];
    badgeText: string;
  }
> = {
  high: {
    colorHex: '#C65346',
    label: 'High-priority candidate requiring review',
    badgeText: 'High Priority Review',
  },
  medium: {
    colorHex: '#E9B94D',
    label: 'Medium-priority candidate requiring review',
    badgeText: 'Medium Priority Review',
  },
  informational: {
    colorHex: '#398B78',
    label: 'Informational interaction',
    badgeText: 'Informational',
  },
  uncertain: {
    colorHex: '#7C8B85',
    label: 'Uncertain or insufficient evidence',
    badgeText: 'Uncertain Evidence',
  },
};

export interface StructuralPhotoMetrics {
  meanBrightness: number;
  edgeDensity: number;
  horizontalBandScore: number;
  verticalBandScore: number;
  asphaltCoveragePct: number;
  detectedTopologyHint: RoadJunctionTopology;
  estimatedOrientationDeg: number;
}

/**
 * Pure structural visual analyzer over RGBA pixel bytes (bottom 65% road-surface ROI).
 * Works deterministically in both Browser Canvas ImageData and Node tests.
 */
export function analyzeRoadPhotoPixels(
  rgba: Uint8ClampedArray | number[],
  width: number,
  height: number
): StructuralPhotoMetrics {
  if (width < 4 || height < 4 || rgba.length < width * height * 4) {
    return {
      meanBrightness: 0.5,
      edgeDensity: 0.1,
      horizontalBandScore: 0.35,
      verticalBandScore: 0.35,
      asphaltCoveragePct: 35,
      detectedTopologyHint: '4_arm_intersection',
      estimatedOrientationDeg: 0,
    };
  }

  let lumSum = 0;
  let asphaltCount = 0;
  let roadPixels = 0;
  let hEdgeSum = 0;
  let vEdgeSum = 0;

  const yStart = Math.floor(height * 0.32);

  for (let y = yStart; y < height - 1; y += 2) {
    for (let x = 1; x < width - 1; x += 2) {
      const idx = (y * width + x) * 4;
      const r = rgba[idx];
      const g = rgba[idx + 1];
      const b = rgba[idx + 2];
      const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
      lumSum += lum;
      roadPixels += 1;

      // Low saturation grey/dark road surface heuristic
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const chroma = (maxC - minC) / 255;
      if (chroma < 0.18 && lum >= 0.12 && lum <= 0.62) {
        asphaltCount += 1;
      }

      const rightIdx = (y * width + (x + 1)) * 4;
      const downIdx = ((y + 1) * width + x) * 4;
      const lumRight =
        (0.299 * rgba[rightIdx] + 0.587 * rgba[rightIdx + 1] + 0.114 * rgba[rightIdx + 2]) / 255;
      const lumDown =
        (0.299 * rgba[downIdx] + 0.587 * rgba[downIdx + 1] + 0.114 * rgba[downIdx + 2]) / 255;

      vEdgeSum += Math.abs(lumRight - lum);
      hEdgeSum += Math.abs(lumDown - lum);
    }
  }

  const denom = Math.max(1, roadPixels);
  const meanBrightness = Number((lumSum / denom).toFixed(3));
  const asphaltCoveragePct = Number(((asphaltCount / denom) * 100).toFixed(1));
  const hBand = Number((hEdgeSum / denom).toFixed(4));
  const vBand = Number((vEdgeSum / denom).toFixed(4));
  const edgeDensity = Number(((hBand + vBand) * 2.5).toFixed(3));

  const ratio = vBand / Math.max(0.0001, hBand);
  let detectedTopologyHint: RoadJunctionTopology = '4_arm_intersection';
  let estimatedOrientationDeg = 0;

  if (ratio > 1.38) {
    detectedTopologyHint = '2_way_corridor';
    estimatedOrientationDeg = 0;
  } else if (ratio < 0.72) {
    detectedTopologyHint = '2_way_corridor';
    estimatedOrientationDeg = 90;
  } else if (asphaltCoveragePct > 42 && edgeDensity > 0.18) {
    detectedTopologyHint = '4_arm_intersection';
    estimatedOrientationDeg = 12;
  } else {
    detectedTopologyHint = '3_arm_t';
    estimatedOrientationDeg = 0;
  }

  return {
    meanBrightness,
    edgeDensity,
    horizontalBandScore: hBand,
    verticalBandScore: vBand,
    asphaltCoveragePct,
    detectedTopologyHint,
    estimatedOrientationDeg,
  };
}

/**
 * Derive default structural layout overlays (lanes, crosswalks) for a road topology.
 */
export function buildDefaultRoadElements(
  topology: RoadJunctionTopology,
  hasPedestrianCrossings = true
): RoadLayoutElement[] {
  const elements: RoadLayoutElement[] = [
    {
      id: 'el_lane_ns',
      kind: 'lane_line',
      label: 'Primary Corridor Centerline',
      x1: 0.5,
      y1: 0.04,
      x2: 0.5,
      y2: 0.96,
    },
  ];

  if (topology === '4_arm_intersection' || topology === '3_arm_t') {
    elements.push({
      id: 'el_lane_ew',
      kind: 'lane_line',
      label: 'Cross-Street Centerline',
      x1: topology === '3_arm_t' ? 0.5 : 0.04,
      y1: 0.5,
      x2: 0.96,
      y2: 0.5,
    });
  }

  if (topology === 'merge_ramp') {
    elements.push({
      id: 'el_merge_taper',
      kind: 'turning_channelizer',
      label: 'Merge Approach Taper',
      x1: 0.18,
      y1: 0.85,
      x2: 0.48,
      y2: 0.56,
    });
  }

  if (hasPedestrianCrossings) {
    elements.push(
      {
        id: 'el_xwalk_north',
        kind: 'crosswalk',
        label: 'North Approach Crosswalk',
        x1: 0.36,
        y1: 0.31,
        x2: 0.64,
        y2: 0.31,
        widthNorm: 0.06,
      },
      {
        id: 'el_xwalk_south',
        kind: 'crosswalk',
        label: 'South Approach Crosswalk',
        x1: 0.36,
        y1: 0.69,
        x2: 0.64,
        y2: 0.69,
        widthNorm: 0.06,
      }
    );
  }

  return elements;
}

export function createDefaultRoad3DSceneSpec(params: {
  projectId: string;
  ownerId: string;
  locationId?: string;
  video?: VideoRecord;
  inputType?: Road3DReconstructionInputType;
  referencePhotos?: Road3DPhotoReference[];
}): Road3DSceneSpec {
  const now = new Date().toISOString();
  const photos = params.referencePhotos ?? [];
  const primaryPhoto = photos[0];
  const hasCalibratedHomography = Boolean(
    params.video?.calibration?.valid && params.video?.calibration?.mode === 'calibrated'
  );

  const topology: RoadJunctionTopology =
    primaryPhoto?.extractedMetrics?.detectedTopologyHint ??
    (params.video?.roadType?.toLowerCase().includes('highway')
      ? '2_way_corridor'
      : params.video?.roadType?.toLowerCase().includes('merge')
      ? 'merge_ramp'
      : '4_arm_intersection');

  const inputType: Road3DReconstructionInputType =
    params.inputType ?? (params.video ? 'traffic_video' : photos.length > 1 ? 'multi_photo' : 'single_photo');

  const reliability: Road3DReconstructionReliability = hasCalibratedHomography
    ? 'calibrated_metric'
    : 'approximate_visual_uncalibrated';

  const uncertaintyNote = hasCalibratedHomography
    ? 'Calibrated ground-plane homography detected on source video. Scene dimensions reflect calibration scale.'
    : 'Approximate visual reconstruction — uncalibrated perspective. Real-world distances and lane widths cannot be guaranteed from monocular video or single photographs without ground-plane calibration.';

  return {
    id: `scene3d_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    projectId: params.projectId,
    locationId: params.locationId ?? params.video?.locationId,
    videoId: params.video?.id,
    ownerId: params.ownerId,
    title: params.video
      ? `3D Conflict Scene · ${params.video.title}`
      : primaryPhoto
      ? `3D Reconstruction · ${primaryPhoto.label}`
      : '3D Road Safety Scene',
    inputType,
    reliability,
    topology,
    orientationDeg: primaryPhoto?.extractedMetrics?.estimatedOrientationDeg ?? 0,
    laneCountPrimary: 2,
    laneCountCross: topology === '2_way_corridor' ? 0 : 2,
    sceneWidthM: 36,
    sceneLengthM: 36,
    hasSidewalks: true,
    hasPedestrianCrossings: true,
    referencePhotos: photos,
    elements: buildDefaultRoadElements(topology, true),
    uncertaintyNote,
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * Convert normalized [0..1] image-space coordinate (or calibrated world_m) to 3D plane (x, y, z) in scene metres.
 */
export function projectPointToRoadPlane3D(
  xNorm: number,
  yNorm: number,
  scene: Pick<Road3DSceneSpec, 'sceneWidthM' | 'sceneLengthM'>,
  worldMeters?: [number, number] | null
): [number, number, number] {
  if (
    worldMeters &&
    Array.isArray(worldMeters) &&
    worldMeters.length === 2 &&
    Number.isFinite(worldMeters[0]) &&
    Number.isFinite(worldMeters[1])
  ) {
    // Clamp calibrated offsets within visible stage bounds while keeping proportions
    const wx = Math.max(-scene.sceneWidthM * 0.48, Math.min(scene.sceneWidthM * 0.48, worldMeters[0]));
    const wz = Math.max(-scene.sceneLengthM * 0.48, Math.min(scene.sceneLengthM * 0.48, worldMeters[1]));
    return [Number(wx.toFixed(2)), 0.15, Number(wz.toFixed(2))];
  }

  const clampedX = Math.max(0.02, Math.min(0.98, xNorm));
  const clampedY = Math.max(0.02, Math.min(0.98, yNorm));
  const x3d = (clampedX - 0.5) * scene.sceneWidthM * 0.9;
  const z3d = (clampedY - 0.5) * scene.sceneLengthM * 0.9;
  return [Number(x3d.toFixed(2)), 0.15, Number(z3d.toFixed(2))];
}

export function classifyConflictPriorityTier(event: ConflictEvent): Conflict3DPriorityTier {
  if (
    event.validationStatus === 'Uncertain' ||
    event.detectionConfidence < 0.45 ||
    event.measurementQuality === 'partial_occlusion'
  ) {
    return 'uncertain';
  }
  if (
    event.riskCategory === 'Critical' ||
    event.riskCategory === 'High' ||
    event.riskScore >= 70
  ) {
    return 'high';
  }
  if (event.riskCategory === 'Medium' || event.riskScore >= 45) {
    return 'medium';
  }
  return 'informational';
}

/**
 * Build interactive #CF-001 ... #CF-NNN 3D points strictly from stored real ConflictEvent records.
 */
export function buildConflict3DPoints(
  events: ConflictEvent[],
  videos: VideoRecord[],
  scene: Pick<Road3DSceneSpec, 'sceneWidthM' | 'sceneLengthM'>,
  fingerprints: ConflictFingerprint[] = [],
  options: { includeFalsePositives?: boolean } = {}
): Conflict3DPoint[] {
  const videoMap = new Map(videos.map((v) => [v.id, v]));
  const eventToFingerprint = new Map<string, string>();
  for (const fp of fingerprints) {
    for (const evId of fp.linkedEventIds) {
      eventToFingerprint.set(evId, fp.id);
    }
  }

  const filtered = events
    .filter((ev) => options.includeFalsePositives || ev.validationStatus !== 'False positive')
    .slice()
    .sort((a, b) => a.timestampSec - b.timestampSec);

  return filtered.map((ev, index) => {
    const code = `#CF-${String(index + 1).padStart(3, '0')}`;
    const posNorm = resolveNormalizedEventPoint(ev, videoMap);
    const useWorld = ev.measurementQuality === 'calibrated' ? ev.locationWorldM : null;
    const position3D = projectPointToRoadPlane3D(posNorm[0], posNorm[1], scene, useWorld);
    const tier = classifyConflictPriorityTier(ev);
    const meta = CONFLICT_PRIORITY_META[tier];

    return {
      conflictCode: code,
      eventId: ev.id,
      videoId: ev.videoId,
      locationId: ev.locationId,
      fingerprintId: eventToFingerprint.get(ev.id),
      timestampSec: ev.timestampSec,
      occurredAt: ev.occurredAt,
      conflictType: ev.conflictType,
      roadUsers: ev.roadUsers,
      movementPattern: ev.movementDirection || ev.conflictType,
      position3D,
      positionNorm: posNorm,
      priorityTier: tier,
      priorityLabel: meta.label,
      ttcSec: ev.estimatedTtcSec,
      petSec: ev.estimatedPetSec ?? null,
      durationSec: ev.durationSec ?? 1.2,
      detectionConfidence: ev.detectionConfidence,
      involvedTrackIds: ev.involvedTrackIds,
      validationStatus: ev.validationStatus,
      riskScore: ev.riskScore,
      evidenceSummary: ev.evidenceSummary,
      evidenceScreenshotUrl: ev.evidenceScreenshotUrl,
      isApproximateSpatial: ev.measurementQuality !== 'calibrated',
    };
  });
}

export interface RoadUser3DActor {
  trackId: string;
  objectClass: string;
  position3D: [number, number, number];
  headingRad: number;
  isInvolvedInConflict: boolean;
}

/**
 * Interpolate real CV tracks at timestamp `currentTimeSec` for synchronised video <-> 3D playback.
 */
export function interpolateRoadUsersAtTime(
  tracks: CvTrackRecord[],
  conflictEvents: ConflictEvent[],
  currentTimeSec: number,
  scene: Pick<Road3DSceneSpec, 'sceneWidthM' | 'sceneLengthM'>,
  maxActors = 28
): RoadUser3DActor[] {
  if (!tracks.length) return [];
  const involvedIds = new Set(conflictEvents.flatMap((e) => e.involvedTrackIds || []));
  const actors: RoadUser3DActor[] = [];

  for (const trk of tracks) {
    const pts = trk.trajectory;
    if (!pts || pts.length === 0) continue;

    const tStart = pts[0].t;
    const tEnd = pts[pts.length - 1].t;
    // Active window +- 1.5s around track span when scrubbing video
    if (currentTimeSec < tStart - 0.8 || currentTimeSec > tEnd + 0.8) {
      continue;
    }

    let chosen = pts[0];
    let nextPt = pts[Math.min(1, pts.length - 1)];
    for (let i = 0; i < pts.length - 1; i += 1) {
      if (pts[i].t <= currentTimeSec && pts[i + 1].t >= currentTimeSec) {
        const span = Math.max(0.001, pts[i + 1].t - pts[i].t);
        const alpha = (currentTimeSec - pts[i].t) / span;
        const ix = pts[i].x + (pts[i + 1].x - pts[i].x) * alpha;
        const iy = pts[i].y + (pts[i + 1].y - pts[i].y) * alpha;
        chosen = { ...pts[i], x: ix, y: iy };
        nextPt = pts[i + 1];
        break;
      }
      if (currentTimeSec > pts[pts.length - 1].t) {
        chosen = pts[pts.length - 1];
        nextPt = pts[pts.length - 1];
      }
    }

    const worldM =
      typeof chosen.world_x_m === 'number' && typeof chosen.world_y_m === 'number'
        ? ([chosen.world_x_m, chosen.world_y_m] as [number, number])
        : null;
    const pos = projectPointToRoadPlane3D(chosen.x, chosen.y, scene, worldM);
    const dx = nextPt.x - chosen.x;
    const dz = nextPt.y - chosen.y;
    const headingRad = Math.abs(dx) + Math.abs(dz) > 0.0005 ? Math.atan2(dx, dz) : 0;

    actors.push({
      trackId: trk.id,
      objectClass: trk.class,
      position3D: [pos[0], 0.3, pos[2]],
      headingRad,
      isInvolvedInConflict: involvedIds.has(trk.id),
    });
    if (actors.length >= maxActors) break;
  }

  return actors;
}

/**
 * Compute simulated proposed trajectory paths in Before-and-After Safety Simulator
 * based on user-edited road layout elements and selected interventions.
 * Output is strictly labelled SIMULATED.
 */
export function buildSimulatedProposedTrajectories(
  baselinePaths: DigitalTwinTrajectoryPath[],
  customElements: RoadLayoutElement[],
  interventions: DigitalTwinInterventionId[]
): DigitalTwinTrajectoryPath[] {
  const hasChannelizer =
    interventions.includes('lane_separation') ||
    customElements.some((el) => el.kind === 'turning_channelizer' || el.kind === 'lane_divider');
  const hasCrosswalkShift =
    interventions.includes('pedestrian_crossing_relocation') ||
    interventions.includes('dedicated_pedestrian_crossing') ||
    customElements.some((el) => el.kind === 'crosswalk' && el.isProposed);

  return baselinePaths.map((path) => {
    const isPed = path.objectClass === 'person';
    const isTwoWheeler =
      path.objectClass === 'motorcycle' ||
      path.objectClass === 'scooter' ||
      path.objectClass === 'bicycle';

    const shiftedPoints = path.pointsNorm.map((pt, idx) => {
      let x = pt.x;
      let y = pt.y;
      if (isPed && hasCrosswalkShift) {
        // Set pedestrian crossing paths outward from intersection sweep core
        const dy = pt.y - 0.5;
        y = Math.max(0.05, Math.min(0.95, 0.5 + dy * 1.18));
      } else if (!isPed && hasChannelizer) {
        // Channelize vehicle trajectories smoothly toward lane centres
        const edgePull = isTwoWheeler ? 0.04 : -0.025;
        const progress = path.pointsNorm.length > 1 ? idx / (path.pointsNorm.length - 1) : 0.5;
        x = Math.max(0.04, Math.min(0.96, x + Math.sin(progress * Math.PI) * edgePull));
      }
      return { x: Number(x.toFixed(4)), y: Number(y.toFixed(4)), t: pt.t };
    });

    return {
      ...path,
      pointsNorm: shiftedPoints,
    };
  });
}
