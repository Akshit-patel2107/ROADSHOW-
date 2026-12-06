import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Clock,
  FileText,
  Fingerprint,
  Info,
  MapPin,
  ShieldCheck,
  Sparkles,
  Upload,
  Users,
  Video,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { withMediaToken } from '../lib/apiClient';
import { getRiskColorHex, RiskIndicator } from '../components/RiskBadge';
import { buildConflictFingerprints } from '../engine/conflictFingerprint';
import { computeRoadSafetyPriorityIndex } from '../engine/safetyPriorityIndex';
import { ConsultantPanel } from '../components/ConsultantPanel';
import type { RiskCategory } from '../types/roadshadow';

type TrendGranularity = 'daily' | 'weekly' | 'monthly';

export function DashboardPage() {
  const {
    selectedProjectId,
    globalSearch,
    isDemoMode,
    videos,
    conflictEvents,
    locations,
    processingJobs,
    reports,
    projects,
  } = useRoadshadow();
  const navigate = useNavigate();

  const [dateRangeDays, setDateRangeDays] = useState<'all' | '7' | '14' | '30'>('all');
  const [trendView, setTrendView] = useState<TrendGranularity>('daily');

  const scopedVideos = useMemo(
    () =>
      videos.filter((v) =>
        selectedProjectId === 'ALL' ? true : v.projectId === selectedProjectId
      ),
    [videos, selectedProjectId]
  );

  const scopedLocations = useMemo(
    () =>
      locations.filter((l) =>
        selectedProjectId === 'ALL' ? true : l.projectId === selectedProjectId
      ),
    [locations, selectedProjectId]
  );

  const scopedJobs = useMemo(
    () =>
      processingJobs.filter((j) =>
        selectedProjectId === 'ALL' ? true : j.projectId === selectedProjectId
      ),
    [processingJobs, selectedProjectId]
  );

  const scopedReports = useMemo(
    () =>
      reports.filter((r) =>
        selectedProjectId === 'ALL' ? true : r.projectId === selectedProjectId
      ),
    [reports, selectedProjectId]
  );

  const scopedEvents = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    const nowMs = Date.now();
    const maxAgeMs =
      dateRangeDays === 'all' ? Infinity : Number(dateRangeDays) * 24 * 60 * 60 * 1000;

    return conflictEvents.filter((ev) => {
      if (selectedProjectId !== 'ALL' && ev.projectId !== selectedProjectId) return false;
      if (maxAgeMs !== Infinity) {
        const t = new Date(ev.occurredAt).getTime();
        if (!Number.isNaN(t) && Math.abs(nowMs - t) > maxAgeMs) return false;
      }
      if (q) {
        const locName = locations.find((l) => l.id === ev.locationId)?.name.toLowerCase() ?? '';
        const match =
          ev.conflictType.toLowerCase().includes(q) ||
          ev.evidenceSummary.toLowerCase().includes(q) ||
          locName.includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [conflictEvents, selectedProjectId, dateRangeDays, globalSearch, locations]);

  // KPI calculations strictly from real database/active workspace records
  const fingerprints = useMemo(
    () => buildConflictFingerprints(scopedEvents, scopedLocations),
    [scopedEvents, scopedLocations]
  );

  const kpis = useMemo(() => {
    const nonFalse = scopedEvents.filter((e) => e.validationStatus !== 'False positive');
    const trackedFromVideos = scopedVideos.reduce(
      (sum, v) => sum + (v.trajectories?.length ?? 0),
      0
    );
    const completedJobs = scopedJobs.filter((j) => j.status === 'Completed');
    const trackedFromJobs = completedJobs.reduce((sum, j) => sum + (j.trackingCount ?? 0), 0);
    const timedJobs = completedJobs.filter((j) => (j.processingTimeMs ?? 0) > 0);
    const avgProcessingSec =
      timedJobs.length > 0
        ? Number(
            (
              timedJobs.reduce((sum, j) => sum + j.processingTimeMs, 0) /
              timedJobs.length /
              1000
            ).toFixed(1)
          )
        : null;

    return {
      totalVideos: scopedVideos.filter((v) => v.status === 'Completed').length,
      totalStoredVideos: scopedVideos.length,
      totalEvents: nonFalse.length,
      critical: nonFalse.filter((e) => e.riskCategory === 'Critical').length,
      high: nonFalse.filter((e) => e.riskCategory === 'High').length,
      medium: nonFalse.filter((e) => e.riskCategory === 'Medium').length,
      low: nonFalse.filter((e) => e.riskCategory === 'Low').length,
      activeLocations: scopedLocations.length,
      pendingReviews: scopedEvents.filter((e) => e.validationStatus === 'Pending review').length,
      trackedRoadUsers: Math.max(trackedFromVideos, trackedFromJobs),
      fingerprintCount: fingerprints.length,
      avgProcessingSec,
    };
  }, [scopedEvents, scopedVideos, scopedLocations, scopedJobs, fingerprints]);

  // Vehicle & Road-User Category Distribution across tracked trajectories & events
  const vehicleCategoryData = useMemo(() => {
    const labels: Record<string, string> = {
      car: 'Cars',
      motorcycle: 'Motorcycles',
      scooter: 'Scooters',
      auto_rickshaw: 'Auto-Rickshaws',
      bus: 'Buses',
      truck: 'Trucks',
      bicycle: 'Bicycles',
      person: 'Pedestrians',
      other_vehicle: 'Other',
    };
    const counts = new Map<string, number>();
    for (const v of scopedVideos) {
      if (v.trajectories && v.trajectories.length > 0) {
        for (const traj of v.trajectories) {
          counts.set(traj.objectClass, (counts.get(traj.objectClass) ?? 0) + 1);
        }
      } else if (v.detectionsSummary?.by_class) {
        for (const [cls, val] of Object.entries(v.detectionsSummary.by_class)) {
          const num = Number(val || 0);
          if (num > 0) {
            counts.set(cls, (counts.get(cls) ?? 0) + num);
          }
        }
      }
    }
    if (counts.size === 0) {
      for (const ev of scopedEvents) {
        for (const u of ev.roadUsers) {
          counts.set(u, (counts.get(u) ?? 0) + 1);
        }
      }
    }
    return Array.from(counts.entries())
      .map(([cls, count]) => ({
        category: labels[cls] || cls,
        count,
      }))
      .sort((a, b) => b.count - a.count);
  }, [scopedVideos, scopedEvents]);

  const geminiAnalyzedVideos = useMemo(
    () =>
      scopedVideos
        .filter((v) => Boolean(v.geminiAnalysis))
        .sort((a, b) =>
          (b.geminiAnalysis?.analyzed_at || b.updatedAt || b.createdAt).localeCompare(
            a.geminiAnalysis?.analyzed_at || a.updatedAt || a.createdAt
          )
        ),
    [scopedVideos]
  );

  // 1, 2, 3. Daily / Weekly / Monthly conflict trend
  const trendData = useMemo(() => {
    const map = new Map<string, number>();
    for (const ev of scopedEvents) {
      const d = new Date(ev.occurredAt);
      if (Number.isNaN(d.getTime())) continue;
      let key = '';
      if (trendView === 'daily') {
        key = d.toISOString().slice(5, 10); // MM-DD
      } else if (trendView === 'weekly') {
        const weekNum = Math.ceil(d.getDate() / 7);
        key = `${d.toLocaleString('en-US', { month: 'short' })} W${weekNum}`;
      } else {
        key = d.toLocaleString('en-US', { month: 'short', year: '2-digit' });
      }
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, events]) => ({ label, events }));
  }, [scopedEvents, trendView]);

  // 4. Risk category distribution
  const riskDistData = useMemo(
    () =>
      (['Critical', 'High', 'Medium', 'Low'] as RiskCategory[]).map((cat) => ({
        name: cat,
        value: scopedEvents.filter((e) => e.riskCategory === cat).length,
        color: getRiskColorHex(cat),
      })),
    [scopedEvents]
  );

  // 5. Conflict type distribution
  const conflictTypeData = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ev of scopedEvents) {
      counts.set(ev.conflictType, (counts.get(ev.conflictType) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([type, count]) => ({
        type: type.length > 24 ? `${type.slice(0, 22)}…` : type,
        fullType: type,
        count,
      }))
      .sort((a, b) => b.count - a.count);
  }, [scopedEvents]);

  // 6. Road-user interaction distribution
  const roadUserData = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ev of scopedEvents) {
      const combo = [...new Set(ev.roadUsers)]
        .sort()
        .map((u) => u.replace('_', ' '))
        .join(' + ');
      counts.set(combo, (counts.get(combo) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([combo, count]) => ({ combo, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 6);
  }, [scopedEvents]);

  // 7. Location comparison & High-risk locations table
  const locationSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        locationId: string;
        name: string;
        city: string;
        count: number;
        highestRisk: RiskCategory;
        dominantConflict: string;
        lastAnalyzed: string;
        typeCounts: Record<string, number>;
      }
    >();

    const riskRank: Record<RiskCategory, number> = {
      Low: 1,
      Medium: 2,
      High: 3,
      Critical: 4,
    };

    for (const loc of scopedLocations) {
      map.set(loc.id, {
        locationId: loc.id,
        name: loc.name,
        city: loc.city,
        count: 0,
        highestRisk: 'Low',
        dominantConflict: 'None recorded',
        lastAnalyzed: loc.updatedAt,
        typeCounts: {},
      });
    }

    for (const ev of scopedEvents) {
      const row = map.get(ev.locationId);
      if (!row) continue;
      row.count += 1;
      if (riskRank[ev.riskCategory] > riskRank[row.highestRisk]) {
        row.highestRisk = ev.riskCategory;
      }
      row.typeCounts[ev.conflictType] = (row.typeCounts[ev.conflictType] ?? 0) + 1;
      if (ev.occurredAt > row.lastAnalyzed) row.lastAnalyzed = ev.occurredAt;
    }

    return Array.from(map.values())
      .map((row) => {
        const sortedTypes = Object.entries(row.typeCounts).sort((a, b) => b[1] - a[1]);
        return {
          ...row,
          dominantConflict: sortedTypes[0]?.[0] ?? 'No conflicts recorded',
          shortName: row.name.length > 20 ? `${row.name.slice(0, 18)}…` : row.name,
        };
      })
      .sort((a, b) => b.count - a.count);
  }, [scopedLocations, scopedEvents]);

  // 8. Time-of-day analysis
  const timeOfDayData = useMemo(() => {
    const slots = [
      { label: '06–09', min: 6, max: 9, count: 0 },
      { label: '09–12', min: 9, max: 12, count: 0 },
      { label: '12–15', min: 12, max: 15, count: 0 },
      { label: '15–18', min: 15, max: 18, count: 0 },
      { label: '18–21', min: 18, max: 21, count: 0 },
      { label: '21–06', min: 21, max: 24, count: 0 },
    ];
    for (const ev of scopedEvents) {
      const h = new Date(ev.occurredAt).getHours();
      if (Number.isNaN(h)) continue;
      const slot =
        slots.find((s) => h >= s.min && h < s.max) ?? slots[slots.length - 1];
      slot.count += 1;
    }
    return slots;
  }, [scopedEvents]);

  const activeProjectName =
    selectedProjectId === 'ALL'
      ? 'All Active Projects'
      : projects.find((p) => p.id === selectedProjectId)?.name || 'Selected Project';

  const [rspiLocationId, setRspiLocationId] = useState<string>('ALL');
  const priorityIndex = useMemo(() => {
    const loc =
      rspiLocationId === 'ALL'
        ? null
        : scopedLocations.find((l) => l.id === rspiLocationId) ?? null;
    const evs = loc ? scopedEvents.filter((e) => e.locationId === loc.id) : scopedEvents;
    const fps = loc ? fingerprints.filter((f) => f.locationId === loc.id) : fingerprints;
    const vids = loc ? scopedVideos.filter((v) => v.locationId === loc.id) : scopedVideos;
    return computeRoadSafetyPriorityIndex({
      location: loc,
      events: evs,
      fingerprints: fps,
      videos: vids,
      totalSiteCountForComparison: loc ? 1 : scopedLocations.length,
    });
  }, [rspiLocationId, scopedLocations, scopedEvents, fingerprints, scopedVideos]);

  // Empty State when there is no actual data in live workspace
  if (scopedVideos.length === 0 && scopedEvents.length === 0) {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-[#25364A]">Safety Intelligence Dashboard</h1>
            <p className="text-sm text-[#5E7185] mt-1">
              {activeProjectName} · No analysed footage recorded yet
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/upload')}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#F28C38] hover:bg-[#D97322] text-white text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" />
            Upload First Video
          </button>
        </div>

        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-10 text-center max-w-2xl mx-auto">
          <div className="w-12 h-12 rounded-lg bg-[#E9EEF3] border border-[#D5DEE7] flex items-center justify-center mx-auto text-[#16A6B6]">
            <Video className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-semibold text-[#25364A] mt-4">
            No Traffic Videos Analysed Yet
          </h2>
          <p className="text-sm text-[#5E7185] mt-2 leading-relaxed max-w-lg mx-auto">
            ROADSHADOW never displays fabricated totals as live data. Start by creating a project and road location, uploading your first MP4/MOV/WebM traffic clip, or switching to Demonstration Mode to inspect the Anand pilot dataset.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => navigate('/upload')}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#F28C38] hover:bg-[#D97322] text-white text-sm font-medium rounded-md transition-colors"
            >
              <Upload className="w-4 h-4" />
              Upload Traffic Footage
            </button>
            <button
              type="button"
              onClick={() => navigate('/locations')}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#E9EEF3] hover:bg-[#DCE4EC] border border-[#D5DEE7] text-[#25364A] text-sm font-medium rounded-md transition-colors"
            >
              <MapPin className="w-4 h-4" />
              Register Road Location
            </button>
            <button
              type="button"
              onClick={() => navigate('/demo')}
              className="inline-flex items-center gap-2 px-4 py-2 bg-[#E9EEF3] hover:bg-[#DCE4EC] border border-[#F28C38]/40 text-[#16A6B6] text-sm font-medium rounded-md transition-colors"
            >
              Open Demonstration Mode
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Title + Date Filter Controls */}
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#25364A]">Safety Intelligence Dashboard</h1>
          <p className="text-sm text-[#5E7185] mt-1">
            {activeProjectName}
            <span aria-hidden="true"> · </span>
            <span>{isDemoMode ? 'Demonstration Dataset (Anand Pilot)' : 'Local SQLite (WAL) Persistent Workspace'}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Date range filter"
            className="inline-flex items-center bg-[#E9EEF3] border border-[#D5DEE7] rounded-md p-0.5"
          >
            {(
              [
                { id: 'all', label: 'All Dates' },
                { id: '30', label: '30 Days' },
                { id: '14', label: '14 Days' },
                { id: '7', label: '7 Days' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDateRangeDays(opt.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  dateRangeDays === opt.id
                    ? 'bg-[#F28C38] text-white'
                    : 'text-[#5E7185] hover:text-[#25364A]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => navigate('/upload')}
            className="inline-flex items-center gap-2 px-4 py-2 bg-[#F28C38] hover:bg-[#D97322] text-white text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" />
            Upload Video
          </button>
        </div>
      </div>

      {/* 6.1 Summary KPI Grid (10 real operational metrics) */}
      <section aria-label="Key safety metrics" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-[#5E7185]">
            <span>Videos Analysed</span>
            <Video className="w-4 h-4 text-[#16A6B6]" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#25364A] mt-2">
            {kpis.totalVideos}
          </p>
          <p className="text-[11px] font-mono text-[#5E7185] mt-0.5">
            {kpis.totalStoredVideos} stored ·{' '}
            {kpis.avgProcessingSec !== null ? `avg ${kpis.avgProcessingSec}s` : 'avg N/A'}
          </p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-[#5E7185]">
            <span>Tracked Road Users</span>
            <Users className="w-4 h-4 text-[#16A6B6]" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#25364A] mt-2">
            {kpis.trackedRoadUsers}
          </p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-[#5E7185]">
            <span>Conflict Events</span>
            <AlertTriangle className="w-4 h-4 text-[#16A6B6]" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#25364A] mt-2">
            {kpis.totalEvents}
          </p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-[#5E7185]">
            <span>Conflict Fingerprints</span>
            <Fingerprint className="w-4 h-4 text-[#16A6B6]" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#25364A] mt-2">
            {kpis.fingerprintCount}
          </p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-[#DC5555]">
            <span>Critical Risk</span>
            <AlertOctagon className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#25364A] mt-2">
            {kpis.critical}
          </p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-[#F28C38]">
            <span>High Risk</span>
            <AlertTriangle className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#25364A] mt-2">
            {kpis.high}
          </p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-[#E8A23B]">
            <span>Medium Risk</span>
            <Info className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#25364A] mt-2">
            {kpis.medium}
          </p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-[#279B69]">
            <span>Low Risk</span>
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#25364A] mt-2">
            {kpis.low}
          </p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-[#5E7185]">
            <span>Monitored Sites</span>
            <MapPin className="w-4 h-4 text-[#16A6B6]" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#25364A] mt-2">
            {kpis.activeLocations}
          </p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-4">
          <div className="flex items-center justify-between text-xs text-[#5E7185]">
            <span>Pending Reviews</span>
            <Clock className="w-4 h-4 text-[#E8A23B]" aria-hidden="true" />
          </div>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#25364A] mt-2">
            {kpis.pendingReviews}
          </p>
        </div>
      </section>

      {/* Feature 6: Road Safety Priority Index (Observed-Footage Triage) */}
      <section
        aria-label="Road Safety Priority Index"
        data-testid="rspi-section"
        className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-xl p-5 shadow-2xs space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-bold text-[#25364A]">
                Road Safety Priority Index
              </h2>
              <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#E9EEF3] text-[#25364A] border border-[#D5DEE7]">
                {priorityIndex.label}
              </span>
              <span className="text-[11px] font-mono px-2 py-0.5 rounded-full bg-[#16A6B6]/10 text-[#16A6B6] border border-[#16A6B6]/25">
                Calibration: {priorityIndex.calibrationStatus.replace('_', ' ')}
              </span>
            </div>
            <p className="text-xs text-[#5E7185] mt-1">
              {priorityIndex.methodologySummary}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <label htmlFor="rspi-loc-select" className="sr-only">
              Filter Priority Index by Junction
            </label>
            <select
              id="rspi-loc-select"
              value={rspiLocationId}
              onChange={(e) => setRspiLocationId(e.target.value)}
              className="bg-[#F4F7FA] border border-[#D5DEE7] text-[#25364A] text-xs font-medium rounded-lg px-3 py-1.5"
            >
              <option value="ALL">All Scoped Junctions ({scopedLocations.length})</option>
              {scopedLocations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
          <div className="lg:col-span-4 p-4 rounded-xl bg-[#F4F7FA] border border-[#D5DEE7] space-y-2">
            <p className="text-xs font-medium text-[#5E7185]">{priorityIndex.locationName}</p>
            <div className="flex items-baseline gap-3">
              <span className="text-4xl font-extrabold font-mono tabular-nums text-[#25364A]">
                {priorityIndex.score}
              </span>
              <span className="text-sm font-mono text-[#5E7185]">/ 100</span>
              <RiskIndicator category={priorityIndex.band} compact />
            </div>
            <div className="w-full h-2.5 rounded-full bg-[#E9EEF3] overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${priorityIndex.score}%`,
                  backgroundColor: getRiskColorHex(priorityIndex.band),
                }}
              />
            </div>
            <div className="grid grid-cols-3 gap-2 pt-2 text-[11px] font-mono text-[#5E7185]">
              <div>
                <span className="block text-[#25364A] font-semibold">
                  {priorityIndex.analyzedFrames}
                </span>
                Frames
              </div>
              <div>
                <span className="block text-[#25364A] font-semibold">
                  {priorityIndex.analyzedDurationSec}s
                </span>
                Duration
              </div>
              <div>
                <span className="block text-[#25364A] font-semibold">
                  {priorityIndex.analyzedVideoCount}
                </span>
                Clips
              </div>
            </div>
          </div>

          <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {priorityIndex.factors.map((f) => (
              <div
                key={f.key}
                className="p-3 rounded-lg bg-[#F4F7FA] border border-[#D5DEE7] space-y-1.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-[#25364A]">
                    {f.label} ({f.weightPct}%)
                  </span>
                  <span className="font-mono font-semibold text-[#16A6B6]">
                    {f.normalizedScore}/100
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-[#E9EEF3] overflow-hidden">
                  <div
                    className="h-full bg-[#16A6B6] rounded-full"
                    style={{ width: `${f.normalizedScore}%` }}
                  />
                </div>
                <p className="text-[11px] text-[#5E7185] leading-snug">{f.detail}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-[#D5DEE7] text-[11px] text-[#5E7185]">
          <span>{priorityIndex.limitationDisclosure}</span>
          <span className="font-mono text-[#25364A] shrink-0">
            Comparability: {priorityIndex.comparabilityStatus} — {priorityIndex.comparabilityNote}
          </span>
        </div>
      </section>

      {/* Latest Gemini AI Video Analysis Insights */}
      <section
        aria-label="Latest AI Video Analysis Insights"
        data-testid="dashboard-gemini-insights"
        className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#25364A] flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-[#16A6B6]" aria-hidden="true" />
              Latest AI Video Analysis Insights
            </h2>
            <p className="text-xs text-[#5E7185]">
              Structured Gemini multimodal analysis summaries, detected objects, and clickable timestamps from uploaded footage
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/upload')}
            className="text-xs font-medium text-[#16A6B6] hover:underline whitespace-nowrap"
          >
            Analyse New Video
          </button>
        </div>

        {geminiAnalyzedVideos.length === 0 ? (
          <div className="p-4 rounded-md bg-[#E9EEF3] border border-[#D5DEE7] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-[#5E7185] leading-relaxed">
              No uploaded clips in this project have been analysed by the Gemini AI video pipeline yet. Upload an MP4, MOV, or WebM clip to view structured AI summaries, object counts, and timestamped moments here.
            </p>
            <button
              type="button"
              onClick={() => navigate('/upload')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#F28C38] hover:bg-[#D97322] text-white text-xs font-medium rounded-md whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Clip
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {geminiAnalyzedVideos.slice(0, 2).map((vid) => {
              const ga = vid.geminiAnalysis!;
              return (
                <div
                  key={vid.id}
                  className="p-4 rounded-md bg-[#E9EEF3] border border-[#D5DEE7] space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => navigate(`/video-analysis/${vid.id}`)}
                        className="text-sm font-semibold text-[#25364A] hover:text-[#16A6B6] truncate block text-left"
                      >
                        {vid.title}
                      </button>
                      <p className="text-[11px] font-mono text-[#5E7185] mt-0.5">
                        {ga.model_version} · {vid.durationSec}s · {ga.events.length} timeline events
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate(`/video-analysis/${vid.id}`)}
                      className="text-xs text-[#16A6B6] hover:underline whitespace-nowrap shrink-0"
                    >
                      Open Analysis
                    </button>
                  </div>

                  <p className="text-xs text-[#25364A] leading-relaxed">{ga.video_summary}</p>

                  {ga.detected_objects.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {ga.detected_objects.slice(0, 6).map((obj, idx) => (
                        <span
                          key={`${obj.label}-${idx}`}
                          className="px-2 py-0.5 rounded bg-[#FFFFFF] border border-[#D5DEE7] text-[11px] font-mono text-[#25364A]"
                        >
                          {obj.label}: ~{obj.count_estimate}
                        </span>
                      ))}
                    </div>
                  )}

                  {(ga.important_moments.length > 0 || ga.events.length > 0) && (
                    <div className="pt-2 border-t border-[#D5DEE7] space-y-1.5">
                      <p className="text-[11px] font-medium text-[#5E7185]">
                        Key Timestamps (click to jump):
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {(ga.important_moments.length > 0
                          ? ga.important_moments.slice(0, 3).map((m) => ({
                              ts: m.timestamp,
                              sec: m.timestamp_sec,
                              label: m.description,
                            }))
                          : ga.events.slice(0, 3).map((ev) => ({
                              ts: ev.timestamp_start,
                              sec: ev.timestamp_start_sec,
                              label: ev.event,
                            }))
                        ).map((item, idx) => (
                          <button
                            key={`${item.ts}-${idx}`}
                            type="button"
                            onClick={() =>
                              navigate(`/video-analysis/${vid.id}?t=${item.sec}`)
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#FFFFFF] hover:bg-[#DCE4EC] border border-[#F28C38]/40 text-[11px] text-[#25364A] max-w-full"
                          >
                            <span className="font-mono text-[#16A6B6] shrink-0">@{item.ts}</span>
                            <span className="truncate max-w-[200px]">{item.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 6.2 Charts Section — Row 1: Trend (Daily/Weekly/Monthly) + Risk Category Distribution */}
      <section className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="text-base font-semibold text-[#25364A]">Conflict Event Trend</h2>
              <p className="text-xs text-[#5E7185]">
                Switch between daily, weekly, and monthly observed conflict counts
              </p>
            </div>
            <div
              role="group"
              aria-label="Trend granularity"
              className="inline-flex bg-[#E9EEF3] border border-[#D5DEE7] rounded-md p-0.5"
            >
              {(['daily', 'weekly', 'monthly'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setTrendView(g)}
                  className={`px-2.5 py-1 text-xs font-medium rounded capitalize transition-colors ${
                    trendView === g
                      ? 'bg-[#F28C38] text-white'
                      : 'text-[#5E7185] hover:text-[#25364A]'
                  }`}
                >
                  {g}
                </button>
              ))}
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#D5DEE7" />
                <XAxis dataKey="label" stroke="#5E7185" fontSize={12} />
                <YAxis allowDecimals={false} stroke="#5E7185" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#E9EEF3',
                    borderColor: '#D5DEE7',
                    color: '#25364A',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="events"
                  name="Potential Conflicts"
                  stroke="#F28C38"
                  fill="#F28C38"
                  fillOpacity={0.2}
                  strokeWidth={2}
                  isAnimationActive={false}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-5 flex flex-col">
          <div>
            <h2 className="text-base font-semibold text-[#25364A]">Risk Category Distribution</h2>
            <p className="text-xs text-[#5E7185]">
              Provisional risk bands (not accident probability)
            </p>
          </div>

          <div className="h-52 w-full mt-2">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={riskDistData}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={48}
                  outerRadius={78}
                  paddingAngle={2}
                  isAnimationActive={false}
                >
                  {riskDistData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#E9EEF3',
                    borderColor: '#D5DEE7',
                    color: '#25364A',
                    fontSize: '12px',
                  }}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-2 gap-2 mt-auto pt-2 border-t border-[#D5DEE7]">
            {riskDistData.map((item) => (
              <div key={item.name} className="flex items-center justify-between text-xs">
                <RiskIndicator category={item.name as RiskCategory} compact />
                <span className="font-mono tabular-nums text-[#25364A]">{item.value}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 6.2 Charts Section — Row 2: Conflict Types, Road-User Interactions, Location Comparison, Time-of-Day */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-5">
          <h2 className="text-base font-semibold text-[#25364A]">Conflict Type Distribution</h2>
          <p className="text-xs text-[#5E7185] mb-4">
            Frequency by detected interaction classification
          </p>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={conflictTypeData}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 8, bottom: 4 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#D5DEE7" horizontal={false} />
                <XAxis type="number" allowDecimals={false} stroke="#5E7185" fontSize={12} />
                <YAxis type="category" dataKey="type" stroke="#5E7185" fontSize={11} width={168} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#E9EEF3',
                    borderColor: '#D5DEE7',
                    color: '#25364A',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" name="Events" fill="#F28C38" radius={[0, 4, 4, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-5">
          <h2 className="text-base font-semibold text-[#25364A]">Road-User Interaction Distribution</h2>
          <p className="text-xs text-[#5E7185] mb-4">
            Primary road-user pairings involved in candidate near-misses
          </p>
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={roadUserData} margin={{ top: 4, right: 12, left: -16, bottom: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#D5DEE7" />
                <XAxis dataKey="combo" stroke="#5E7185" fontSize={11} interval={0} angle={-12} textAnchor="end" />
                <YAxis allowDecimals={false} stroke="#5E7185" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#E9EEF3',
                    borderColor: '#D5DEE7',
                    color: '#25364A',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" name="Interactions" fill="#16A6B6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-5">
          <h2 className="text-base font-semibold text-[#25364A]">Location Comparison</h2>
          <p className="text-xs text-[#5E7185] mb-4">
            Observed candidate conflict count across monitored sites
          </p>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={locationSummary} margin={{ top: 4, right: 12, left: -16, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#D5DEE7" />
                <XAxis dataKey="shortName" stroke="#5E7185" fontSize={11} />
                <YAxis allowDecimals={false} stroke="#5E7185" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#E9EEF3',
                    borderColor: '#D5DEE7',
                    color: '#25364A',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" name="Events" fill="#F28C38" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-5">
          <h2 className="text-base font-semibold text-[#25364A]">Time-of-Day Analysis</h2>
          <p className="text-xs text-[#5E7185] mb-4">
            Conflict concentration across 3-hour urban traffic periods
          </p>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={timeOfDayData} margin={{ top: 4, right: 12, left: -16, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#D5DEE7" />
                <XAxis dataKey="label" stroke="#5E7185" fontSize={12} />
                <YAxis allowDecimals={false} stroke="#5E7185" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#E9EEF3',
                    borderColor: '#D5DEE7',
                    color: '#25364A',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" name="Events" fill="#F28C38" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </section>

      {/* Road-User & Vehicle Category Distribution + Video Evidence Thumbnails */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-5 bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-5">
          <h2 className="text-base font-semibold text-[#25364A]">Vehicle &amp; Road-User Category Mix</h2>
          <p className="text-xs text-[#5E7185] mb-4">
            Tracked road-user classes across analysed clips (Indian mixed-traffic taxonomy)
          </p>
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={vehicleCategoryData} margin={{ top: 4, right: 12, left: -16, bottom: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#D5DEE7" />
                <XAxis dataKey="category" stroke="#5E7185" fontSize={11} interval={0} angle={-15} textAnchor="end" />
                <YAxis allowDecimals={false} stroke="#5E7185" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#E9EEF3',
                    borderColor: '#D5DEE7',
                    color: '#25364A',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" name="Tracked Count" fill="#279B69" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="xl:col-span-7 bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#25364A]">Video Evidence Thumbnails</h2>
              <p className="text-xs text-[#5E7185]">
                Open any analysed video clip to inspect bounding boxes, trajectories, and PET/TTC metrics
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/video-analysis')}
              className="text-xs font-medium text-[#16A6B6] hover:underline whitespace-nowrap"
            >
              Video Analysis
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {scopedVideos.slice(0, 6).map((vid) => {
              const vidEventCount = scopedEvents.filter((e) => e.videoId === vid.id).length;
              return (
                <button
                  key={vid.id}
                  type="button"
                  onClick={() => navigate(`/video-analysis/${vid.id}`)}
                  className="text-left rounded-md overflow-hidden bg-[#E9EEF3] border border-[#D5DEE7] hover:border-[#F28C38] transition-colors group"
                >
                  <div className="relative aspect-[16/9] bg-[#F4F7FA] overflow-hidden">
                    {withMediaToken(vid.posterUrl) ? (
                      <img
                        src={withMediaToken(vid.posterUrl)}
                        alt={vid.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[#16A6B6]">
                        <Video className="w-6 h-6" />
                      </div>
                    )}
                    <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-[#F4F7FA]/85 text-[10px] font-mono tabular-nums text-[#25364A]">
                      {vid.durationSec}s · {vid.status === 'Failed' ? 'AI Failed' : `${vidEventCount} ev`}
                    </span>
                  </div>
                  <div className="p-2.5">
                    <p className="text-xs font-medium text-[#25364A] truncate">{vid.title}</p>
                    <p className="text-[11px] font-mono text-[#5E7185] mt-0.5">
                      {vid.recordingDate} · {vid.recordingTime}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* 6.4 High-Risk Locations Table + 6.3 Recent Activity */}
      <section className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg overflow-hidden">
          <div className="p-5 border-b border-[#D5DEE7] flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-[#25364A]">Monitored High-Risk Locations</h2>
              <p className="text-xs text-[#5E7185]">
                Select any road location to inspect site coordinates, cameras, and conflict evidence
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/risk-map')}
              className="text-xs font-medium text-[#16A6B6] hover:underline whitespace-nowrap"
            >
              Open Risk Map
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#D5DEE7] bg-[#E9EEF3] text-xs text-[#5E7185]">
                  <th className="py-3 px-4 font-medium">Location</th>
                  <th className="py-3 px-4 font-medium text-right">Events</th>
                  <th className="py-3 px-4 font-medium">Dominant Conflict</th>
                  <th className="py-3 px-4 font-medium">Peak Risk</th>
                  <th className="py-3 px-4 font-medium">Last Analysed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D5DEE7] text-sm">
                {locationSummary.map((loc) => (
                  <tr
                    key={loc.locationId}
                    className="hover:bg-[#E9EEF3]/60 transition-colors"
                  >
                    <td className="py-3 px-4">
                      <button
                        type="button"
                        onClick={() => navigate(`/locations?selected=${loc.locationId}`)}
                        className="text-left font-medium text-[#25364A] hover:text-[#16A6B6] transition-colors"
                      >
                        {loc.name}
                      </button>
                      <p className="text-xs text-[#5E7185]">{loc.city}</p>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#25364A]">
                      {loc.count}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#5E7185]">{loc.dominantConflict}</td>
                    <td className="py-3 px-4">
                      <RiskIndicator category={loc.highestRisk} compact />
                    </td>
                    <td className="py-3 px-4 text-xs font-mono tabular-nums text-[#5E7185] whitespace-nowrap">
                      {loc.lastAnalyzed.slice(0, 10)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* 6.3 Recent Activity */}
        <div className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#25364A]">Recent Activity</h2>
            <button
              type="button"
              onClick={() => navigate('/events')}
              className="text-xs font-medium text-[#16A6B6] hover:underline"
            >
              All Events
            </button>
          </div>

          <div className="space-y-3">
            {scopedJobs.slice(0, 2).map((job) => {
              const vid = scopedVideos.find((v) => v.id === job.videoId);
              return (
                <button
                  key={job.id}
                  type="button"
                  onClick={() => navigate(`/video-analysis/${job.videoId}`)}
                  className="w-full text-left p-3 rounded-md bg-[#E9EEF3] border border-[#D5DEE7] hover:border-[#F28C38]/60 transition-colors"
                >
                  <div className="flex items-center justify-between text-xs text-[#5E7185]">
                    <span>Video Processing · {job.status}</span>
                    <span className="font-mono tabular-nums">{job.conflictCount} events</span>
                  </div>
                  <p className="text-sm font-medium text-[#25364A] mt-1 truncate">
                    {vid?.title || job.videoId}
                  </p>
                </button>
              );
            })}

            {scopedEvents.slice(0, 3).map((ev) => (
              <button
                key={ev.id}
                type="button"
                onClick={() => navigate(`/events?eventId=${ev.id}`)}
                className="w-full text-left p-3 rounded-md bg-[#E9EEF3] border border-[#D5DEE7] hover:border-[#F28C38]/60 transition-colors"
              >
                <div className="flex items-center justify-between gap-2">
                  <RiskIndicator category={ev.riskCategory} score={ev.riskScore} compact />
                  <span className="text-[11px] text-[#5E7185]">{ev.validationStatus}</span>
                </div>
                <p className="text-sm font-medium text-[#25364A] mt-1 truncate">
                  {ev.conflictType}
                </p>
              </button>
            ))}

            {scopedReports.slice(0, 1).map((rep) => (
              <button
                key={rep.id}
                type="button"
                onClick={() => navigate('/reports')}
                className="w-full text-left p-3 rounded-md bg-[#E9EEF3] border border-[#D5DEE7] hover:border-[#F28C38]/60 transition-colors flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="text-xs text-[#5E7185] flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-[#16A6B6]" />
                    Recent Report
                  </p>
                  <p className="text-sm font-medium text-[#25364A] truncate mt-0.5">
                    {rep.title}
                  </p>
                </div>
                <ArrowRight className="w-4 h-4 text-[#5E7185] shrink-0" />
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Feature 7: Grounded AI Road Safety Consultant on Overview */}
      <ConsultantPanel compact />
    </div>
  );
}
