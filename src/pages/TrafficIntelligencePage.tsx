import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Clock,
  Compass,
  Gauge,
  Info,
  Navigation,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useRoadshadow } from '../context/RoadshadowContext';
import { roadshadowFetch } from '../lib/apiClient';
import { formatVideoTimestamp } from '../engine/videoIntelligenceSummary';
import { Card, PageHeader } from '../components/ui';
import type { TrafficIntelligenceRecord } from '../types/roadshadow';

export function TrafficIntelligencePage() {
  const { videos, selectedProjectId, isDemoMode } = useRoadshadow();
  const [apiRecords, setApiRecords] = useState<TrafficIntelligenceRecord[]>([]);
  const [selectedVideoId, setSelectedVideoId] = useState('ALL');
  const [vehicleClassFilter, setVehicleClassFilter] = useState('ALL');

  useEffect(() => {
    if (isDemoMode) return;
    roadshadowFetch('/api/traffic-intelligence')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && Array.isArray(data.records)) {
          setApiRecords(data.records);
        }
      })
      .catch(() => {});
  }, [isDemoMode, videos.length]);

  const scopedVideos = useMemo(
    () => videos.filter((v) => (selectedProjectId === 'ALL' ? true : v.projectId === selectedProjectId)),
    [videos, selectedProjectId]
  );

  const records = useMemo(() => {
    const map = new Map<string, TrafficIntelligenceRecord>();
    for (const v of scopedVideos) {
      if (v.trafficIntelligence) {
        map.set(v.id, v.trafficIntelligence);
      }
    }
    for (const r of apiRecords) {
      if (selectedProjectId === 'ALL' || r.projectId === selectedProjectId) {
        map.set(r.videoId, r);
      }
    }
    return Array.from(map.values()).filter((r) =>
      selectedVideoId === 'ALL' ? true : r.videoId === selectedVideoId
    );
  }, [scopedVideos, apiRecords, selectedProjectId, selectedVideoId]);

  const totals = useMemo(() => {
    let vehicles = 0;
    let pedestrians = 0;
    let congestions = 0;
    let wrongWays = 0;
    let brakings = 0;
    let nearMisses = 0;
    const byClass: Record<string, number> = {};
    for (const r of records) {
      vehicles += r.totalUniqueVehicles;
      pedestrians += r.totalUniquePedestrians;
      congestions += r.congestionEvents.length;
      wrongWays += r.wrongWayEvents.length;
      brakings += r.suddenBrakingEvents.length;
      nearMisses += r.nearMissCount;
      for (const [k, v] of Object.entries(r.countsByClass || {})) {
        if (vehicleClassFilter === 'ALL' || k === vehicleClassFilter) {
          byClass[k] = (byClass[k] || 0) + Number(v || 0);
        }
      }
    }
    const classChart = Object.entries(byClass).map(([cls, count]) => ({ cls, count }));
    return { vehicles, pedestrians, congestions, wrongWays, brakings, nearMisses, classChart };
  }, [records, vehicleClassFilter]);

  const activeRecord = records[0] || null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Traffic Intelligence & Behaviour Analytics (Phase 3)"
        description="Deduplicated ByteTrack vehicle counts, counting-line crossings, occupancy-based density, temporal congestion, and calibration-honest manoeuvre telemetry."
      />

      {/* Disclosures & Filters */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        <Card className="lg:col-span-8 p-4 bg-[#F5F8F2] border-[#DCE5DC] flex items-start gap-2.5">
          <Info className="w-4 h-4 text-[#398B78] shrink-0 mt-0.5" />
          <p className="text-xs text-[#52645C] leading-relaxed">
            <strong>Identity &amp; Calibration Transparency:</strong> ByteTrack IDs (<span className="font-mono">TRK-XXXX</span>) are temporary trajectory handles inside a video clip, not license-plate or permanent vehicle IDs. Without homography calibration, deceleration represents apparent pixel motion change rather than true physical speed.
          </p>
        </Card>
        <Card className="lg:col-span-4 p-3 flex flex-wrap gap-2">
          <select
            value={selectedVideoId}
            onChange={(e) => setSelectedVideoId(e.target.value)}
            className="flex-1 min-w-[140px] px-2.5 py-1.5 rounded border border-[#DCE5DC] text-xs text-[#344B45]"
          >
            <option value="ALL">All Analyzed Videos ({records.length})</option>
            {scopedVideos.map((v) => (
              <option key={v.id} value={v.id}>
                {v.title}
              </option>
            ))}
          </select>
          <select
            value={vehicleClassFilter}
            onChange={(e) => setVehicleClassFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded border border-[#DCE5DC] text-xs text-[#344B45]"
          >
            <option value="ALL">All COCO Classes</option>
            <option value="car">car</option>
            <option value="motorcycle">motorcycle</option>
            <option value="bus">bus</option>
            <option value="truck">truck</option>
            <option value="bicycle">bicycle</option>
            <option value="person">person</option>
          </select>
        </Card>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        <Card className="p-4">
          <p className="text-xs text-[#52645C]">Unique Vehicles</p>
          <p className="text-2xl font-bold font-mono text-[#344B45] mt-1">{totals.vehicles}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#52645C]">Pedestrians</p>
          <p className="text-2xl font-bold font-mono text-[#398B78] mt-1">{totals.pedestrians}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#52645C]">Density (Top Clip)</p>
          <p className="text-lg font-bold font-mono text-[#344B45] mt-1">
            {activeRecord?.overallDensityLevel || 'N/A'}
          </p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#52645C]">Congestion Windows</p>
          <p className="text-2xl font-bold font-mono text-[#D97706] mt-1">{totals.congestions}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#52645C]">Sudden Braking</p>
          <p className="text-2xl font-bold font-mono text-[#344B45] mt-1">{totals.brakings}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#52645C]">Near-Miss Events</p>
          <p className="text-2xl font-bold font-mono text-[#B91C1C] mt-1">{totals.nearMisses}</p>
        </Card>
      </div>

      {records.length === 0 ? (
        <Card className="p-8 text-center space-y-2">
          <Activity className="w-8 h-8 text-[#398B78] mx-auto" />
          <p className="text-sm font-medium text-[#344B45]">
            No Phase 3 traffic intelligence telemetry recorded yet in this scope.
          </p>
          <p className="text-xs text-[#52645C]">
            Process a road video through the CV worker to populate real counting lines, congestion intervals, and trajectory behaviour charts.
          </p>
        </Card>
      ) : (
        <>
          {/* Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Card className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#344B45] flex items-center gap-2">
                  <BarChart3 className="w-4 h-4 text-[#398B78]" />
                  Unique Road Users by Supported Class
                </h3>
                <span className="text-[11px] font-mono text-[#52645C]">COCO 6-Class Subset</span>
              </div>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={totals.classChart}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5ECE6" />
                    <XAxis dataKey="cls" tick={{ fontSize: 11, fill: '#52645C' }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#52645C' }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#398B78" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#344B45] flex items-center gap-2">
                  <Gauge className="w-4 h-4 text-[#398B78]" />
                  Traffic Volume Over Time ({activeRecord?.videoId})
                </h3>
                <span className="text-[11px] font-mono text-[#52645C]">
                  Peak concurrent: {activeRecord?.peakConcurrentVehicles ?? 0}
                </span>
              </div>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={activeRecord?.densityTimeline || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E5ECE6" />
                    <XAxis
                      dataKey="start_sec"
                      tickFormatter={(v) => formatVideoTimestamp(Number(v))}
                      tick={{ fontSize: 11, fill: '#52645C' }}
                    />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#52645C' }} />
                    <Tooltip />
                    <Area
                      type="monotone"
                      dataKey="active_vehicles"
                      stroke="#398B78"
                      fill="#398B78"
                      fillOpacity={0.18}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          {/* Per-Video Detailed Behaviour & Counting Cards */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {records.map((rec) => (
              <Card key={rec.videoId} className="p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-mono text-[#52645C]">{rec.videoId}</p>
                    <h3 className="text-sm font-bold text-[#344B45]">
                      Density: {rec.overallDensityLevel} · Peak Occupancy{' '}
                      {(rec.peakOccupancyRatio * 100).toFixed(1)}%
                    </h3>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                      rec.identityCompleteness.complete
                        ? 'bg-[#398B78]/15 text-[#166534]'
                        : 'bg-[#E9B94D]/15 text-[#854D0E]'
                    }`}
                  >
                    {rec.identityCompleteness.complete ? 'Tracks Continuous' : 'Identity Incomplete Warning'}
                  </span>
                </div>

                <p className="text-xs text-[#52645C]">{rec.identityCompleteness.note}</p>

                {/* Counting Lines */}
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-[#344B45] flex items-center gap-1.5">
                    <Navigation className="w-3.5 h-3.5 text-[#398B78]" />
                    Virtual Counting Lines
                  </p>
                  {rec.countingLines.map((cl) => (
                    <div
                      key={cl.line_id}
                      className="text-xs font-mono p-2 rounded bg-[#F5F8F2] border border-[#DCE5DC] flex justify-between"
                    >
                      <span>{cl.label}</span>
                      <span className="font-bold text-[#344B45]">{cl.unique_crossings} crossing(s)</span>
                    </div>
                  ))}
                </div>

                {/* Wrong-Way Status */}
                <div className="p-2.5 rounded bg-[#FFFDF7] border border-[#F2DC9F] text-xs space-y-1">
                  <p className="font-semibold text-[#854D0E] flex items-center gap-1.5">
                    <Compass className="w-3.5 h-3.5" />
                    Wrong-Way Module: {rec.wrongWayStatus}
                  </p>
                  <p className="text-[11px] text-[#715826]">{rec.wrongWayNote}</p>
                  {rec.wrongWayEvents.map((ww) => (
                    <p key={ww.id} className="text-[11px] font-mono text-[#991B1B]">
                      • {ww.track_id} @ {formatVideoTimestamp(ww.timestamp_sec)}: {ww.explanation}
                    </p>
                  ))}
                </div>

                {/* Congestion & Braking */}
                {rec.congestionEvents.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-[#344B45] flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-[#D97706]" />
                      Congestion Windows ({rec.congestionEvents.length})
                    </p>
                    {rec.congestionEvents.map((cg) => (
                      <div key={cg.id} className="text-xs p-2 rounded bg-[#F5F8F2] border border-[#DCE5DC]">
                        <span className="font-semibold text-[#344B45]">{cg.status}</span> (
                        {formatVideoTimestamp(cg.start_timestamp_sec)}–
                        {formatVideoTimestamp(cg.end_timestamp_sec)}, {cg.duration_sec}s, queue ~
                        {cg.estimated_queue_size}): {cg.reason}
                      </div>
                    ))}
                  </div>
                )}

                {rec.suddenBrakingEvents.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-[#344B45] flex items-center gap-1.5">
                      <AlertTriangle className="w-3.5 h-3.5 text-[#D97706]" />
                      Sudden Braking Candidates ({rec.suddenBrakingEvents.length})
                    </p>
                    {rec.suddenBrakingEvents.slice(0, 4).map((b) => (
                      <p key={b.id} className="text-[11px] font-mono text-[#52645C]">
                        • {b.track_id} ({b.object_class}) @ {formatVideoTimestamp(b.timestamp_sec)} —{' '}
                        {b.label} (-{b.drop_pct}%)
                      </p>
                    ))}
                  </div>
                )}
              </Card>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
