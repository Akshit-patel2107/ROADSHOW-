import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Camera, Layers, MapPin, Navigation } from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { getRiskColorHex, RiskIndicator } from '../components/RiskBadge';
import { roadshadowFetch } from '../lib/apiClient';
import { Button, Card, Chip, PageHeader, SearchBar } from '../components/ui';
import type {
  IncidentRecord,
  InspectionTaskRecord,
  RiskCategory,
  RoadDefectRecord,
} from '../types/roadshadow';

const ALL_RISKS: RiskCategory[] = ['Critical', 'High', 'Medium', 'Low'];

export function RiskMapPage() {
  const { locations, cameras, conflictEvents, selectedProjectId, isDemoMode } = useRoadshadow();
  const navigate = useNavigate();

  const [searchTerm, setSearchTerm] = useState('');
  const [dateDays, setDateDays] = useState<'all' | '7' | '14' | '30'>('all');
  const [selectedRisks, setSelectedRisks] = useState<RiskCategory[]>(ALL_RISKS);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [showClusters, setShowClusters] = useState(true);
  const [showDefectsLayer, setShowDefectsLayer] = useState(true);
  const [showIncidentsLayer, setShowIncidentsLayer] = useState(true);
  const [showInspectionsLayer, setShowInspectionsLayer] = useState(true);
  const [selectedLocationId, setSelectedLocationId] = useState<string | null>(null);
  const [apiDefects, setApiDefects] = useState<RoadDefectRecord[]>([]);
  const [apiIncidents, setApiIncidents] = useState<IncidentRecord[]>([]);
  const [apiTasks, setApiTasks] = useState<InspectionTaskRecord[]>([]);

  useEffect(() => {
    if (isDemoMode) return;
    Promise.all([
      roadshadowFetch('/api/road-damage').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      roadshadowFetch('/api/phase6/incidents').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      roadshadowFetch('/api/phase6/inspections').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([rd, inc, tsk]) => {
      if (rd && Array.isArray(rd.defects)) setApiDefects(rd.defects);
      if (inc && Array.isArray(inc.incidents)) setApiIncidents(inc.incidents);
      if (tsk && Array.isArray(tsk.tasks)) setApiTasks(tsk.tasks);
    });
  }, [isDemoMode]);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  const scopedLocations = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return locations.filter((loc) => {
      if (selectedProjectId !== 'ALL' && loc.projectId !== selectedProjectId) return false;
      if (
        q &&
        !loc.name.toLowerCase().includes(q) &&
        !loc.city.toLowerCase().includes(q) &&
        !loc.locationType.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [locations, selectedProjectId, searchTerm]);

  const filteredEvents = useMemo(() => {
    const nowMs = Date.now();
    const maxAgeMs =
      dateDays === 'all' ? Infinity : Number(dateDays) * 24 * 60 * 60 * 1000;
    const riskSet = new Set(selectedRisks);
    const locIdSet = new Set(scopedLocations.map((l) => l.id));

    return conflictEvents.filter((ev) => {
      if (ev.validationStatus === 'False positive') return false;
      if (!locIdSet.has(ev.locationId)) return false;
      if (!riskSet.has(ev.riskCategory)) return false;
      if (maxAgeMs !== Infinity) {
        const t = new Date(ev.occurredAt).getTime();
        if (!Number.isNaN(t) && Math.abs(nowMs - t) > maxAgeMs) return false;
      }
      return true;
    });
  }, [conflictEvents, scopedLocations, selectedRisks, dateDays]);

  const toggleRisk = (cat: RiskCategory) => {
    setSelectedRisks((prev) =>
      prev.includes(cat) ? prev.filter((r) => r !== cat) : [...prev, cat]
    );
  };

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;
    const map = L.map(mapContainerRef.current, {
      center: [22.562, 72.928],
      zoom: 13,
      zoomControl: true,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);
    layerGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;
    group.clearLayers();

    const bounds: L.LatLngExpression[] = [];
    const riskRank: Record<RiskCategory, number> = {
      Low: 1,
      Medium: 2,
      High: 3,
      Critical: 4,
    };

    for (const loc of scopedLocations) {
      const locEvents = filteredEvents.filter((e) => e.locationId === loc.id);
      let topRisk: RiskCategory = 'Low';
      for (const ev of locEvents) {
        if (riskRank[ev.riskCategory] > riskRank[topRisk]) topRisk = ev.riskCategory;
      }
      const hex = locEvents.length > 0 ? getRiskColorHex(topRisk) : '#398B78';
      bounds.push([loc.latitude, loc.longitude]);

      if (showHeatmap && locEvents.length > 0) {
        L.circle([loc.latitude, loc.longitude], {
          radius: Math.min(480, 120 + locEvents.length * 45),
          color: hex,
          fillColor: hex,
          fillOpacity: 0.18,
          weight: 1.25,
        }).addTo(group);
      }

      if (showClusters) {
        const icon = L.divIcon({
          className: 'roadshadow-cluster-icon',
          html: `<div style="background:${hex};color:#FFFFFF;font-family:JetBrains Mono,monospace;font-weight:600;font-size:12px;width:34px;height:34px;border-radius:9999px;border:2.5px solid #FFFFFF;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 14px rgba(15,61,46,0.34);">${locEvents.length}</div>`,
          iconSize: [34, 34],
          iconAnchor: [17, 17],
        });
        const marker = L.marker([loc.latitude, loc.longitude], { icon }).addTo(group);
        marker.on('click', () => setSelectedLocationId(loc.id));
        marker.bindTooltip(`${loc.name} (${locEvents.length} events)`, { direction: 'top' });
      } else {
        const marker = L.circleMarker([loc.latitude, loc.longitude], {
          radius: 9,
          color: '#FFFFFF',
          weight: 2.5,
          fillColor: hex,
          fillOpacity: 0.95,
        }).addTo(group);
        marker.on('click', () => setSelectedLocationId(loc.id));
        marker.bindTooltip(`${loc.name} · ${locEvents.length} events`, { direction: 'top' });

        locEvents.forEach((ev, idx) => {
          const angle = (idx / Math.max(1, locEvents.length)) * Math.PI * 2;
          const offsetLat = loc.latitude + Math.sin(angle) * 0.0012;
          const offsetLng = loc.longitude + Math.cos(angle) * 0.0012;
          const evMarker = L.circleMarker([offsetLat, offsetLng], {
            radius: 5,
            color: '#FFFFFF',
            weight: 1.5,
            fillColor: getRiskColorHex(ev.riskCategory),
            fillOpacity: 0.95,
          }).addTo(group);
          evMarker.bindTooltip(`${ev.conflictType} (${ev.riskCategory} ${ev.riskScore}/100)`, { direction: 'top' });
          evMarker.on('click', () => setSelectedLocationId(loc.id));
        });
      }
    }

    if (showIncidentsLayer) {
      for (const inc of apiIncidents) {
        if (!inc.locationAvailable || inc.latitude === null || inc.longitude === null || inc.latitude === undefined || inc.longitude === undefined) continue;
        bounds.push([inc.latitude, inc.longitude]);
        const m = L.circleMarker([inc.latitude + 0.0005, inc.longitude + 0.0005], {
          radius: 7,
          color: '#FFFFFF',
          weight: 2,
          fillColor: '#B91C1C',
          fillOpacity: 0.95,
        }).addTo(group);
        m.bindTooltip(`[Incident ${inc.status}] ${inc.title}`, { direction: 'top' });
        m.on('click', () => navigate(`/incidents?id=${inc.id}`));
      }
    }

    if (showInspectionsLayer) {
      for (const t of apiTasks) {
        if (!t.locationAvailable || t.latitude === null || t.longitude === null || t.latitude === undefined || t.longitude === undefined) continue;
        bounds.push([t.latitude, t.longitude]);
        const m = L.circleMarker([t.latitude - 0.0005, t.longitude + 0.0005], {
          radius: 7,
          color: '#FFFFFF',
          weight: 2,
          fillColor: '#0E7490',
          fillOpacity: 0.95,
        }).addTo(group);
        m.bindTooltip(`[Inspection ${t.status}] ${t.title}`, { direction: 'top' });
        m.on('click', () => navigate(`/inspections?task=${t.id}`));
      }
    }

    if (showDefectsLayer) {
      const locCoordMap = new Map(scopedLocations.map((l) => [l.id, l]));
      for (const d of apiDefects) {
        const loc = locCoordMap.get(d.locationId);
        if (!loc || (Math.abs(loc.latitude) < 1e-6 && Math.abs(loc.longitude) < 1e-6)) continue;
        bounds.push([loc.latitude, loc.longitude]);
        const m = L.circleMarker([loc.latitude - 0.0004, loc.longitude - 0.0004], {
          radius: 6,
          color: '#FFFFFF',
          weight: 1.5,
          fillColor: '#9A3412',
          fillOpacity: 0.9,
        }).addTo(group);
        m.bindTooltip(`[Road Defect] ${d.displayLabel} (${d.severity})`, { direction: 'top' });
        m.on('click', () => navigate(`/road-damage?videoId=${d.videoId}`));
      }
    }

    if (bounds.length > 0) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [52, 52], maxZoom: 14 });
    }
  }, [
    scopedLocations,
    filteredEvents,
    showHeatmap,
    showClusters,
    showIncidentsLayer,
    showInspectionsLayer,
    showDefectsLayer,
    apiIncidents,
    apiTasks,
    apiDefects,
    navigate,
  ]);

  const activeLocation =
    scopedLocations.find((l) => l.id === selectedLocationId) ?? scopedLocations[0] ?? null;
  const activeLocationEvents = activeLocation
    ? filteredEvents.filter((e) => e.locationId === activeLocation.id)
    : [];
  const activeLocationCameras = activeLocation
    ? cameras.filter((c) => c.locationId === activeLocation.id)
    : [];

  return (
    <div className="w-full min-w-0 space-y-5">
      <PageHeader
        eyebrow="Spatial Road Intelligence"
        title="Corridor Risk Map"
        description="Full-corridor OpenStreetMap monitoring showing camera sites, density rings, and provisional conflict clusters."
        actions={
          <div className="flex items-center gap-2">
            <Chip tone="neutral">{scopedLocations.length} corridors</Chip>
            <Chip tone="forest">{filteredEvents.length} events shown</Chip>
          </div>
        }
      />

      {/* Main Spatial Canvas + Floating Controls + Location Side Inspector */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch min-w-0">
        <div className="lg:col-span-8 min-w-0 rounded-[26px] bg-[#FFFFFF] border border-[#DCE5DC] overflow-hidden shadow-[0_6px_24px_-10px_rgba(15,61,46,0.08)] flex flex-col relative">
          {/* Floating Map Controls Pill Bar */}
          <div className="p-3 sm:p-4 bg-[#F5F8F2]/90 border-b border-[#DCE5DC] flex flex-wrap items-center justify-between gap-3">
            <SearchBar
              value={searchTerm}
              onChange={setSearchTerm}
              placeholder="Search corridors or cities..."
              ariaLabel="Search map locations"
              className="w-full sm:flex-1 sm:min-w-[180px] sm:max-w-xs"
            />

            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by risk level">
              {ALL_RISKS.map((cat) => {
                const active = selectedRisks.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => toggleRisk(cat)}
                    aria-pressed={active}
                    className={`px-3 py-1.5 text-xs font-medium rounded-full border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#2F7565] border-[#344B45] text-[#FFFFFF]'
                        : 'bg-[#FFFFFF] border-[#DCE5DC] text-[#52645C] hover:text-[#344B45]'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Map date filter"
                value={dateDays}
                onChange={(e) => setDateDays(e.target.value as 'all' | '7' | '14' | '30')}
                className="h-8 bg-[#FFFFFF] border border-[#DCE5DC] rounded-full px-3 text-xs font-medium text-[#344B45]"
              >
                <option value="all">All Dates</option>
                <option value="30">Last 30 Days</option>
                <option value="14">Last 14 Days</option>
                <option value="7">Last 7 Days</option>
              </select>

              <button
                type="button"
                onClick={() => setShowHeatmap((v) => !v)}
                className={`h-8 inline-flex items-center gap-1.5 px-3 text-xs font-medium rounded-full border cursor-pointer transition-colors ${
                  showHeatmap
                    ? 'bg-[#EDF4EC] border-[#398B78] text-[#344B45]'
                    : 'bg-[#FFFFFF] border-[#DCE5DC] text-[#52645C]'
                }`}
              >
                <Layers className="w-3.5 h-3.5" />
                Density
              </button>

              <button
                type="button"
                onClick={() => setShowClusters((v) => !v)}
                className={`h-8 px-3 text-xs font-medium rounded-full border cursor-pointer transition-colors ${
                  showClusters
                    ? 'bg-[#EDF4EC] border-[#398B78] text-[#344B45]'
                    : 'bg-[#FFFFFF] border-[#DCE5DC] text-[#52645C]'
                }`}
              >
                {showClusters ? 'Clustered' : 'Individual Pins'}
              </button>
              <button
                type="button"
                onClick={() => setShowIncidentsLayer((v) => !v)}
                className={`h-8 px-2.5 text-xs font-medium rounded-full border ${
                  showIncidentsLayer ? 'bg-[#D97868]/15 border-[#D97868]/40 text-[#991B1B]' : 'bg-[#FFFFFF] border-[#DCE5DC] text-[#52645C]'
                }`}
              >
                Incidents ({apiIncidents.filter((i) => i.locationAvailable).length})
              </button>
              <button
                type="button"
                onClick={() => setShowDefectsLayer((v) => !v)}
                className={`h-8 px-2.5 text-xs font-medium rounded-full border ${
                  showDefectsLayer ? 'bg-[#F28C38]/15 border-[#F28C38]/40 text-[#9A3412]' : 'bg-[#FFFFFF] border-[#DCE5DC] text-[#52645C]'
                }`}
              >
                Defects ({apiDefects.length})
              </button>
              <button
                type="button"
                onClick={() => setShowInspectionsLayer((v) => !v)}
                className={`h-8 px-2.5 text-xs font-medium rounded-full border ${
                  showInspectionsLayer ? 'bg-[#0E7490]/15 border-[#0E7490]/40 text-[#0E7490]' : 'bg-[#FFFFFF] border-[#DCE5DC] text-[#52645C]'
                }`}
              >
                Tasks ({apiTasks.filter((t) => t.locationAvailable).length})
              </button>
            </div>
          </div>

          {/* Dominant Map View */}
          <div className="relative flex-1 min-h-[500px] lg:min-h-[580px]">
            <div ref={mapContainerRef} data-testid="risk-map-canvas" className="h-full min-h-[500px] lg:min-h-[580px] w-full z-10 relative" />

            {/* Compact Floating Legend */}
            <div className="hidden sm:flex flex-wrap items-center gap-1.5 sm:gap-2 px-3.5 py-2 rounded-2xl sm:rounded-full bg-[#FFFFFF]/95 backdrop-blur border border-[#D6CBB8] shadow-md absolute bottom-4 left-4 max-w-[calc(100%-2rem)] z-20">
              <span className="text-[11px] font-medium uppercase tracking-[0.08em] text-[#52645C] mr-1">
                Legend
              </span>
              {ALL_RISKS.map((cat) => (
                <RiskIndicator key={cat} category={cat} compact />
              ))}
            </div>
          </div>
        </div>

        {/* Corridor Side Panel */}
        <Card tone="white" padding="md" className="lg:col-span-4 min-w-0 flex flex-col justify-between space-y-5">
          {activeLocation ? (
            <div className="space-y-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.1em] text-[#398B78]">
                    <MapPin className="w-3.5 h-3.5" />
                    {activeLocation.locationType}
                  </span>
                  <h2 className="text-xl font-medium text-[#344B45] mt-1">{activeLocation.name}</h2>
                  <p className="text-xs text-[#52645C] mt-0.5">
                    {activeLocation.address}, {activeLocation.city}, {activeLocation.state}
                  </p>
                  <p className="text-xs font-mono tabular-nums text-[#398B78] mt-1">
                    {activeLocation.latitude.toFixed(4)}, {activeLocation.longitude.toFixed(4)}
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-[18px] bg-[#F5F8F2] border border-[#DCE5DC] space-y-2">
                <p className="text-xs text-[#344B45] leading-relaxed">
                  {activeLocation.description || 'Active monitored intersection corridor.'}
                </p>
                <div className="flex items-center gap-2 flex-wrap pt-1 text-[11px] font-mono text-[#52645C]">
                  <span className="inline-flex items-center gap-1 text-[#344B45]">
                    <Camera className="w-3.5 h-3.5" /> {activeLocationCameras.length} cameras
                  </span>
                  <span>· {activeLocationEvents.length} matching events</span>
                </div>
              </div>

              {/* Quick Corridor Switcher */}
              {scopedLocations.length > 1 && (
                <div className="space-y-1.5">
                  <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-[#52645C]">
                    Select Corridor
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {scopedLocations.map((loc) => (
                      <button
                        key={loc.id}
                        type="button"
                        onClick={() => setSelectedLocationId(loc.id)}
                        className={`px-3 py-1 rounded-full text-xs border transition-colors cursor-pointer ${
                          loc.id === activeLocation.id
                            ? 'bg-[#2F7565] text-white border-[#344B45]'
                            : 'bg-[#F5F8F2] text-[#344B45] border-[#DCE5DC] hover:border-[#B9D9CC]'
                        }`}
                      >
                        {loc.name}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="pt-3 border-t border-[#DCE5DC] space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-medium uppercase tracking-[0.08em] text-[#52645C]">
                    Matching Conflict Events ({activeLocationEvents.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => navigate(`/locations?selected=${activeLocation.id}`)}
                    className="text-xs font-medium text-[#344B45] hover:underline cursor-pointer"
                  >
                    Corridor Details &rarr;
                  </button>
                </div>

                {activeLocationEvents.length === 0 ? (
                  <p className="text-xs text-[#52645C] py-4">
                    No events match the active risk/date filters at this corridor.
                  </p>
                ) : (
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {activeLocationEvents.slice(0, 12).map((ev) => (
                      <button
                        key={ev.id}
                        type="button"
                        onClick={() => navigate(`/events?eventId=${ev.id}`)}
                        className="w-full text-left p-3 rounded-[16px] bg-[#F5F8F2] border border-[#DCE5DC] hover:border-[#B9D9CC] transition-colors cursor-pointer"
                      >
                        <RiskIndicator category={ev.riskCategory} score={ev.riskScore} compact />
                        <p className="text-xs font-medium text-[#344B45] mt-1.5">{ev.conflictType}</p>
                        <p className="text-[11px] font-mono text-[#52645C] mt-0.5">
                          {ev.occurredAt.slice(0, 10)} · {ev.validationStatus}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <p className="text-sm text-[#52645C]">No monitored corridors found.</p>
          )}

          <div className="pt-2 border-t border-[#D6CBB8] flex flex-wrap items-center justify-between gap-2">
            <Button variant="secondary" size="sm" leftIcon={<Navigation className="w-3.5 h-3.5" />} onClick={() => navigate('/locations')}>
              Manage Locations
            </Button>
            <Button variant="forest" size="sm" onClick={() => navigate('/events')}>
              Inspect All Events
            </Button>
          </div>
          {(apiIncidents.some((i) => !i.locationAvailable) || apiTasks.some((t) => !t.locationAvailable)) && (
            <div className="p-3 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] text-[11px] text-[#52645C] space-y-1">
              <p className="font-semibold text-[#344B45]">Unlocated Records (GPS Unavailable)</p>
              <p>
                {apiIncidents.filter((i) => !i.locationAvailable).length} incident(s) and{' '}
                {apiTasks.filter((t) => !t.locationAvailable).length} task(s) lack verified GPS coordinates and are intentionally omitted from the map (filterable by video/source instead).
              </p>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
