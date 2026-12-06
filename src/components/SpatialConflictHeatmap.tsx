import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Flame, Navigation, Play, ShieldAlert } from 'lucide-react';
import { buildSpatialHeatmapGrid, buildSpatialHotspots } from '../engine/spatialHeatmap';
import { getRiskColorHex, RiskIndicator } from './RiskBadge';
import type {
  ConflictEvent,
  ConflictType,
  DetectedObjectClass,
  RiskCategory,
  RoadLocation,
  SpatialHotspotCluster,
  VideoRecord,
} from '../types/roadshadow';

export function SpatialConflictHeatmap({
  events,
  videos,
  locations,
}: {
  events: ConflictEvent[];
  videos: VideoRecord[];
  locations: RoadLocation[];
}) {
  const navigate = useNavigate();

  const [riskFilter, setRiskFilter] = useState<'ALL' | RiskCategory>('ALL');
  const [userFilter, setUserFilter] = useState<'ALL' | DetectedObjectClass>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | ConflictType>('ALL');
  const [timeSlot, setTimeSlot] = useState<'ALL' | 'MORNING' | 'MIDDAY' | 'EVENING'>('ALL');
  const [showTrajectories, setShowTrajectories] = useState(true);
  const [selectedHotspotId, setSelectedHotspotId] = useState<string | null>(null);

  const locMap = useMemo(() => new Map(locations.map((l) => [l.id, l])), [locations]);
  const videoMap = useMemo(() => new Map(videos.map((v) => [v.id, v])), [videos]);

  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      if (ev.validationStatus === 'False positive') return false;
      if (riskFilter !== 'ALL' && ev.riskCategory !== riskFilter) return false;
      if (userFilter !== 'ALL' && !ev.roadUsers.includes(userFilter)) return false;
      if (typeFilter !== 'ALL' && ev.conflictType !== typeFilter) return false;
      if (timeSlot !== 'ALL') {
        const h = new Date(ev.occurredAt).getHours();
        if (!Number.isNaN(h)) {
          if (timeSlot === 'MORNING' && (h < 6 || h >= 12)) return false;
          if (timeSlot === 'MIDDAY' && (h < 12 || h >= 17)) return false;
          if (timeSlot === 'EVENING' && (h < 17 || h >= 22)) return false;
        }
      }
      return true;
    });
  }, [events, riskFilter, userFilter, typeFilter, timeSlot]);

  const allTracks = useMemo(
    () => videos.flatMap((v) => v.tracks || []).slice(0, 40),
    [videos]
  );

  const hotspots = useMemo(
    () => buildSpatialHotspots(filteredEvents, videos),
    [filteredEvents, videos]
  );

  const heatCells = useMemo(
    () => buildSpatialHeatmapGrid(filteredEvents, videos, allTracks, 12, 16),
    [filteredEvents, videos, allTracks]
  );

  const activeHotspot: SpatialHotspotCluster | null =
    hotspots.find((h) => h.id === selectedHotspotId) ?? hotspots[0] ?? null;

  const hotspotEvents = useMemo(() => {
    if (!activeHotspot) return [];
    const setIds = new Set(activeHotspot.eventIds);
    return filteredEvents.filter((e) => setIds.has(e.id));
  }, [activeHotspot, filteredEvents]);

  // Background reference image from the first video matching the filtered events (or primary clip)
  const backdropVideo =
    (hotspotEvents[0] && videoMap.get(hotspotEvents[0].videoId)) || videos[0] || null;

  const uniqueTypes = useMemo(
    () => Array.from(new Set(events.map((e) => e.conflictType))),
    [events]
  );

  return (
    <section
      aria-label="Predictive Conflict Map and Spatial Heatmap"
      className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-5 shadow-2xs space-y-4"
    >
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-[#344B45] flex items-center gap-2">
            <Flame className="w-4 h-4 text-[#398B78]" />
            <span>Predictive Conflict Heatmap &amp; Observed Hotspots</span>
          </h2>
          <p className="text-xs text-[#52645C] mt-0.5">
            Spatial density computed directly from tracked trajectories and conflict coordinates. Click any observed conflict hotspot to inspect supporting incidents.
          </p>
        </div>

        <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC] text-xs font-medium text-[#344B45] cursor-pointer shrink-0">
          <input
            type="checkbox"
            checked={showTrajectories}
            onChange={(e) => setShowTrajectories(e.target.checked)}
            className="accent-[#398B78]"
          />
          Show Movement Vectors
        </label>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <select
          aria-label="Filter heatmap by risk level"
          value={riskFilter}
          onChange={(e) => setRiskFilter(e.target.value as 'ALL' | RiskCategory)}
          className="bg-[#F5F8F2] border border-[#DCE5DC] text-xs text-[#344B45] rounded-lg px-3 py-2"
        >
          <option value="ALL">All Risk Levels</option>
          <option value="Critical">Critical Only</option>
          <option value="High">High Only</option>
          <option value="Medium">Medium Only</option>
          <option value="Low">Low Only</option>
        </select>

        <select
          aria-label="Filter heatmap by road user"
          value={userFilter}
          onChange={(e) => setUserFilter(e.target.value as 'ALL' | DetectedObjectClass)}
          className="bg-[#F5F8F2] border border-[#DCE5DC] text-xs text-[#344B45] rounded-lg px-3 py-2"
        >
          <option value="ALL">All Road Users</option>
          <option value="person">Pedestrians</option>
          <option value="motorcycle">Motorcycles</option>
          <option value="car">Cars</option>
          <option value="bicycle">Bicycles</option>
          <option value="bus">Buses</option>
          <option value="truck">Trucks</option>
        </select>

        <select
          aria-label="Filter heatmap by incident type"
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value as 'ALL' | ConflictType)}
          className="bg-[#F5F8F2] border border-[#DCE5DC] text-xs text-[#344B45] rounded-lg px-3 py-2"
        >
          <option value="ALL">All Conflict Types</option>
          {uniqueTypes.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter heatmap by time interval"
          value={timeSlot}
          onChange={(e) =>
            setTimeSlot(e.target.value as 'ALL' | 'MORNING' | 'MIDDAY' | 'EVENING')
          }
          className="bg-[#F5F8F2] border border-[#DCE5DC] text-xs text-[#344B45] rounded-lg px-3 py-2"
        >
          <option value="ALL">All Time Intervals</option>
          <option value="MORNING">Morning (06:00–12:00)</option>
          <option value="MIDDAY">Midday (12:00–17:00)</option>
          <option value="EVENING">Evening (17:00–22:00)</option>
        </select>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Interactive Spatial Canvas */}
        <div className="xl:col-span-7 space-y-2">
          <div className="relative aspect-[16/9] rounded-xl overflow-hidden border border-[#DCE5DC] bg-[#1F2D29]">
            {backdropVideo?.posterUrl ? (
              <img
                src={backdropVideo.posterUrl}
                alt={backdropVideo.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover opacity-55"
              />
            ) : (
              <div className="w-full h-full bg-[#EDF4EC]" />
            )}

            {/* SVG Heatmap + Trajectories + Clickable Hotspots */}
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 w-full h-full"
            >
              {/* Spatial heat cells */}
              {heatCells.map((cell) => {
                if (cell.intensity < 0.08) return null;
                const fill =
                  cell.intensity >= 0.65
                    ? `rgba(220, 85, 85, ${0.52 * cell.intensity})`
                    : cell.intensity >= 0.35
                      ? `rgba(242, 140, 56, ${0.44 * cell.intensity})`
                      : `rgba(22, 166, 182, ${0.34 * cell.intensity})`;
                return (
                  <circle
                    key={`${cell.row}-${cell.col}`}
                    cx={cell.xNorm * 100}
                    cy={cell.yNorm * 100}
                    r={6.5}
                    fill={fill}
                  />
                );
              })}

              {/* Trajectory vectors */}
              {showTrajectories &&
                allTracks.slice(0, 22).map((trk) => {
                  if (trk.trajectory.length < 2) return null;
                  const pts = trk.trajectory
                    .filter((_, i) => i % Math.max(1, Math.floor(trk.trajectory.length / 10)) === 0)
                    .map((p) => `${(p.x * 100).toFixed(1)},${(p.y * 100).toFixed(1)}`)
                    .join(' ');
                  const stroke = trk.class === 'person' ? '#F28C38' : '#398B78';
                  return (
                    <polyline
                      key={trk.id}
                      points={pts}
                      fill="none"
                      stroke={stroke}
                      strokeOpacity={0.65}
                      strokeWidth={0.55}
                      strokeDasharray="1.4 0.9"
                    />
                  );
                })}

              {/* Clickable Observed Hotspot Zones */}
              {hotspots.map((h) => {
                const selected = activeHotspot?.id === h.id;
                const hex = h.maxRiskScore >= 80 ? '#D97868' : h.maxRiskScore >= 60 ? '#F28C38' : '#E9B94D';
                return (
                  <g
                    key={h.id}
                    onClick={() => setSelectedHotspotId(h.id)}
                    className="cursor-pointer"
                  >
                    <circle
                      cx={h.centerNorm[0] * 100}
                      cy={h.centerNorm[1] * 100}
                      r={Math.max(4.5, h.radiusNorm * 45)}
                      fill={hex}
                      fillOpacity={selected ? 0.38 : 0.22}
                      stroke={selected ? '#FFFFFF' : hex}
                      strokeWidth={selected ? 0.9 : 0.5}
                    />
                    <text
                      x={h.centerNorm[0] * 100}
                      y={h.centerNorm[1] * 100 + 1}
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="3.2"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {h.eventCount}
                    </text>
                  </g>
                );
              })}
            </svg>

            <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded bg-[#1F2D29]/80 text-white text-[11px] font-mono">
              {filteredEvents.length} filtered interaction(s) · {hotspots.length} hotspot cluster(s)
            </div>
            <div className="absolute bottom-2.5 left-2.5 flex items-center gap-3 px-2.5 py-1 rounded bg-[#1F2D29]/80 text-white text-[10px]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#D97868]" /> Peak Density
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#F28C38]" /> Elevated / Pedestrian
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#398B78]" /> Vehicle Flow
              </span>
            </div>
          </div>

          <p className="text-[11px] text-[#52645C] flex items-center gap-1.5">
            <ShieldAlert className="w-3.5 h-3.5 text-[#E9B94D] shrink-0" />
            Zones represent observed conflict hotspots within processed video footage — never claims of historical police crash records.
          </p>
        </div>

        {/* Right: Clickable Hotspot Inspector */}
        <div className="xl:col-span-5 space-y-3">
          {hotspots.length === 0 ? (
            <div className="p-6 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] text-xs text-[#52645C]">
              No conflict points match the selected filters. Reset filters or analyse footage first.
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-2 max-h-44 overflow-y-auto pr-1">
                {hotspots.map((h) => {
                  const selected = activeHotspot?.id === h.id;
                  return (
                    <button
                      key={h.id}
                      type="button"
                      onClick={() => setSelectedHotspotId(h.id)}
                      className={`w-full text-left p-3 rounded-lg border transition-colors ${
                        selected
                          ? 'bg-[#F5F8F2] border-[#344B45]'
                          : 'bg-[#FFFFFF] border-[#DCE5DC] hover:border-[#398B78]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#344B45] flex items-center gap-1.5">
                          <span className="font-mono text-[#398B78]">{h.id}</span>
                          <span>{h.zoneLabel}</span>
                        </span>
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[#EDF4EC] text-[#344B45]">
                          {h.eventCount} events
                        </span>
                      </div>
                      <p className="text-xs text-[#52645C] mt-1">
                        {h.dominantType} · Peak {h.maxRiskScore}/100
                        {h.isPedestrianHotspot ? ' · Pedestrian Zone' : ''}
                      </p>
                    </button>
                  );
                })}
              </div>

              {activeHotspot && (
                <div className="p-4 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#344B45]">
                      {activeHotspot.id} · {activeHotspot.classificationLabel}
                    </span>
                    <span className="text-[11px] font-mono text-[#398B78]">
                      {activeHotspot.centerWorldM
                        ? `(${activeHotspot.centerWorldM[0]}m, ${activeHotspot.centerWorldM[1]}m)`
                        : `Norm (${activeHotspot.centerNorm[0]}, ${activeHotspot.centerNorm[1]})`}
                    </span>
                  </div>
                  <p className="text-xs text-[#52645C] flex items-center gap-1.5">
                    <Navigation className="w-3.5 h-3.5 text-[#398B78]" />
                    <span>{activeHotspot.dominantDirection}</span>
                  </p>
                  <div className="space-y-1.5 max-h-40 overflow-y-auto">
                    {hotspotEvents.map((ev) => (
                      <div
                        key={ev.id}
                        className="p-2.5 rounded-lg bg-[#FFFFFF] border border-[#DCE5DC] flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-medium text-[#344B45] truncate">
                            {ev.conflictType} ({locMap.get(ev.locationId)?.name || ev.locationId})
                          </p>
                          <p className="text-[11px] font-mono text-[#52645C]">
                            {ev.id} · @{ev.timestampSec}s · {ev.roadUsers.join(' + ')}
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <RiskIndicator category={ev.riskCategory} score={ev.riskScore} compact />
                          <button
                            type="button"
                            onClick={() =>
                              navigate(
                                `/video-analysis/${ev.videoId}?eventId=${encodeURIComponent(ev.id)}&t=${ev.timestampSec}&replay=1`
                              )
                            }
                            aria-label={`Replay ${ev.id}`}
                            className="p-1.5 rounded bg-[#E9B94D] hover:bg-[#DBA738] text-[#344B45] border border-[#CFA032]"
                          >
                            <Play className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
