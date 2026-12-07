import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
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
  Camera,
  FileText,
  Fingerprint,
  MapPin,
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
import {
  Button,
  Card,
  ChartWrapper,
  EmptyState,
  PageHeader,
  StatCard,
  Table,
  TableCell,
  TableHead,
  TableRow,
} from '../components/ui';
import { SceneBackground } from '../components/scenes';
import { STAGGER_CONTAINER_VARIANTS, STAGGER_ITEM_VARIANTS } from '../tokens/motionTokens';
import type { RiskCategory } from '../types/roadshadow';

type TrendWindow = '24h' | '7d' | '30d' | 'all';

export function DashboardPage() {
  const {
    selectedProjectId,
    globalSearch,
    isDemoMode,
    videos,
    conflictEvents,
    locations,
    cameras,
    processingJobs,
    reports,
    projects,
  } = useRoadshadow();
  const navigate = useNavigate();
  const prefersReducedMotion = useReducedMotion();

  const [trendWindow, setTrendWindow] = useState<TrendWindow>('all');
  const [rspiLocationId, setRspiLocationId] = useState<string>('ALL');

  const mapPreviewRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const mapLayerRef = useRef<L.LayerGroup | null>(null);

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

  const scopedCameras = useMemo(
    () =>
      cameras.filter((c) =>
        selectedProjectId === 'ALL' ? true : c.projectId === selectedProjectId
      ),
    [cameras, selectedProjectId]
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
      trendWindow === 'all'
        ? Infinity
        : trendWindow === '24h'
          ? 24 * 60 * 60 * 1000
          : trendWindow === '7d'
            ? 7 * 24 * 60 * 60 * 1000
            : 30 * 24 * 60 * 60 * 1000;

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
  }, [conflictEvents, selectedProjectId, trendWindow, globalSearch, locations]);

  const fingerprints = useMemo(
    () => buildConflictFingerprints(scopedEvents, scopedLocations),
    [scopedEvents, scopedLocations]
  );

  const kpis = useMemo(() => {
    const nonFalse = scopedEvents.filter((e) => e.validationStatus !== 'False positive');
    const trackedFromVideos = scopedVideos.reduce(
      (sum, v) => sum + (v.tracks?.length || v.trajectories?.length || 0),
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

    const onlineCameras = scopedCameras.filter((c) => c.status === 'Active').length;

    return {
      totalVideos: scopedVideos.filter((v) => v.status === 'Completed').length,
      totalStoredVideos: scopedVideos.length,
      totalEvents: nonFalse.length,
      critical: nonFalse.filter((e) => e.riskCategory === 'Critical').length,
      high: nonFalse.filter((e) => e.riskCategory === 'High').length,
      medium: nonFalse.filter((e) => e.riskCategory === 'Medium').length,
      low: nonFalse.filter((e) => e.riskCategory === 'Low').length,
      activeLocations: scopedLocations.length,
      activeCameras: scopedCameras.length,
      onlineCameras,
      pendingReviews: scopedEvents.filter((e) => e.validationStatus === 'Pending review').length,
      trackedRoadUsers: Math.max(trackedFromVideos, trackedFromJobs),
      fingerprintCount: fingerprints.length,
      avgProcessingSec,
    };
  }, [scopedEvents, scopedVideos, scopedLocations, scopedCameras, scopedJobs, fingerprints]);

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
          if (num > 0) counts.set(cls, (counts.get(cls) ?? 0) + num);
        }
      }
    }
    if (counts.size === 0) {
      for (const ev of scopedEvents) {
        for (const u of ev.roadUsers) counts.set(u, (counts.get(u) ?? 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .map(([cls, count]) => ({ category: labels[cls] || cls, count }))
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

  // Trend chart data (adapts cleanly across 24H, 7D, 30D, and All from actual event timestamps)
  const trendData = useMemo(() => {
    const map = new Map<string, number>();
    for (const ev of scopedEvents) {
      const d = new Date(ev.occurredAt);
      if (Number.isNaN(d.getTime())) continue;
      const key =
        trendWindow === '24h'
          ? `${String(d.getHours()).padStart(2, '0')}:00`
          : d.toISOString().slice(5, 10);
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([label, events]) => ({ label, events }));
  }, [scopedEvents, trendWindow]);

  const riskDistData = useMemo(
    () =>
      (['Critical', 'High', 'Medium', 'Low'] as RiskCategory[]).map((cat) => ({
        name: cat,
        value: scopedEvents.filter((e) => e.riskCategory === cat).length,
        color: getRiskColorHex(cat),
      })),
    [scopedEvents]
  );

  const conflictTypeData = useMemo(() => {
    const counts = new Map<string, number>();
    for (const ev of scopedEvents) {
      counts.set(ev.conflictType, (counts.get(ev.conflictType) ?? 0) + 1);
    }
    return Array.from(counts.entries())
      .map(([type, count]) => ({
        type: type.length > 22 ? `${type.slice(0, 20)}…` : type,
        fullType: type,
        count,
      }))
      .sort((a, b) => b.count - a.count);
  }, [scopedEvents]);

  const locationSummary = useMemo(() => {
    const map = new Map<
      string,
      {
        locationId: string;
        name: string;
        city: string;
        latitude: number;
        longitude: number;
        count: number;
        highestRisk: RiskCategory;
        dominantConflict: string;
        lastAnalyzed: string;
        typeCounts: Record<string, number>;
      }
    >();
    const riskRank: Record<RiskCategory, number> = { Low: 1, Medium: 2, High: 3, Critical: 4 };

    for (const loc of scopedLocations) {
      map.set(loc.id, {
        locationId: loc.id,
        name: loc.name,
        city: loc.city,
        latitude: loc.latitude,
        longitude: loc.longitude,
        count: 0,
        highestRisk: 'Low',
        dominantConflict: 'No conflicts recorded',
        lastAnalyzed: loc.updatedAt,
        typeCounts: {},
      });
    }

    for (const ev of scopedEvents) {
      const row = map.get(ev.locationId);
      if (!row) continue;
      row.count += 1;
      if (riskRank[ev.riskCategory] > riskRank[row.highestRisk]) row.highestRisk = ev.riskCategory;
      row.typeCounts[ev.conflictType] = (row.typeCounts[ev.conflictType] ?? 0) + 1;
      if (ev.occurredAt > row.lastAnalyzed) row.lastAnalyzed = ev.occurredAt;
    }

    return Array.from(map.values())
      .map((row) => {
        const sortedTypes = Object.entries(row.typeCounts).sort((a, b) => b[1] - a[1]);
        return {
          ...row,
          dominantConflict: sortedTypes[0]?.[0] ?? 'No conflicts recorded',
        };
      })
      .sort((a, b) => b.count - a.count);
  }, [scopedLocations, scopedEvents]);

  const activeProjectName =
    selectedProjectId === 'ALL'
      ? 'All Active Projects'
      : projects.find((p) => p.id === selectedProjectId)?.name || 'Selected Project';

  const latestJob = scopedJobs[0] ?? null;
  const latestVideo = scopedVideos[0] ?? null;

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

  // Embedded Risk Map Preview via Leaflet
  useEffect(() => {
    if (!mapPreviewRef.current || mapInstanceRef.current || scopedLocations.length === 0) return;
    const map = L.map(mapPreviewRef.current, {
      center: [scopedLocations[0].latitude, scopedLocations[0].longitude],
      zoom: 12,
      zoomControl: true,
      scrollWheelZoom: false,
    });
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap contributors',
      maxZoom: 19,
    }).addTo(map);
    mapLayerRef.current = L.layerGroup().addTo(map);
    mapInstanceRef.current = map;

    return () => {
      map.remove();
      mapInstanceRef.current = null;
      mapLayerRef.current = null;
    };
  }, [scopedLocations.length]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    const group = mapLayerRef.current;
    if (!map || !group) return;
    group.clearLayers();
    const bounds: L.LatLngExpression[] = [];
    for (const loc of locationSummary) {
      const hex = loc.count > 0 ? getRiskColorHex(loc.highestRisk) : '#398B78';
      bounds.push([loc.latitude, loc.longitude]);
      const icon = L.divIcon({
        className: 'rs-map-pin',
        html: `<div style="background:${hex};color:#fff;font-family:JetBrains Mono,monospace;font-size:11px;font-weight:600;width:30px;height:30px;border-radius:9999px;border:2px solid #FFFFFF;display:flex;align-items:center;justify-content:center;box-shadow:0 4px 12px rgba(15,61,46,0.3);">${loc.count}</div>`,
        iconSize: [30, 30],
        iconAnchor: [15, 15],
      });
      const marker = L.marker([loc.latitude, loc.longitude], { icon }).addTo(group);
      marker.bindTooltip(`${loc.name} · ${loc.count} conflicts`, { direction: 'top' });
      marker.on('click', () => navigate(`/risk-map`));
    }
    if (bounds.length > 0) {
      map.fitBounds(L.latLngBounds(bounds), { padding: [36, 36], maxZoom: 13 });
    }
  }, [locationSummary, navigate]);

  const prioritizedAlerts = useMemo(() => {
    const rank: Record<RiskCategory, number> = { Critical: 4, High: 3, Medium: 2, Low: 1 };
    return [...scopedEvents]
      .sort((a, b) => rank[b.riskCategory] - rank[a.riskCategory] || b.occurredAt.localeCompare(a.occurredAt))
      .slice(0, 6);
  }, [scopedEvents]);

  if (scopedVideos.length === 0 && scopedEvents.length === 0) {
    return (
      <div className="space-y-6">
        <SceneBackground
          scene="dashboard"
          className="rounded-[24px] border border-[#DCE5DC] px-5 sm:px-7 py-5 sm:py-6 shadow-[0_6px_22px_-12px_rgba(15,61,46,0.08)]"
        >
          <PageHeader
            eyebrow={activeProjectName}
            title="Safety Intelligence Dashboard"
            description="Upload traffic footage or switch to Demonstration Mode to explore trajectories, TTC/PET conflict events, and hotspot maps."
            actions={
              <Button
                variant="primary"
                leftIcon={<Upload className="w-4 h-4" />}
                onClick={() => navigate('/upload')}
              >
                Upload First Video
              </Button>
            }
          />
        </SceneBackground>

        <EmptyState
          icon={<Video className="w-6 h-6" />}
          title="No Traffic Videos Analysed Yet"
          description="ROADSHADOW never displays fabricated totals as live data. Start by registering a monitored road location, uploading MP4/MOV/WebM/AVI footage, or exploring the Anand pilot dataset."
          action={
            <>
              <Button variant="primary" leftIcon={<Upload className="w-4 h-4" />} onClick={() => navigate('/upload')}>
                Upload Traffic Footage
              </Button>
              <Button variant="secondary" leftIcon={<MapPin className="w-4 h-4" />} onClick={() => navigate('/locations')}>
                Register Location
              </Button>
            </>
          }
        />
      </div>
    );
  }

  return (
    <div className="space-y-7">
      <SceneBackground
        scene="dashboard"
        className="rounded-[24px] border border-[#DCE5DC] px-5 sm:px-7 py-5 sm:py-6 shadow-[0_6px_22px_-12px_rgba(15,61,46,0.08)]"
      >
        <PageHeader
          eyebrow={`${activeProjectName} · ${isDemoMode ? 'Demonstration Dataset (Anand Pilot)' : 'Local SQLite (WAL) Persistent Workspace'}`}
          title="Safety Intelligence Dashboard"
          description="Real-time trajectory tracking, TTC/PET near-miss triage, and spatial risk monitoring across your corridor network."
          actions={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => navigate('/reports')}
              leftIcon={<FileText className="w-3.5 h-3.5 text-[#398B78]" />}
            >
              Audit Reports ({scopedReports.length})
            </Button>
          }
        />
      </SceneBackground>

      {/* B. Bright Hero Summary Card (White Surface + Soft Mint Accent + Amber CTA) */}
      <section aria-label="Road safety summary">
        <div className="relative overflow-hidden rounded-[22px] bg-gradient-to-br from-[#FFFFFF] via-[#FFFFFF] to-[#EDF4EC] text-[#344B45] p-6 sm:p-8 shadow-[0_8px_24px_-10px_rgba(52,75,69,0.1)] border border-[#DCE5DC]">
          <svg
            aria-hidden="true"
            viewBox="0 0 360 220"
            className="hidden sm:block absolute right-0 bottom-0 w-72 h-44 opacity-25 pointer-events-none"
          >
            <path d="M 40 220 C 90 140, 180 120, 360 110" stroke="#398B78" strokeWidth="2.5" fill="none" strokeDasharray="7 7" />
            <path d="M 160 220 L 240 20" stroke="#B9D9CC" strokeWidth="2" fill="none" />
            <circle cx="204" cy="116" r="34" stroke="#398B78" strokeWidth="1.5" fill="none" />
            <circle cx="204" cy="116" r="68" stroke="#B9D9CC" strokeWidth="1" fill="none" />
          </svg>

          <div className="relative z-10 grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
            <div className="lg:col-span-7 space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#398B78]">
                YOUR ROAD SAFETY OVERVIEW
              </p>
              <h2 className="text-2xl sm:text-[32px] font-medium tracking-tight text-[#344B45] leading-[1.15]">
                Your latest traffic intelligence and monitoring activity.
              </h2>
              <div className="flex flex-wrap items-center gap-2.5 pt-1 text-xs text-[#52645C]">
                <span className="px-3 py-1 rounded-full bg-[#EDF4EC] border border-[#DCE5DC]">
                  Project: <strong className="font-semibold text-[#344B45]">{activeProjectName}</strong>
                </span>
                <span className="px-3 py-1 rounded-full bg-[#EDF6F3] border border-[#B9D9CC]">
                  Latest Pipeline:{' '}
                  <strong className="font-semibold text-[#398B78]">
                    {latestJob ? `${latestJob.status}` : latestVideo ? `${latestVideo.status}` : 'Ready'}
                  </strong>
                </span>
                <span className="px-3 py-1 rounded-full bg-[#FEF9EC] border border-[#F2DC9F]">
                  Pending Analyst Reviews: <strong className="font-mono font-semibold text-[#7A5810]">{kpis.pendingReviews}</strong>
                </span>
              </div>
            </div>

            <div className="lg:col-span-5 flex flex-col sm:flex-row lg:flex-col xl:flex-row items-start sm:items-center lg:items-end justify-end gap-3">
              <Button
                variant="primary"
                size="lg"
                onClick={() => navigate(latestVideo ? `/video-analysis/${latestVideo.id}` : '/upload')}
                rightIcon={<ArrowRight className="w-4 h-4" />}
              >
                {latestVideo ? 'Inspect Latest Footage' : 'Analyse Footage'}
              </Button>
              <Button
                variant="secondary"
                size="lg"
                onClick={() => navigate('/upload')}
                leftIcon={<Upload className="w-4 h-4 text-[#398B78]" />}
                className="border-[#B9D9CC]"
              >
                Upload Video
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* C. 5 Compact Stat Cards (Staggered 60ms entrance, actual data only) */}
      <motion.section
        aria-label="Key road safety statistics"
        variants={STAGGER_CONTAINER_VARIANTS}
        initial={prefersReducedMotion ? false : 'hidden'}
        animate="visible"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4"
      >
        <motion.div variants={STAGGER_ITEM_VARIANTS}>
          <StatCard
            label="Videos Analysed"
            value={kpis.totalVideos}
            helper={`${kpis.totalStoredVideos} stored · ${kpis.avgProcessingSec !== null ? `avg ${kpis.avgProcessingSec}s` : 'ready'}`}
            tone="forest"
            icon={<Video className="w-4 h-4" />}
            onClick={() => navigate('/videos')}
          />
        </motion.div>
        <motion.div variants={STAGGER_ITEM_VARIANTS}>
          <StatCard
            label="Conflict Events"
            value={kpis.totalEvents}
            helper={`${kpis.fingerprintCount} recurring patterns`}
            tone="high"
            icon={<AlertTriangle className="w-4 h-4 text-[#D97868]" />}
            onClick={() => navigate('/events')}
          />
        </motion.div>
        <motion.div variants={STAGGER_ITEM_VARIANTS}>
          <StatCard
            label="Critical Risks"
            value={kpis.critical}
            helper={`${kpis.high} high · ${kpis.medium} medium`}
            tone="critical"
            icon={<AlertOctagon className="w-4 h-4 text-[#D97868]" />}
            onClick={() => navigate('/events')}
          />
        </motion.div>
        <motion.div variants={STAGGER_ITEM_VARIANTS}>
          <StatCard
            label="Unique Tracks"
            value={kpis.trackedRoadUsers}
            helper="YOLOv8 + ByteTrack IDs"
            tone="low"
            icon={<Users className="w-4 h-4 text-[#398B78]" />}
            onClick={() => navigate('/video-analysis')}
          />
        </motion.div>
        <motion.div variants={STAGGER_ITEM_VARIANTS} className="col-span-2 sm:col-span-1">
          <StatCard
            label="Active Cameras"
            value={kpis.activeCameras}
            helper={`${kpis.activeLocations} monitored corridors`}
            tone="neutral"
            icon={<Camera className="w-4 h-4 text-[#398B78]" />}
            onClick={() => navigate('/cameras')}
          />
        </motion.div>
      </motion.section>

      {/* D. Trend Chart + E. Recent Alerts */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-w-0">
        <ChartWrapper
          eyebrow="Temporal Intelligence"
          title="Conflict Event Trend"
          subtitle="Observed conflict cadence computed from recorded event timestamps"
          className="lg:col-span-8 min-w-0"
          controls={
            <div
              role="group"
              aria-label="Trend time window"
              className="inline-flex bg-[#F5F8F2] border border-[#DCE5DC] rounded-full p-1"
            >
              {(
                [
                  { id: '24h', label: '24H' },
                  { id: '7d', label: '7D' },
                  { id: '30d', label: '30D' },
                  { id: 'all', label: 'ALL' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTrendWindow(opt.id)}
                  className={`px-3 py-1 text-xs font-medium rounded-full transition-colors cursor-pointer ${
                    trendWindow === opt.id
                      ? 'bg-[#398B78] text-[#FFFFFF]'
                      : 'text-[#52645C] hover:text-[#344B45]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          }
        >
          <div className="h-72 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trendData} margin={{ top: 10, right: 12, left: -14, bottom: 0 }}>
                <CartesianGrid strokeDasharray="4 4" stroke="#DCE5DC" vertical={false} />
                <XAxis dataKey="label" stroke="#52645C" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} stroke="#52645C" fontSize={11} tickLine={false} axisLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#FFFFFF',
                    borderColor: '#DCE5DC',
                    borderRadius: '14px',
                    color: '#344B45',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="events"
                  name="Conflict Events"
                  stroke="#398B78"
                  fill="#B9D9CC"
                  fillOpacity={0.35}
                  strokeWidth={2.25}
                  isAnimationActive={!prefersReducedMotion}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </ChartWrapper>

        {/* E. Recent Alerts Panel */}
        <Card tone="white" padding="md" className="lg:col-span-4 min-w-0 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div>
              <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-[#398B78]">
                Priority Triage
              </p>
              <h2 className="text-lg font-medium text-[#344B45]">Recent Alerts</h2>
            </div>
            <button
              type="button"
              onClick={() => navigate('/events')}
              className="text-xs font-medium text-[#344B45] hover:underline cursor-pointer"
            >
              View all &rarr;
            </button>
          </div>

          <div className="space-y-2.5 flex-1">
            {prioritizedAlerts.length === 0 ? (
              <p className="text-xs text-[#52645C] py-6 text-center">No conflict alerts in active scope.</p>
            ) : (
              prioritizedAlerts.map((ev) => {
                const loc = scopedLocations.find((l) => l.id === ev.locationId);
                const dotColor =
                  ev.riskCategory === 'Critical'
                    ? 'bg-[#D97868]'
                    : ev.riskCategory === 'High'
                      ? 'bg-[#D97868]'
                      : ev.riskCategory === 'Medium'
                        ? 'bg-[#E9B94D]'
                        : 'bg-[#398B78]';
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => navigate(`/events?eventId=${ev.id}`)}
                    className="w-full text-left p-3.5 rounded-[18px] bg-[#F5F8F2] border border-[#DCE5DC] hover:border-[#B9D9CC] transition-colors cursor-pointer"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-2 min-w-0">
                        <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${dotColor}`} aria-hidden="true" />
                        <span className="text-xs font-medium text-[#344B45] truncate">
                          {ev.conflictType}
                        </span>
                      </span>
                      <RiskIndicator category={ev.riskCategory} score={ev.riskScore} compact />
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px] text-[#52645C]">
                      <span className="truncate">{loc?.name || 'Corridor location'}</span>
                      <span className="font-mono shrink-0">{ev.occurredAt.slice(0, 10)}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </Card>
      </section>

      {/* F. Risk Map Preview + Side Location List */}
      <section aria-label="Geographic risk map preview">
        <Card tone="white" padding="md" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-[#398B78]">
                Spatial Coverage
              </p>
              <h2 className="text-lg font-medium text-[#344B45]">Corridor Risk Map Preview</h2>
              <p className="text-xs text-[#52645C]">
                Color-coded road corridors and camera placements derived from live workspace locations
              </p>
            </div>
            <Button variant="forest" size="sm" onClick={() => navigate('/risk-map')} rightIcon={<ArrowRight className="w-3.5 h-3.5" />}>
              Full Risk Map
            </Button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-8 rounded-[20px] overflow-hidden border border-[#DCE5DC] relative bg-[#EDF4EC]">
              <div ref={mapPreviewRef} className="h-[320px] w-full z-10 relative" />
              <div className="px-4 py-2 bg-[#F5F8F2] border-t border-[#DCE5DC] flex flex-wrap items-center justify-between gap-2 text-xs text-[#52645C]">
                <span>
                  {scopedLocations.length} corridors · {scopedCameras.length} cameras
                </span>
                <div className="flex items-center gap-2 flex-wrap">
                  {(['Critical', 'High', 'Medium', 'Low'] as RiskCategory[]).map((c) => (
                    <RiskIndicator key={c} category={c} compact />
                  ))}
                </div>
              </div>
            </div>

            <div className="lg:col-span-4 space-y-2.5 max-h-[365px] overflow-y-auto pr-1">
              {locationSummary.map((loc) => (
                <button
                  key={loc.locationId}
                  type="button"
                  onClick={() => navigate(`/locations?selected=${loc.locationId}`)}
                  className="w-full text-left p-3.5 rounded-[18px] bg-[#F5F8F2] border border-[#DCE5DC] hover:border-[#B9D9CC] transition-colors cursor-pointer space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#344B45] truncate">{loc.name}</span>
                    <RiskIndicator category={loc.highestRisk} compact />
                  </div>
                  <p className="text-[11px] text-[#52645C] truncate">{loc.city} · {loc.dominantConflict}</p>
                  <p className="text-[11px] font-mono text-[#398B78]">{loc.count} conflict events</p>
                </button>
              ))}
            </div>
          </div>
        </Card>
      </section>

      {/* Road Safety Priority Index */}
      <section aria-label="Road Safety Priority Index" data-testid="rspi-section">
        <Card tone="white" padding="md" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-lg font-medium text-[#344B45]">Road Safety Priority Index</h2>
                <span className="px-3 py-0.5 rounded-full bg-[#EDF4EC] text-[#344B45] text-xs font-medium">
                  {priorityIndex.label}
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-[#F5F8F2] border border-[#DCE5DC] text-[11px] font-mono text-[#398B78]">
                  Calibration: {priorityIndex.calibrationStatus.replace('_', ' ')}
                </span>
              </div>
              <p className="text-xs text-[#52645C] mt-1">{priorityIndex.methodologySummary}</p>
            </div>
            <select
              id="rspi-loc-select"
              aria-label="Filter Priority Index by Junction"
              value={rspiLocationId}
              onChange={(e) => setRspiLocationId(e.target.value)}
              className="h-9 bg-[#F5F8F2] border border-[#DCE5DC] text-[#344B45] text-xs font-medium rounded-full px-3.5"
            >
              <option value="ALL">All Scoped Junctions ({scopedLocations.length})</option>
              {scopedLocations.map((l) => (
                <option key={l.id} value={l.id}>{l.name}</option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-center">
            <div className="lg:col-span-4 p-5 rounded-[20px] bg-[#F5F8F2] border border-[#DCE5DC] space-y-2.5">
              <p className="text-xs font-medium text-[#52645C]">{priorityIndex.locationName}</p>
              <div className="flex items-baseline gap-2.5">
                <span className="text-4xl font-normal tracking-tight tabular-nums text-[#344B45]">
                  {priorityIndex.score}
                </span>
                <span className="text-sm font-mono text-[#52645C]">/ 100</span>
                <RiskIndicator category={priorityIndex.band} compact />
              </div>
              <div className="w-full h-2 rounded-full bg-[#EDF4EC] overflow-hidden">
                <div
                  className="h-full rounded-full transition-all"
                  style={{ width: `${priorityIndex.score}%`, backgroundColor: getRiskColorHex(priorityIndex.band) }}
                />
              </div>
              <div className="grid grid-cols-3 gap-2 pt-2 text-[11px] font-mono text-[#52645C]">
                <div>
                  <span className="block text-[#344B45] font-medium">{priorityIndex.analyzedFrames}</span>
                  Frames
                </div>
                <div>
                  <span className="block text-[#344B45] font-medium">{priorityIndex.analyzedDurationSec}s</span>
                  Duration
                </div>
                <div>
                  <span className="block text-[#344B45] font-medium">{priorityIndex.analyzedVideoCount}</span>
                  Clips
                </div>
              </div>
            </div>

            <div className="lg:col-span-8 grid grid-cols-1 sm:grid-cols-2 gap-3">
              {priorityIndex.factors.map((f) => (
                <div key={f.key} className="p-3.5 rounded-[18px] bg-[#F5F8F2] border border-[#DCE5DC] space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#344B45]">{f.label} ({f.weightPct}%)</span>
                    <span className="font-mono font-medium text-[#344B45]">{f.normalizedScore}/100</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-[#EDF4EC] overflow-hidden">
                    <div className="h-full bg-[#398B78] rounded-full" style={{ width: `${f.normalizedScore}%` }} />
                  </div>
                  <p className="text-[11px] text-[#52645C] leading-snug">{f.detail}</p>
                </div>
              ))}
            </div>
          </div>
          <p className="text-[11px] text-[#52645C] pt-2 border-t border-[#DCE5DC]">
            {priorityIndex.limitationDisclosure} · Comparability: <span className="text-[#344B45] font-mono">{priorityIndex.comparabilityStatus}</span>
          </p>
        </Card>
      </section>

      {/* Secondary Breakdown Charts & Evidence Video Thumbnails */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-w-0">
        <ChartWrapper
          eyebrow="Category Mix"
          title="Vehicle & Road-User Category Mix"
          subtitle="Tracked road users across analysed footage"
          className="lg:col-span-5 min-w-0"
        >
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={vehicleCategoryData} margin={{ top: 4, right: 12, left: -16, bottom: 16 }}>
                <CartesianGrid strokeDasharray="4 4" stroke="#DCE5DC" vertical={false} />
                <XAxis dataKey="category" stroke="#52645C" fontSize={11} interval={0} angle={-15} textAnchor="end" tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} stroke="#52645C" fontSize={11} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={{ backgroundColor: '#FFFFFF', borderColor: '#DCE5DC', borderRadius: '14px', fontSize: '12px' }} />
                <Bar dataKey="count" name="Tracked Count" fill="#398B78" radius={[8, 8, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartWrapper>

        <Card tone="white" padding="md" className="lg:col-span-7 min-w-0 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-[#398B78]">
                Footage Vault
              </p>
              <h2 className="text-lg font-medium text-[#344B45]">Video Evidence Thumbnails</h2>
            </div>
            <button
              type="button"
              onClick={() => navigate('/video-analysis')}
              className="text-xs font-medium text-[#344B45] hover:underline whitespace-nowrap cursor-pointer"
            >
              Video Analysis &rarr;
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {scopedVideos.slice(0, 6).map((vid) => {
              const vidEventCount = scopedEvents.filter((e) => e.videoId === vid.id).length;
              const thumbUrl = withMediaToken(vid.posterUrl);
              return (
                <button
                  key={vid.id}
                  type="button"
                  onClick={() => navigate(`/video-analysis/${vid.id}`)}
                  className="text-left rounded-[18px] overflow-hidden bg-[#F5F8F2] border border-[#DCE5DC] hover:border-[#B9D9CC] transition-all group cursor-pointer"
                >
                  <div className="relative aspect-[16/9] bg-[#EDF4EC] overflow-hidden">
                    {thumbUrl ? (
                      <img
                        src={thumbUrl}
                        alt={vid.title}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[#398B78]">
                        <Video className="w-6 h-6" />
                      </div>
                    )}
                    <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded-full bg-[#FFFFFF]/92 border border-[#DCE5DC] text-[10px] font-mono font-medium tabular-nums text-[#344B45]">
                      {vid.durationSec}s · {vid.status === 'Failed' ? 'Failed' : `${vidEventCount} ev`}
                    </span>
                  </div>
                  <div className="p-3">
                    <p className="text-xs font-medium text-[#344B45] truncate">{vid.title}</p>
                    <p className="text-[11px] font-mono text-[#52645C] mt-0.5">
                      {vid.recordingDate} · {vid.recordingTime}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </Card>
      </section>

      {/* Risk Category & Conflict Type Distribution */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <ChartWrapper
          eyebrow="Severity Breakdown"
          title="Risk Category Distribution"
          subtitle="Provisional bands (never crash probability)"
          className="lg:col-span-5"
        >
          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={riskDistData} dataKey="value" nameKey="name" innerRadius={48} outerRadius={78} paddingAngle={3} isAnimationActive={false}>
                  {riskDistData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip contentStyle={{ backgroundColor: '#FFFFFF', borderColor: '#DCE5DC', borderRadius: '14px', fontSize: '12px' }} />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="grid grid-cols-2 gap-2 pt-3 border-t border-[#DCE5DC]">
            {riskDistData.map((item) => (
              <div key={item.name} className="flex items-center justify-between text-xs">
                <RiskIndicator category={item.name as RiskCategory} compact />
                <span className="font-mono tabular-nums text-[#344B45]">{item.value}</span>
              </div>
            ))}
          </div>
        </ChartWrapper>

        <ChartWrapper
          eyebrow="Interaction Taxonomy"
          title="Conflict Type Distribution"
          subtitle="Detected near-miss and interaction classifications"
          className="lg:col-span-7"
        >
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={conflictTypeData} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 4 }}>
                <CartesianGrid strokeDasharray="4 4" stroke="#DCE5DC" horizontal={false} />
                <XAxis type="number" allowDecimals={false} stroke="#52645C" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="type" stroke="#52645C" fontSize={11} width={160} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={{ backgroundColor: '#FFFFFF', borderColor: '#DCE5DC', borderRadius: '14px', fontSize: '12px' }} />
                <Bar dataKey="count" name="Events" fill="#398B78" radius={[0, 8, 8, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </ChartWrapper>
      </section>

      {/* Monitored Locations Table + Latest AI Insights */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-w-0">
        <div className="lg:col-span-7 min-w-0 space-y-3">
          <div className="flex items-center justify-between px-1">
            <div>
              <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-[#398B78]">Corridors</p>
              <h2 className="text-lg font-medium text-[#344B45]">Monitored High-Risk Locations</h2>
            </div>
            <button type="button" onClick={() => navigate('/risk-map')} className="text-xs font-medium text-[#344B45] hover:underline cursor-pointer">
              Open Risk Map &rarr;
            </button>
          </div>
          <Table>
            <TableHead>
              <tr>
                <TableCell header>Location</TableCell>
                <TableCell header className="text-right">Events</TableCell>
                <TableCell header>Dominant Conflict</TableCell>
                <TableCell header>Peak Risk</TableCell>
                <TableCell header>Last Analysed</TableCell>
              </tr>
            </TableHead>
            <tbody>
              {locationSummary.map((loc) => (
                <TableRow key={loc.locationId} onClick={() => navigate(`/locations?selected=${loc.locationId}`)}>
                  <TableCell>
                    <p className="font-medium text-[#344B45]">{loc.name}</p>
                    <p className="text-xs text-[#52645C]">{loc.city}</p>
                  </TableCell>
                  <TableCell className="text-right font-mono tabular-nums">{loc.count}</TableCell>
                  <TableCell className="text-xs text-[#52645C]">{loc.dominantConflict}</TableCell>
                  <TableCell><RiskIndicator category={loc.highestRisk} compact /></TableCell>
                  <TableCell className="text-xs font-mono text-[#52645C] whitespace-nowrap">{loc.lastAnalyzed.slice(0, 10)}</TableCell>
                </TableRow>
              ))}
            </tbody>
          </Table>
        </div>

        <Card tone="white" padding="md" className="lg:col-span-5 min-w-0 space-y-4" data-testid="dashboard-gemini-insights">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-[#398B78]">AI Insights</p>
              <h2 className="text-lg font-medium text-[#344B45] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#398B78]" aria-hidden="true" />
                Latest AI Video Analyses
              </h2>
            </div>
            <button type="button" onClick={() => navigate('/upload')} className="text-xs font-medium text-[#344B45] hover:underline cursor-pointer">
              Analyse New &rarr;
            </button>
          </div>
          {geminiAnalyzedVideos.length === 0 ? (
            <div className="p-4 rounded-[18px] bg-[#F5F8F2] border border-[#DCE5DC] space-y-3">
              <p className="text-xs text-[#52645C] leading-relaxed">
                Open any completed video inside Video Analysis to inspect its deterministic 6-section AI Incident Intelligence Summary, or upload a new clip.
              </p>
              <Button variant="primary" size="sm" leftIcon={<Upload className="w-3.5 h-3.5" />} onClick={() => navigate('/upload')}>
                Upload Clip
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {geminiAnalyzedVideos.slice(0, 2).map((vid) => {
                const ga = vid.geminiAnalysis!;
                return (
                  <div key={vid.id} className="p-4 rounded-[18px] bg-[#F5F8F2] border border-[#DCE5DC] space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => navigate(`/video-analysis/${vid.id}`)}
                        className="text-sm font-medium text-[#344B45] hover:text-[#344B45] truncate text-left cursor-pointer"
                      >
                        {vid.title}
                      </button>
                      <span className="text-[11px] font-mono text-[#398B78] shrink-0">{ga.events.length} events</span>
                    </div>
                    <p className="text-xs text-[#52645C] line-clamp-2">{ga.video_summary}</p>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </section>

      <ConsultantPanel compact />
    </div>
  );
}
