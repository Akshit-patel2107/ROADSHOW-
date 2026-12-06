import type {
  ConflictEvent,
  ConflictType,
  CvTrackRecord,
  SpatialHotspotCluster,
  VideoRecord,
} from '../types/roadshadow';

export interface SpatialCell {
  row: number;
  col: number;
  xNorm: number;
  yNorm: number;
  intensity: number;
  eventCount: number;
  maxRiskScore: number;
}

/**
 * Resolve normalized [0..1] conflict point from event locationXy and matching video dimensions.
 */
export function resolveNormalizedEventPoint(
  event: ConflictEvent,
  videoMap: Map<string, VideoRecord>
): [number, number] {
  const video = videoMap.get(event.videoId);
  if (event.locationXy && event.locationXy.length === 2) {
    const [x, y] = event.locationXy;
    if (Number.isFinite(x) && Number.isFinite(y)) {
      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
        return [x, y];
      }
      const w = video?.width && video.width > 0 ? video.width : 1280;
      const h = video?.height && video.height > 0 ? video.height : 720;
      return [
        Math.max(0.02, Math.min(0.98, x / w)),
        Math.max(0.02, Math.min(0.98, y / h)),
      ];
    }
  }
  // Fallback when event came from summary-only path: use track location or deterministic zone hint
  const dir = (event.movementDirection || '').toLowerCase();
  const baseX = dir.includes('east') ? 0.62 : dir.includes('west') ? 0.36 : 0.5;
  const baseY = dir.includes('north') ? 0.38 : dir.includes('south') ? 0.66 : 0.54;
  return [baseX, baseY];
}

function describeNormalizedZone(nx: number, ny: number): string {
  const ns = ny < 0.36 ? 'North' : ny > 0.64 ? 'South' : 'Central';
  const ew = nx < 0.36 ? 'West' : nx > 0.64 ? 'East' : 'Core';
  return `${ns}-${ew} Quadrant`;
}

/**
 * Group real conflict events into observed spatial hotspot clusters.
 * Never claims historical crash history — strictly reports "Observed conflict hotspot".
 */
