import { useEffect, useMemo, useState } from 'react';
import {
  AlertOctagon,
  Compass,
  Info,
  MapPin,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { computeRoadRiskAssessment } from '../engine/roadRiskEngine';
import { roadshadowFetch } from '../lib/apiClient';
import { Card, PageHeader } from '../components/ui';
import type {
  ExperimentalRiskCategory,
  RoadDefectRecord,
  RoadRiskAssessmentRecord,
  TrafficIntelligenceRecord,
} from '../types/roadshadow';

function riskBadgeStyle(cat: ExperimentalRiskCategory): string {
  switch (cat) {
    case 'VERY HIGH':
      return 'bg-[#D97868]/15 text-[#991B1B] border-[#D97868]/40';
    case 'HIGH':
      return 'bg-[#F28C38]/15 text-[#9A3412] border-[#F28C38]/40';
    case 'MODERATE':
      return 'bg-[#E9B94D]/15 text-[#854D0E] border-[#E9B94D]/40';
    case 'LOW':
      return 'bg-[#398B78]/15 text-[#166534] border-[#398B78]/40';
    default:
      return 'bg-[#EDF4EC] text-[#475569] border-[#DCE5DC]';
  }
}

export function RiskIntelligencePage() {
  const { videos, locations, conflictEvents, selectedProjectId, isDemoMode } = useRoadshadow();
  const [apiDefects, setApiDefects] = useState<RoadDefectRecord[]>([]);
  const [apiTraffic, setApiTraffic] = useState<TrafficIntelligenceRecord[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | ExperimentalRiskCategory>('ALL');
  const [locationFilter, setLocationFilter] = useState('ALL');
  const [videoFilter, setVideoFilter] = useState('ALL');

  useEffect(() => {
    if (isDemoMode) return;
    Promise.all([
      roadshadowFetch('/api/road-damage').then((r) => (r.ok ? r.json() : null)).catch(() => null),
      roadshadowFetch('/api/traffic-intelligence').then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]).then(([rd, ti]) => {
      if (rd && Array.isArray(rd.defects)) setApiDefects(rd.defects);
      if (ti && Array.isArray(ti.records)) setApiTraffic(ti.records);
    });
  }, [isDemoMode, videos.length]);

  const scopedLocations = useMemo(
    () => locations.filter((l) => (selectedProjectId === 'ALL' ? true : l.projectId === selectedProjectId)),
    [locations, selectedProjectId]
  );
  const scopedVideos = useMemo(
    () => videos.filter((v) => (selectedProjectId === 'ALL' ? true : v.projectId === selectedProjectId)),
    [videos, selectedProjectId]
  );

  const trafficMap = useMemo(() => {
    const m: Record<string, TrafficIntelligenceRecord> = {};
    for (const v of scopedVideos) {
      if (v.trafficIntelligence) m[v.id] = v.trafficIntelligence;
    }
    for (const r of apiTraffic) {
      m[r.videoId] = r;
    }
    return m;
  }, [scopedVideos, apiTraffic]);

  const defects = useMemo(() => {
    const byId = new Map<string, RoadDefectRecord>();
    for (const v of scopedVideos) {
      for (const d of v.roadDamage?.defects || []) byId.set(d.id, d);
    }
    for (const d of apiDefects) byId.set(d.id, d);
    return Array.from(byId.values());
  }, [scopedVideos, apiDefects]);

  const assessments: RoadRiskAssessmentRecord[] = useMemo(() => {
    const items: RoadRiskAssessmentRecord[] = [];

    for (const loc of scopedLocations) {
      if (locationFilter !== 'ALL' && loc.id !== locationFilter) continue;
      if (videoFilter !== 'ALL') continue;
      const locVids = scopedVideos.filter((v) => v.locationId === loc.id);
      const locEvents = conflictEvents.filter((e) => e.locationId === loc.id);
      const locDefs = defects.filter((d) => d.locationId === loc.id);
      items.push(
        computeRoadRiskAssessment({
          scopeType: 'location',
          scopeId: loc.id,
          scopeName: loc.name,
          projectId: loc.projectId,
          locationId: loc.id,
          videos: locVids,
          events: locEvents,
          defects: locDefs,
          trafficRecords: trafficMap,
          location: loc,
        })
      );
    }

    for (const v of scopedVideos) {
      if (videoFilter !== 'ALL' && v.id !== videoFilter) continue;
      if (locationFilter !== 'ALL' && v.locationId !== locationFilter) continue;
      items.push(
        computeRoadRiskAssessment({
          scopeType: 'video',
          scopeId: v.id,
          scopeName: v.title,
          projectId: v.projectId,
          locationId: v.locationId,
          videoId: v.id,
          videos: [v],
          events: conflictEvents.filter((e) => e.videoId === v.id),
          defects: defects.filter((d) => d.videoId === v.id),
          trafficRecords: trafficMap,
        })
      );
    }

    return items
      .filter((a) => (categoryFilter === 'ALL' ? true : a.riskCategory === categoryFilter))
      .sort((a, b) => (b.riskScore ?? -1) - (a.riskScore ?? -1));
  }, [scopedLocations, scopedVideos, conflictEvents, defects, trafficMap, categoryFilter, locationFilter, videoFilter]);

  const distribution = useMemo(() => {
    const counts: Record<ExperimentalRiskCategory, number> = {
      'VERY HIGH': 0,
      HIGH: 0,
      MODERATE: 0,
      LOW: 0,
      'INSUFFICIENT DATA': 0,
    };
    for (const a of assessments) counts[a.riskCategory] += 1;
    return counts;
  }, [assessments]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Unified Road Risk Intelligence & Inspection Priority (Phase 4)"
        description="Explainable, traceable multi-source risk assessment fusing accidents, near-misses, RDD2022 surface defects, congestion, wrong-way candidates, and visibility completeness."
      />

      <Card className="p-4 bg-[#FFFDF7] border-[#F2DC9F] flex items-start gap-3">
        <AlertOctagon className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
        <div className="text-xs text-[#715826] space-y-1">
          <p className="font-semibold">
            EXPERIMENTAL Decision-Support Model — Not Predictive Crash Probability
          </p>
          <p>
            Weights are explicit, configurable rules rather than epidemiological calibrations. Missing or degraded-visibility videos return <span className="font-mono font-bold">INSUFFICIENT DATA</span> (never silently treated as safe). Uncertain detections never escalate collision counts, and GPS coordinates are strictly omitted (<span className="font-mono font-bold">LOCATION NOT AVAILABLE</span>) unless genuinely provided.
          </p>
        </div>
      </Card>

      {/* Distribution KPIs */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {(Object.keys(distribution) as ExperimentalRiskCategory[]).map((cat) => (
          <Card key={cat} className="p-4">
            <p className="text-[11px] font-mono text-[#52645C]">{cat}</p>
            <p className="text-2xl font-bold font-mono text-[#344B45] mt-1">{distribution[cat]}</p>
          </Card>
        ))}
      </div>

      {/* Filters */}
      <Card className="p-4 flex flex-wrap gap-3 items-center">
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | ExperimentalRiskCategory)}
          className="px-2.5 py-1.5 rounded border border-[#DCE5DC] text-xs text-[#344B45]"
        >
          <option value="ALL">All Risk Categories</option>
          <option value="VERY HIGH">VERY HIGH</option>
          <option value="HIGH">HIGH</option>
          <option value="MODERATE">MODERATE</option>
          <option value="LOW">LOW</option>
          <option value="INSUFFICIENT DATA">INSUFFICIENT DATA</option>
        </select>
        <select
          value={locationFilter}
          onChange={(e) => setLocationFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded border border-[#DCE5DC] text-xs text-[#344B45]"
        >
          <option value="ALL">All Locations</option>
          {scopedLocations.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
        <select
          value={videoFilter}
          onChange={(e) => setVideoFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded border border-[#DCE5DC] text-xs text-[#344B45]"
        >
          <option value="ALL">Locations + Individual Videos</option>
          {scopedVideos.map((v) => (
            <option key={v.id} value={v.id}>
              Video: {v.title}
            </option>
          ))}
        </select>
      </Card>

      {/* Assessment Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {assessments.map((rk) => (
          <Card key={rk.id} className="p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[11px] font-mono uppercase text-[#52645C]">
                  {rk.scopeType} · {rk.timeRangeAnalyzed}
                </p>
                <h3 className="text-base font-bold text-[#344B45]">{rk.scopeName}</h3>
              </div>
              <div className="text-right space-y-1">
                <span
                  className={`inline-block px-2.5 py-0.5 rounded border text-xs font-bold ${riskBadgeStyle(
                    rk.riskCategory
                  )}`}
                >
                  {rk.riskCategory}
                  {rk.riskScore !== null ? ` (${rk.riskScore}/100)` : ''}
                </span>
                <p className="text-[10px] font-mono text-[#52645C]">{rk.inspectionPriorityRank}</p>
              </div>
            </div>

            {/* Completeness & GPS */}
            <div className="grid grid-cols-2 gap-2 text-xs p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
              <div>
                <span className="text-[#52645C]">Data Completeness:</span>{' '}
                <span className="font-mono font-bold text-[#344B45]">{rk.dataCompletenessPct}%</span>
              </div>
              <div>
                <span className="text-[#52645C]">Evidence Quality:</span>{' '}
                <span className="font-mono font-bold text-[#398B78]">{rk.evidenceQuality}</span>
              </div>
              <div className="col-span-2 flex items-center gap-1.5 text-[11px] font-mono text-[#52645C]">
                <MapPin className="w-3.5 h-3.5 text-[#398B78] shrink-0" />
                <span>{rk.locationStatusLabel}</span>
              </div>
            </div>

            {/* Contributing Factors */}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-[#344B45] flex items-center gap-1.5">
                <TrendingUp className="w-3.5 h-3.5 text-[#398B78]" />
                Traceable Contributing Factors
              </p>
              {rk.contributingFactors.map((f, idx) => (
                <div key={idx} className="text-xs p-2 rounded border border-[#EDF4EC] bg-[#FFFFFF]">
                  <div className="flex justify-between font-medium text-[#344B45]">
                    <span>
                      {f.factor} <span className="text-[10px] font-mono text-[#52645C]">[{f.source}]</span>
                    </span>
                    <span className="font-mono text-[#398B78]">+{f.points} pts</span>
                  </div>
                  <p className="text-[11px] text-[#52645C] mt-0.5">{f.detail}</p>
                </div>
              ))}
            </div>

            <div className="p-2.5 rounded bg-[#EDF4EC] text-xs text-[#344B45] flex items-start gap-2">
              <Compass className="w-3.5 h-3.5 text-[#398B78] shrink-0 mt-0.5" />
              <span>{rk.suggestedNextAction}</span>
            </div>

            {rk.confidenceLimitations.length > 0 && (
              <div className="text-[11px] text-[#52645C] space-y-0.5 pt-1 border-t border-[#EDF4EC]">
                <p className="font-semibold flex items-center gap-1">
                  <ShieldAlert className="w-3 h-3 text-[#D97706]" />
                  Limitations &amp; Model Note
                </p>
                {rk.confidenceLimitations.slice(0, 3).map((l, i) => (
                  <p key={i}>• {l}</p>
                ))}
              </div>
            )}
          </Card>
        ))}
      </div>
    </div>
  );
}
