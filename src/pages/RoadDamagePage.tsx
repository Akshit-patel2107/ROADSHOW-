import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  Filter,
  HardHat,
  Info,
  ShieldAlert,
  Wrench,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { roadshadowFetch, withMediaToken } from '../lib/apiClient';
import { formatVideoTimestamp } from '../engine/videoIntelligenceSummary';
import { Card, PageHeader } from '../components/ui';
import type { RoadDefectRecord, VideoRoadDamageSummary } from '../types/roadshadow';

function getDefectSeverityStyle(sev: string): string {
  switch (sev) {
    case 'CRITICAL':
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

export function RoadDamagePage() {
  const { videos, selectedProjectId, isDemoMode, currentUser, pushToast } = useRoadshadow();
  const navigate = useNavigate();

  const [apiDefects, setApiDefects] = useState<RoadDefectRecord[]>([]);
  const [apiSummaries, setApiSummaries] = useState<
    Array<{ videoId: string; title: string; roadDamage: VideoRoadDamageSummary }>
  >([]);
  const [loading, setLoading] = useState(false);

  const [typeFilter, setTypeFilter] = useState('ALL');
  const [severityFilter, setSeverityFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [videoFilter, setVideoFilter] = useState('ALL');
  const [minConf, setMinConf] = useState(0.2);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectStatus, setInspectStatus] = useState('Confirmed Defect - Maintenance Queued');
  const [inspectNotes, setInspectNotes] = useState('');
  const [savingInspect, setSavingInspect] = useState(false);

  useEffect(() => {
    let mounted = true;
    if (isDemoMode) return;
    setLoading(true);
    roadshadowFetch('/api/road-damage')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!mounted || !data) return;
        if (Array.isArray(data.defects)) setApiDefects(data.defects);
        if (Array.isArray(data.summaries)) setApiSummaries(data.summaries);
      })
      .catch(() => {})
      .finally(() => {
        if (mounted) setLoading(false);
      });
    return () => {
      mounted = false;
    };
  }, [isDemoMode, videos.length]);

  const scopedVideos = useMemo(
    () => videos.filter((v) => (selectedProjectId === 'ALL' ? true : v.projectId === selectedProjectId)),
    [videos, selectedProjectId]
  );

  const allDefects = useMemo(() => {
    const byId = new Map<string, RoadDefectRecord>();
    for (const v of scopedVideos) {
      for (const d of v.roadDamage?.defects || []) {
        byId.set(d.id, d);
      }
    }
    for (const d of apiDefects) {
      if (selectedProjectId === 'ALL' || d.projectId === selectedProjectId) {
        byId.set(d.id, d);
      }
    }
    return Array.from(byId.values()).sort((a, b) => b.peakConfidence - a.peakConfidence);
  }, [scopedVideos, apiDefects, selectedProjectId]);

  const summaries = useMemo(() => {
    if (apiSummaries.length > 0) {
      const vidIds = new Set(scopedVideos.map((v) => v.id));
      return apiSummaries.filter((s) => vidIds.has(s.videoId));
    }
    return scopedVideos
      .filter((v) => v.roadDamage)
      .map((v) => ({ videoId: v.id, title: v.title, roadDamage: v.roadDamage! }));
  }, [apiSummaries, scopedVideos]);

  const filteredDefects = useMemo(() => {
    return allDefects.filter((d) => {
      if (typeFilter !== 'ALL' && d.category !== typeFilter) return false;
      if (severityFilter !== 'ALL' && d.severity !== severityFilter) return false;
      if (statusFilter !== 'ALL' && d.verificationStatus !== statusFilter) return false;
      if (videoFilter !== 'ALL' && d.videoId !== videoFilter) return false;
      if (d.peakConfidence < minConf) return false;
      return true;
    });
  }, [allDefects, typeFilter, severityFilter, statusFilter, videoFilter, minConf]);

  const selectedDefect =
    filteredDefects.find((d) => d.id === selectedId) || filteredDefects[0] || null;

  const canInspect = currentUser && (currentUser.role === 'ADMINISTRATOR' || currentUser.role === 'ANALYST');

  const handleSaveInspection = async () => {
    if (!selectedDefect || isDemoMode || !canInspect) return;
    setSavingInspect(true);
    try {
      const resp = await roadshadowFetch(`/api/road-damage/${encodeURIComponent(selectedDefect.id)}/inspect`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          verificationStatus: inspectStatus,
          analystNotes: inspectNotes,
        }),
      });
      if (!resp.ok) throw new Error('Update failed');
      setApiDefects((prev) =>
        prev.map((d) =>
          d.id === selectedDefect.id
            ? { ...d, verificationStatus: inspectStatus, analystNotes: inspectNotes }
            : d
        )
      );
      pushToast({ type: 'success', title: 'Defect Inspection Updated' });
    } catch {
      pushToast({ type: 'error', title: 'Failed to update defect inspection status' });
    } finally {
      setSavingInspect(false);
    }
  };

  const sevCounts = useMemo(() => {
    const out: Record<string, number> = { CRITICAL: 0, HIGH: 0, MODERATE: 0, LOW: 0, UNKNOWN: 0 };
    for (const d of allDefects) {
      out[d.severity] = (out[d.severity] || 0) + 1;
    }
    return out;
  }, [allDefects]);

  const degradedVideos = summaries.filter((s) => s.roadDamage.inspectionStatus !== 'COMPLETED');

  return (
    <div className="space-y-6">
      <PageHeader
        title="Road Damage & Surface Defect Intelligence (Phase 2)"
        description="Dedicated RDD2022 YOLOv8n defect pipeline (longitudinal, transverse, alligator cracks & potholes) with camera-compensated duplicate grouping and frame quality gating."
      />

      {/* Model Disclosure & Quality Gate Banner */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-4 bg-[#F5F8F2] border-[#DCE5DC] space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#344B45]">
            <Info className="w-4 h-4 text-[#398B78]" />
            Dedicated RDD2022 Surface Detector Coverage &amp; Boundaries
          </div>
          <p className="text-xs text-[#52645C] leading-relaxed">
            Supported classes: <span className="font-mono text-[#344B45]">longitudinal_crack (D00)</span>,{' '}
            <span className="font-mono text-[#344B45]">transverse_crack (D10)</span>,{' '}
            <span className="font-mono text-[#344B45]">alligator_crack (D20)</span>,{' '}
            <span className="font-mono text-[#344B45]">pothole (D40)</span>. Waterlogging, road debris, broken road edges, and damaged markings are <strong>not claimed</strong> without separate trained weights.
          </p>
        </Card>

        <Card className="p-4 bg-[#FFFDF7] border-[#F2DC9F] space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#854D0E]">
            <AlertTriangle className="w-4 h-4 text-[#D97706]" />
            Severity vs Confidence &amp; Visibility Gating
          </div>
          <p className="text-xs text-[#715826] leading-relaxed">
            Model confidence reflects detection certainty, not structural danger. Monocular bounding boxes cannot measure physical depth (cm). Low-light, blurred, or occluded frames trigger degraded/UNKNOWN severity so uninspectable roads are never mislabeled clean.
          </p>
        </Card>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <Card className="p-4">
          <p className="text-xs text-[#52645C]">Unique Grouped Defects</p>
          <p className="text-2xl font-bold font-mono text-[#344B45] mt-1">{allDefects.length}</p>
          <p className="text-[11px] text-[#52645C] mt-0.5">{summaries.length} scanned clip(s)</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#52645C]">Critical / High</p>
          <p className="text-2xl font-bold font-mono text-[#B91C1C] mt-1">
            {sevCounts.CRITICAL + sevCounts.HIGH}
          </p>
          <p className="text-[11px] text-[#52645C] mt-0.5">Priority inspection</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#52645C]">Moderate / Low</p>
          <p className="text-2xl font-bold font-mono text-[#398B78] mt-1">
            {sevCounts.MODERATE + sevCounts.LOW}
          </p>
          <p className="text-[11px] text-[#52645C] mt-0.5">Monitoring tier</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#52645C]">Unknown Severity</p>
          <p className="text-2xl font-bold font-mono text-[#64748B] mt-1">{sevCounts.UNKNOWN}</p>
          <p className="text-[11px] text-[#52645C] mt-0.5">Degraded visibility / tiny box</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-[#52645C]">Visibility Warnings</p>
          <p className="text-2xl font-bold font-mono text-[#D97706] mt-1">{degradedVideos.length}</p>
          <p className="text-[11px] text-[#52645C] mt-0.5">Degraded/insufficient clips</p>
        </Card>
      </div>

      {/* Filters */}
      <Card className="p-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[#344B45]">
          <Filter className="w-3.5 h-3.5 text-[#398B78]" />
          Filters:
        </div>
        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-white text-xs text-[#344B45]"
        >
          <option value="ALL">All Defect Categories</option>
          <option value="pothole">Pothole (D40)</option>
          <option value="alligator_crack">Alligator Crack (D20)</option>
          <option value="transverse_crack">Transverse Crack (D10)</option>
          <option value="longitudinal_crack">Longitudinal Crack (D00)</option>
        </select>
        <select
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-white text-xs text-[#344B45]"
        >
          <option value="ALL">All Severities</option>
          <option value="CRITICAL">CRITICAL</option>
          <option value="HIGH">HIGH</option>
          <option value="MODERATE">MODERATE</option>
          <option value="LOW">LOW</option>
          <option value="UNKNOWN">UNKNOWN</option>
        </select>
        <select
          value={videoFilter}
          onChange={(e) => setVideoFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-white text-xs text-[#344B45] max-w-[220px]"
        >
          <option value="ALL">All Analyzed Videos</option>
          {scopedVideos.map((v) => (
            <option key={v.id} value={v.id}>
              {v.title}
            </option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-white text-xs text-[#344B45]"
        >
          <option value="ALL">All Inspection Statuses</option>
          <option value="Candidate - Requires Inspection">Candidate - Requires Inspection</option>
          <option value="Recurring Observation - Requires Inspection">Recurring Observation</option>
          <option value="Uncertain - Degraded Visibility">Uncertain - Degraded Visibility</option>
          <option value="Confirmed Defect - Maintenance Queued">Confirmed - Maintenance Queued</option>
          <option value="Dismissed - Shadow / Artifact">Dismissed - Artifact</option>
        </select>
        <label className="flex items-center gap-2 text-xs text-[#52645C] ml-auto">
          Min Confidence: <span className="font-mono text-[#344B45]">{Math.round(minConf * 100)}%</span>
          <input
            type="range"
            min={0.1}
            max={0.85}
            step={0.05}
            value={minConf}
            onChange={(e) => setMinConf(Number(e.target.value))}
          />
        </label>
      </Card>

      {/* Main Master-Detail View */}
      {loading ? (
        <Card className="p-8 text-center text-sm text-[#52645C]">Loading stored road damage telemetry...</Card>
      ) : filteredDefects.length === 0 ? (
        <Card className="p-8 text-center space-y-2">
          <HardHat className="w-8 h-8 text-[#398B78] mx-auto" />
          <p className="text-sm font-medium text-[#344B45]">
            No grouped road damage defects match the active filters.
          </p>
          <p className="text-xs text-[#52645C] max-w-lg mx-auto">
            Upload and analyze a road-surface or dashcam clip via Video Upload to run the RDD2022 defect detector.
            {degradedVideos.length > 0 &&
              ` Note: ${degradedVideos.length} video(s) had degraded visibility (${degradedVideos[0].roadDamage.qualityFlags.join(', ')}), so clean-road status cannot be guaranteed.`}
          </p>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Defect List */}
          <div className="lg:col-span-7 space-y-2.5 max-h-[680px] overflow-y-auto pr-1">
            {filteredDefects.map((def) => {
              const active = selectedDefect?.id === def.id;
              return (
                <button
                  key={def.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(def.id);
                    setInspectNotes(def.analystNotes || '');
                  }}
                  className={`w-full text-left p-4 rounded-xl border transition-colors ${
                    active
                      ? 'bg-[#FFFFFF] border-[#398B78] shadow-sm'
                      : 'bg-[#FFFFFF]/80 border-[#DCE5DC] hover:border-[#9EB7AC]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-bold text-[#344B45]">{def.defectId}</span>
                        <span
                          className={`px-2 py-0.5 rounded border text-[10px] font-bold ${getDefectSeverityStyle(
                            def.severity
                          )}`}
                        >
                          {def.severity}
                        </span>
                        <span className="text-xs font-semibold text-[#344B45]">{def.displayLabel}</span>
                      </div>
                      <p className="text-[11px] text-[#52645C] font-mono">
                        @ {formatVideoTimestamp(def.bestTimestampSec)} · Peak Conf:{' '}
                        {Math.round(def.peakConfidence * 100)}% · Grouped Obs: {def.observationCount}
                        {def.inDrivingPath ? ' · In driving path' : ''}
                      </p>
                    </div>
                    <span className="text-[11px] px-2 py-0.5 rounded bg-[#EDF4EC] text-[#344B45] shrink-0">
                      {def.verificationStatus.split(' - ')[0]}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Detail Inspector */}
          <div className="lg:col-span-5">
            {selectedDefect && (
              <Card className="p-5 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-mono text-[#52645C]">{selectedDefect.defectId}</p>
                    <h3 className="text-base font-bold text-[#344B45]">{selectedDefect.displayLabel}</h3>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      navigate(
                        `/video-analysis/${selectedDefect.videoId}?t=${selectedDefect.bestTimestampSec}`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#398B78] hover:bg-[#2F7565] text-white text-xs font-medium cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Inspect @ {formatVideoTimestamp(selectedDefect.bestTimestampSec)}
                  </button>
                </div>

                {selectedDefect.evidenceScreenshotUrl && (
                  <img
                    src={withMediaToken(selectedDefect.evidenceScreenshotUrl)}
                    alt={`Defect evidence ${selectedDefect.defectId}`}
                    className="w-full h-44 object-cover rounded-lg border border-[#DCE5DC]"
                  />
                )}

                <div className="grid grid-cols-2 gap-2 text-xs p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
                  <div>
                    <span className="text-[#52645C]">Severity:</span>{' '}
                    <span className="font-mono font-bold text-[#344B45]">{selectedDefect.severity}</span>
                  </div>
                  <div>
                    <span className="text-[#52645C]">Model Confidence:</span>{' '}
                    <span className="font-mono font-bold text-[#398B78]">
                      {Math.round(selectedDefect.peakConfidence * 100)}%
                    </span>
                  </div>
                  <div>
                    <span className="text-[#52645C]">Window:</span>{' '}
                    <span className="font-mono text-[#344B45]">
                      {formatVideoTimestamp(selectedDefect.firstTimestampSec)}–
                      {formatVideoTimestamp(selectedDefect.lastTimestampSec)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#52645C]">Grouped Frames:</span>{' '}
                    <span className="font-mono text-[#344B45]">{selectedDefect.observationCount} obs</span>
                  </div>
                </div>

                <div className="space-y-1 text-xs">
                  <p className="font-semibold text-[#344B45]">Severity Justification</p>
                  <p className="text-[#52645C] leading-relaxed">{selectedDefect.severityReason}</p>
                </div>

                {selectedDefect.qualityFlags.length > 0 && (
                  <div className="p-2.5 rounded bg-[#FFFDF7] border border-[#F2DC9F] text-[11px] text-[#854D0E] flex items-center gap-2">
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                    <span>Frame quality flags: {selectedDefect.qualityFlags.join(', ')}</span>
                  </div>
                )}

                {canInspect && !isDemoMode && (
                  <div className="pt-3 border-t border-[#DCE5DC] space-y-2">
                    <p className="text-xs font-semibold text-[#344B45] flex items-center gap-1.5">
                      <Wrench className="w-3.5 h-3.5 text-[#398B78]" />
                      Operator Inspection Decision
                    </p>
                    <select
                      value={inspectStatus}
                      onChange={(e) => setInspectStatus(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded border border-[#DCE5DC] text-xs text-[#344B45]"
                    >
                      <option value="Confirmed Defect - Maintenance Queued">
                        Confirmed Defect - Maintenance Queued
                      </option>
                      <option value="Candidate - Requires Inspection">
                        Candidate - Requires Inspection
                      </option>
                      <option value="Dismissed - Shadow / Artifact">
                        Dismissed - Shadow / Artifact
                      </option>
                    </select>
                    <textarea
                      rows={2}
                      value={inspectNotes}
                      onChange={(e) => setInspectNotes(e.target.value)}
                      placeholder="Add engineering inspection notes..."
                      className="w-full px-2.5 py-1.5 rounded border border-[#DCE5DC] text-xs text-[#344B45]"
                    />
                    <button
                      type="button"
                      disabled={savingInspect}
                      onClick={() => void handleSaveInspection()}
                      className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full bg-[#398B78] hover:bg-[#2F7565] text-white text-xs font-medium disabled:opacity-60 cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      {savingInspect ? 'Saving...' : 'Save Inspection'}
                    </button>
                  </div>
                )}
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