export function buildSpatialHotspots(
  events: ConflictEvent[],
  videos: VideoRecord[],
  clusterRadiusNorm = 0.14
): SpatialHotspotCluster[] {
  const active = events.filter((e) => e.validationStatus !== 'False positive');
  if (active.length === 0) return [];

  const videoMap = new Map(videos.map((v) => [v.id, v]));
  const items = active.map((ev) => ({
    event: ev,
    point: resolveNormalizedEventPoint(ev, videoMap),
  }));

  const clusters: Array<{
    points: Array<[number, number]>;
    worldPoints: Array<[number, number]>;
    events: ConflictEvent[];
  }> = [];

  for (const item of items) {
    let matchedCluster: (typeof clusters)[number] | null = null;
    let bestDist = Infinity;
    for (const c of clusters) {
      const cx = c.points.reduce((s, p) => s + p[0], 0) / c.points.length;
      const cy = c.points.reduce((s, p) => s + p[1], 0) / c.points.length;
      const d = Math.hypot(item.point[0] - cx, item.point[1] - cy);
      if (d <= clusterRadiusNorm && d < bestDist) {
        bestDist = d;
        matchedCluster = c;
      }
    }
    if (!matchedCluster) {
      matchedCluster = { points: [], worldPoints: [], events: [] };
      clusters.push(matchedCluster);
    }
    matchedCluster.points.push(item.point);
    if (item.event.locationWorldM && item.event.locationWorldM.length === 2) {
      matchedCluster.worldPoints.push(item.event.locationWorldM);
    }
    matchedCluster.events.push(item.event);
  }

  return clusters
    .map((c, idx) => {
      const cx = c.points.reduce((s, p) => s + p[0], 0) / c.points.length;
      const cy = c.points.reduce((s, p) => s + p[1], 0) / c.points.length;
      const maxRiskScore = Math.max(...c.events.map((e) => e.riskScore));
      const avgRiskScore = Math.round(
        c.events.reduce((s, e) => s + e.riskScore, 0) / c.events.length
      );

      const typeCounts = new Map<ConflictType, number>();
      const comboSet = new Set<string>();
      const dirCounts = new Map<string, number>();
      let pedCount = 0;

      for (const ev of c.events) {
        typeCounts.set(ev.conflictType, (typeCounts.get(ev.conflictType) ?? 0) + 1);
        comboSet.add([...ev.roadUsers].sort().join(' + '));
        const d = ev.movementDirection || 'Converging trajectories';
        dirCounts.set(d, (dirCounts.get(d) ?? 0) + 1);
        if (ev.roadUsers.includes('person') || ev.conflictType === 'Pedestrian versus vehicle') {
          pedCount += 1;
        }
      }

      const dominantType =
        Array.from(typeCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ||
        'Vehicle intersection conflict';
      const dominantDirection =
        Array.from(dirCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] ||
        'Converging trajectories';

      const worldCenter: [number, number] | null =
        c.worldPoints.length > 0
          ? [
              Number(
                (
                  c.worldPoints.reduce((s, p) => s + p[0], 0) / c.worldPoints.length
                ).toFixed(2)
              ),
              Number(
                (
                  c.worldPoints.reduce((s, p) => s + p[1], 0) / c.worldPoints.length
                ).toFixed(2)
              ),
            ]
          : null;

      return {
        id: `HSP-${String(idx + 1).padStart(2, '0')}`,
        zoneLabel: `${describeNormalizedZone(cx, cy)}`,
        centerNorm: [Number(cx.toFixed(4)), Number(cy.toFixed(4))] as [number, number],
        centerWorldM: worldCenter,
        radiusNorm: Math.min(0.16, 0.065 + c.events.length * 0.015),
        eventCount: c.events.length,
        maxRiskScore,
        avgRiskScore,
        dominantType,
        roadUserCombos: Array.from(comboSet),
        dominantDirection,
        eventIds: c.events.map((e) => e.id),
        videoIds: Array.from(new Set(c.events.map((e) => e.videoId))),
        isPedestrianHotspot: pedCount > 0,
        classificationLabel: 'Observed conflict hotspot' as const,
      };
    })
    .sort((a, b) => b.eventCount * 20 + b.maxRiskScore - (a.eventCount * 20 + a.maxRiskScore));
}

/**
 * Compute continuous spatial density heatmap grid (rows x cols) from observed conflict points
 * weighted by severity riskScore, plus trajectory flow density.
 */
export function buildSpatialHeatmapGrid(
  events: ConflictEvent[],
  videos: VideoRecord[],
  tracks: CvTrackRecord[] = [],
  rows = 12,
  cols = 16
): SpatialCell[] {
  const active = events.filter((e) => e.validationStatus !== 'False positive');
  const videoMap = new Map(videos.map((v) => [v.id, v]));
  const eventPoints = active.map((ev) => ({
    pt: resolveNormalizedEventPoint(ev, videoMap),
    weight: Math.max(0.3, ev.riskScore / 100),
    risk: ev.riskScore,
  }));

  const trackSamples: Array<[number, number]> = [];
  for (const trk of tracks) {
    const step = Math.max(1, Math.floor(trk.trajectory.length / 8));
    for (let i = 0; i < trk.trajectory.length; i += step) {
      const p = trk.trajectory[i];
      if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
        trackSamples.push([p.x, p.y]);
      }
    }
  }

  const cells: SpatialCell[] = [];
  let maxRaw = 0;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const cx = (c + 0.5) / cols;
      const cy = (r + 0.5) / rows;
      let raw = 0;
      let count = 0;
      let maxRisk = 0;

      for (const ep of eventPoints) {
        const d = Math.hypot(cx - ep.pt[0], cy - ep.pt[1]);
        if (d < 0.16) {
          raw += ep.weight * Math.exp(-(d * d) / (2 * 0.065 * 0.065));
        }
        if (d <= 0.08) {
          count += 1;
          if (ep.risk > maxRisk) maxRisk = ep.risk;
        }
      }

      // Subtle background trajectory occupancy contribution (max 15% of scale)
      let trajHits = 0;
      for (const tp of trackSamples) {
        if (Math.hypot(cx - tp[0], cy - tp[1]) < 0.065) {
          trajHits += 1;
        }
      }
      raw += Math.min(0.18, trajHits * 0.025);

      if (raw > maxRaw) maxRaw = raw;
      cells.push({
        row: r,
        col: c,
        xNorm: cx,
        yNorm: cy,
        intensity: raw,
        eventCount: count,
        maxRiskScore: maxRisk,
      });
    }
  }

  if (maxRaw <= 0) return cells;
  return cells.map((cell) => ({
    ...cell,
    intensity: Number(Math.min(1, cell.intensity / maxRaw).toFixed(3)),
  }));
}
