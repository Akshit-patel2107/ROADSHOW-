import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Loader2,
  Play,
  Video,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { RiskIndicator } from '../components/RiskBadge';
import { EvidenceFrameViewer } from '../components/EvidenceFrameViewer';
import { canPerformAction } from '../engine/validation';
import { roadshadowFetch } from '../lib/apiClient';
import type {
  ConflictType,
  DetectedObjectClass,
  RiskCategory,
  ValidationStatus,
} from '../types/roadshadow';

const CONFLICT_TYPES: ConflictType[] = [
  'Motorcycle versus turning car',
  'Pedestrian versus vehicle',
  'Unsafe merging',
  'Crossing conflict',
  'Wrong-direction movement',
  'Sudden braking',
  'Vehicle intersection conflict',
  'Other potential conflict',
];

const VALIDATION_STATUSES: ValidationStatus[] = [
  'Pending review',
  'Verified',
  'False positive',
  'Uncertain',
  'Under investigation',
];

export function ConflictEventsPage() {
  const {
    conflictEvents,
    locations,
    videos,
    selectedProjectId,
    globalSearch,
    currentUser,
    isDemoMode,
    reviewConflictEvent,
    saveEventAiExplanation,
    pushToast,
  } = useRoadshadow();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const canReview = currentUser ? canPerformAction(currentUser.role, 'review_events') : false;

  const [riskFilter, setRiskFilter] = useState<'ALL' | RiskCategory>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ValidationStatus>('ALL');
  const [typeFilter, setTypeFilter] = useState<'ALL' | ConflictType>('ALL');
  const [roadUserFilter, setRoadUserFilter] = useState<'ALL' | DetectedObjectClass>('ALL');
  const [timeRangeFilter, setTimeRangeFilter] = useState<'ALL' | '24H' | '7D' | '30D'>('ALL');
  const [sourceFilter, setSourceFilter] = useState<'ALL' | 'REAL' | 'DEMO'>(
    isDemoMode ? 'ALL' : 'REAL'
  );
  const [sortBy, setSortBy] = useState<'riskDesc' | 'dateDesc' | 'timestampAsc'>('riskDesc');
  const [page, setPage] = useState(1);
  const pageSize = 8;

  const filtered = useMemo(() => {
    const q = globalSearch.trim().toLowerCase();
    const nowMs = Date.now();
    const maxAgeMs =
      timeRangeFilter === '24H'
        ? 24 * 60 * 60 * 1000
        : timeRangeFilter === '7D'
          ? 7 * 24 * 60 * 60 * 1000
          : timeRangeFilter === '30D'
            ? 30 * 24 * 60 * 60 * 1000
            : Infinity;

    return conflictEvents
      .filter((ev) => {
        if (selectedProjectId !== 'ALL' && ev.projectId !== selectedProjectId) return false;
        if (sourceFilter === 'REAL' && ev.isDemonstration) return false;
        if (sourceFilter === 'DEMO' && !ev.isDemonstration) return false;
        if (riskFilter !== 'ALL' && ev.riskCategory !== riskFilter) return false;
        if (statusFilter !== 'ALL' && ev.validationStatus !== statusFilter) return false;
        if (typeFilter !== 'ALL' && ev.conflictType !== typeFilter) return false;
        if (roadUserFilter !== 'ALL' && !ev.roadUsers.includes(roadUserFilter)) return false;
        if (maxAgeMs !== Infinity) {
          const ts = Date.parse(ev.occurredAt);
          if (Number.isFinite(ts) && nowMs - ts > maxAgeMs) return false;
        }
        if (q) {
          const locName = locations.find((l) => l.id === ev.locationId)?.name.toLowerCase() ?? '';
          if (
            !ev.id.toLowerCase().includes(q) &&
            !ev.conflictType.toLowerCase().includes(q) &&
            !ev.evidenceSummary.toLowerCase().includes(q) &&
            !locName.includes(q)
          ) {
            return false;
          }
        }
        return true;
      })
      .sort((a, b) =>
        sortBy === 'riskDesc'
          ? b.riskScore - a.riskScore
          : sortBy === 'timestampAsc'
            ? a.timestampSec - b.timestampSec
            : b.occurredAt.localeCompare(a.occurredAt)
      );
  }, [
    conflictEvents,
    selectedProjectId,
    sourceFilter,
    riskFilter,
    statusFilter,
    typeFilter,
    roadUserFilter,
    timeRangeFilter,
    globalSearch,
    locations,
    sortBy,
  ]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated = filtered.slice((page - 1) * pageSize, page * pageSize);

  const selectedId = searchParams.get('eventId') || paginated[0]?.id || null;
  const selectedEvent = conflictEvents.find((e) => e.id === selectedId) ?? null;
  const selectedEventVideo = selectedEvent
    ? videos.find((v) => v.id === selectedEvent.videoId) ?? null
    : null;

  const [reviewStatus, setReviewStatus] = useState<ValidationStatus>('Pending review');
  const [reviewType, setReviewType] = useState<ConflictType>('Other potential conflict');
  const [reviewNotes, setReviewNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedEvent) {
      setReviewStatus(selectedEvent.validationStatus);
      setReviewType(selectedEvent.conflictType);
      setReviewNotes(selectedEvent.analystNotes || '');
      setAiError(null);
    }
  }, [selectedEvent?.id]);

  const handleSaveReview = async () => {
    if (!selectedEvent || !canReview) return;
    setSaving(true);
    try {
      await reviewConflictEvent(selectedEvent.id, {
        validationStatus: reviewStatus,
        conflictType: reviewType,
        analystNotes: reviewNotes.trim(),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleAiExplain = async () => {
    if (!selectedEvent) return;
    setAiLoading(true);
    setAiError(null);
    const loc = locations.find((l) => l.id === selectedEvent.locationId);
    try {
      const resp = await roadshadowFetch('/api/ai/explain-event', {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conflictType: selectedEvent.conflictType,
          riskScore: selectedEvent.riskScore,
          riskCategory: selectedEvent.riskCategory,
          detectionConfidence: selectedEvent.detectionConfidence,
          estimatedTtcSec: selectedEvent.estimatedTtcSec,
          estimatedMinSeparationPx: selectedEvent.estimatedMinSeparationPx,
          trajectoryConvergenceDeg: selectedEvent.trajectoryConvergenceDeg,
          roadUsers: selectedEvent.roadUsers,
          locationName: loc?.name || selectedEvent.locationId,
          locationType: loc?.locationType || 'Intersection',
          contributingFactors: selectedEvent.contributingFactors,
          measurementLimitations: selectedEvent.measurementLimitations,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Failed to generate AI explanation.');
      }
      const exp = data.explanation;
      const formatted = `${exp.plainLanguageSummary}\n\nSafety Significance: ${exp.safetySignificance}\n\nRecommended Field Checks:\n${(exp.recommendedFieldChecks || []).map((s: string) => `• ${s}`).join('\n')}\n\nCaveat: ${exp.caveatNote}`;
      saveEventAiExplanation(selectedEvent.id, formatted);
      pushToast({ type: 'success', title: 'Gemini Safety Interpretation Generated' });
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to reach Gemini explanation API.');
    } finally {
      setAiLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[#344B45]">
            Incident Timeline &amp; Explainable Risk Intelligence
          </h1>
          <p className="text-sm text-[#52645C] mt-1">
            Inspect synchronized near-miss events, TTC/PET technical evidence, plain-English risk rationale, and analyst verification without overwriting original AI outputs.
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            setSortBy((s) =>
              s === 'riskDesc' ? 'dateDesc' : s === 'dateDesc' ? 'timestampAsc' : 'riskDesc'
            )
          }
          className="inline-flex items-center gap-2 px-3 py-2 bg-[#FFFFFF] border border-[#DCE5DC] text-xs font-medium text-[#344B45] rounded-md hover:border-[#B9D9CC] whitespace-nowrap"
        >
          <ArrowUpDown className="w-3.5 h-3.5" />
          Sort:{' '}
          {sortBy === 'riskDesc'
            ? 'Highest Risk / Severity'
            : sortBy === 'dateDesc'
              ? 'Most Recent'
              : 'Video Timestamp'}
        </button>
      </div>

      {/* Filters Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-4">
        <div>
          <label htmlFor="ev-risk-filter" className="block text-xs text-[#52645C] mb-1">
            Risk Category
          </label>
          <select
            id="ev-risk-filter"
            value={riskFilter}
            onChange={(e) => {
              setRiskFilter(e.target.value as 'ALL' | RiskCategory);
              setPage(1);
            }}
            className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-1.5 text-sm text-[#344B45]"
          >
            <option value="ALL">All Risk Levels</option>
            <option value="Critical">Critical (75–100)</option>
            <option value="High">High (50–74)</option>
            <option value="Medium">Medium (25–49)</option>
            <option value="Low">Low (0–24)</option>
          </select>
        </div>

        <div>
          <label htmlFor="ev-status-filter" className="block text-xs text-[#52645C] mb-1">
            Validation Status
          </label>
          <select
            id="ev-status-filter"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as 'ALL' | ValidationStatus);
              setPage(1);
            }}
            className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-1.5 text-sm text-[#344B45]"
          >
            <option value="ALL">All Validation States</option>
            {VALIDATION_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="ev-type-filter" className="block text-xs text-[#52645C] mb-1">
            Conflict Classification
          </label>
          <select
            id="ev-type-filter"
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value as 'ALL' | ConflictType);
              setPage(1);
            }}
            className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-1.5 text-sm text-[#344B45]"
          >
            <option value="ALL">All Conflict Types</option>
            {CONFLICT_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="ev-user-filter" className="block text-xs text-[#52645C] mb-1">
            Road User
          </label>
          <select
            id="ev-user-filter"
            value={roadUserFilter}
            onChange={(e) => {
              setRoadUserFilter(e.target.value as 'ALL' | DetectedObjectClass);
              setPage(1);
            }}
            className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-1.5 text-sm text-[#344B45]"
          >
            <option value="ALL">All Road Users</option>
            <option value="person">Pedestrian</option>
            <option value="motorcycle">Motorcycle</option>
            <option value="bicycle">Bicycle</option>
            <option value="car">Car</option>
            <option value="bus">Bus</option>
            <option value="truck">Truck</option>
            <option value="auto_rickshaw">Auto Rickshaw</option>
          </select>
        </div>

        <div>
          <label htmlFor="ev-time-filter" className="block text-xs text-[#52645C] mb-1">
            Time Range
          </label>
          <select
            id="ev-time-filter"
            value={timeRangeFilter}
            onChange={(e) => {
              setTimeRangeFilter(e.target.value as 'ALL' | '24H' | '7D' | '30D');
              setPage(1);
            }}
            className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-1.5 text-sm text-[#344B45]"
          >
            <option value="ALL">All Dates</option>
            <option value="24H">Last 24 Hours</option>
            <option value="7D">Last 7 Days</option>
            <option value="30D">Last 30 Days</option>
          </select>
        </div>

        <div>
          <label htmlFor="ev-source-filter" className="block text-xs text-[#52645C] mb-1">
            Data Source
          </label>
          <select
            id="ev-source-filter"
            value={sourceFilter}
            onChange={(e) => {
              setSourceFilter(e.target.value as 'ALL' | 'REAL' | 'DEMO');
              setPage(1);
            }}
            className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-1.5 text-sm text-[#344B45]"
          >
            <option value="ALL">All Sources (Separated)</option>
            <option value="REAL">Real CV / AI Results Only</option>
            <option value="DEMO">Demonstration Dataset Only</option>
          </select>
        </div>
      </div>

      {/* Feature 4: Chronological Incident Timeline Strip */}
      {filtered.length > 0 && (
        <section
          aria-label="Synchronized Incident Timeline"
          className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-4 shadow-2xs space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#52645C]">
              Chronological Incident Strip ({filtered.length} matching events)
            </h2>
            <div className="flex items-center gap-3 text-[11px] text-[#52645C]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#D97868]" /> Critical
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#F28C38]" /> High / Near-Miss
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#E9B94D]" /> Medium
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#398B78]" /> Low
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            {filtered
              .slice()
              .sort((a, b) => a.timestampSec - b.timestampSec)
              .slice(0, 24)
              .map((ev) => {
                const isSel = selectedEvent?.id === ev.id;
                const dotClass =
                  ev.riskCategory === 'Critical'
                    ? 'bg-[#D97868]'
                    : ev.riskCategory === 'High'
                      ? 'bg-[#F28C38]'
                      : ev.riskCategory === 'Medium'
                        ? 'bg-[#E9B94D]'
                        : 'bg-[#398B78]';
                return (
                  <button
                    key={ev.id}
                    type="button"
                    onClick={() => setSearchParams({ eventId: ev.id })}
                    className={`shrink-0 px-3 py-2 rounded-lg border text-left transition-colors ${
                      isSel
                        ? 'bg-[#F5F8F2] border-[#344B45] shadow-2xs'
                        : 'bg-[#FFFFFF] border-[#DCE5DC] hover:border-[#398B78]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 text-[11px] font-mono text-[#344B45]">
                      <span className={`w-2 h-2 rounded-full ${dotClass}`} />
                      <span>@{ev.timestampSec.toFixed(1)}s</span>
                      <span className="text-[#52645C]">· {ev.riskScore}/100</span>
                    </div>
                    <p className="text-xs font-medium text-[#344B45] truncate max-w-[155px] mt-0.5">
                      {ev.conflictType}
                    </p>
                  </button>
                );
              })}
          </div>
        </section>
      )}

      {/* Split Table + Inspection & Validation Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-w-0">
        <div className="lg:col-span-7 min-w-0 bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] overflow-hidden flex flex-col">
          <div className="overflow-x-auto flex-1">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#DCE5DC] bg-[#EDF4EC] text-xs text-[#52645C]">
                  <th className="py-3 px-4 font-medium">Conflict, Users &amp; Zone</th>
                  <th className="py-3 px-4 font-medium">TTC / PET</th>
                  <th className="py-3 px-4 font-medium">Provisional Risk</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5DC] text-sm">
                {paginated.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-10 text-center text-sm text-[#52645C]">
                      No conflict events match the active filters.
                    </td>
                  </tr>
                ) : (
                  paginated.map((ev) => {
                    const loc = locations.find((l) => l.id === ev.locationId);
                    const isSelected = selectedEvent?.id === ev.id;
                    return (
                      <tr
                        key={ev.id}
                        className={`transition-colors ${
                          isSelected ? 'bg-[#F28C38]/15' : 'hover:bg-[#EDF4EC]/60'
                        }`}
                      >
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setSearchParams({ eventId: ev.id })}
                              className="text-left font-medium text-[#344B45] hover:text-[#398B78]"
                            >
                              {ev.conflictType}
                            </button>
                            {ev.isDemonstration && (
                              <span className="px-1.5 py-0.5 rounded bg-[#F28C38]/15 text-[#398B78] font-mono text-[10px]">
                                DEMO
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-[#52645C] mt-0.5">
                            {ev.roadUsers.map((r) => r.replace('_', ' ')).join(' + ')} ·{' '}
                            {loc?.name || ev.locationId} · T={ev.timestampSec.toFixed(1)}s
                          </p>
                          <p className="text-[11px] font-mono text-[#52645C]/80 mt-0.5">
                            ID: {ev.id}
                            {ev.involvedTrackIds?.length ? ` · ${ev.involvedTrackIds.join(' ↔ ')}` : ''}
                          </p>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-xs text-[#344B45] whitespace-nowrap">
                          <div>TTC: {ev.estimatedTtcSec !== null ? `${ev.estimatedTtcSec}s` : 'N/A'}</div>
                          <div className="text-[#52645C]">
                            PET:{' '}
                            {ev.estimatedPetSec !== undefined && ev.estimatedPetSec !== null
                              ? `${ev.estimatedPetSec}s`
                              : 'N/A'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <RiskIndicator category={ev.riskCategory} score={ev.riskScore} compact />
                          <p className="text-[11px] font-mono text-[#52645C] mt-0.5">
                            Conf {Math.round(ev.detectionConfidence * 100)}%
                          </p>
                        </td>
                        <td className="py-3 px-4 text-xs text-[#344B45] whitespace-nowrap">
                          {ev.validationStatus}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <div className="px-4 py-3 border-t border-[#DCE5DC] bg-[#EDF4EC] flex items-center justify-between text-xs text-[#52645C]">
            <span className="font-mono tabular-nums">
              Showing {paginated.length} of {filtered.length} events
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Previous page"
                className="p-1.5 rounded border border-[#DCE5DC] disabled:opacity-40 text-[#344B45]"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="font-mono tabular-nums">
                {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                aria-label="Next page"
                className="p-1.5 rounded border border-[#DCE5DC] disabled:opacity-40 text-[#344B45]"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Right: Transparent Risk Scoring Breakdown & Human Validation */}
        <div className="lg:col-span-5 min-w-0">
          {selectedEvent ? (
            <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-5">
              <div className="flex flex-col gap-3">
                <div className="min-w-0 space-y-1">
                  <RiskIndicator
                    category={selectedEvent.riskCategory}
                    score={selectedEvent.riskScore}
                  />
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    {selectedEvent.verificationStatus && (
                      <span className="px-2 py-0.5 rounded bg-[#EDF4EC] border border-[#DCE5DC] text-[11px] font-mono font-semibold text-[#344B45]">
                        {selectedEvent.verificationStatus}
                      </span>
                    )}
                    {selectedEvent.eventSubtype && (
                      <span className="px-2 py-0.5 rounded bg-[#F5F8F2] border border-[#DCE5DC] text-[11px] font-mono text-[#52645C]">
                        {selectedEvent.eventSubtype}
                      </span>
                    )}
                  </div>
                  <h2 className="text-lg font-medium text-[#344B45] pt-1">
                    {selectedEvent.conflictType}
                  </h2>
                  <p className="text-xs text-[#52645C]">
                    Original AI Classification:{' '}
                    <span className="text-[#344B45] font-medium">
                      {selectedEvent.originalConflictType}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-testid="replay-event-clip-btn"
                    onClick={() =>
                      navigate(
                        `/video-analysis/${selectedEvent.videoId}?eventId=${encodeURIComponent(
                          selectedEvent.id
                        )}&t=${selectedEvent.timestampSec}&replay=1`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-[#E9B94D] hover:bg-[#DBA738] border border-[#CFA032] rounded-full text-xs font-medium text-[#344B45] whitespace-nowrap cursor-pointer"
                  >
                    <Play className="w-3.5 h-3.5" />
                    Replay Clip
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      navigate(
                        `/video-analysis/${selectedEvent.videoId}?eventId=${encodeURIComponent(
                          selectedEvent.id
                        )}&t=${selectedEvent.timestampSec}`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-[#F5F8F2] border border-[#DCE5DC] hover:border-[#B9D9CC] rounded-full text-xs font-medium text-[#344B45] whitespace-nowrap cursor-pointer"
                  >
                    <Video className="w-3.5 h-3.5" />
                    Inspect Frame
                  </button>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC] space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#52645C]">
                  Why Classified as Risky
                </p>
                <p className="text-sm text-[#344B45] leading-relaxed">
                  {selectedEvent.evidenceSummary}
                </p>
              </div>
              <EvidenceFrameViewer event={selectedEvent} video={selectedEventVideo} />
              <p className="text-[11px] px-2.5 py-1.5 rounded bg-[#E9B94D]/12 border border-[#E9B94D]/35 text-[#8A5608]">
                Incident ID: <span className="font-mono font-semibold">{selectedEvent.id}</span> · Frame #{selectedEvent.frameNumber} · Provisional conflict-risk indicator ONLY, not validated accident probability.
              </p>
              {selectedEvent.involvedTrackIds && selectedEvent.involvedTrackIds.length > 0 && (
                <p className="text-xs font-mono text-[#398B78]">
                  Involved Track IDs: {selectedEvent.involvedTrackIds.join(' ↔ ')} · At T=
                  {selectedEvent.timestampSec.toFixed(1)}s ({selectedEvent.roadUsers.join(', ')})
                </p>
              )}

              {/* Separate Confidence vs Provisional Risk Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3.5 rounded-md bg-[#EDF4EC] border border-[#DCE5DC] text-xs">
                <div>
                  <p className="text-[#52645C]">Provisional Risk</p>
                  <p className="text-sm font-mono tabular-nums font-semibold text-[#344B45] mt-0.5">
                    {selectedEvent.riskScore} / 100
                  </p>
                </div>
                <div>
                  <p className="text-[#52645C]">Detection Confidence</p>
                  <p className="text-sm font-mono tabular-nums font-semibold text-[#398B78] mt-0.5">
                    {Math.round(selectedEvent.detectionConfidence * 100)}%
                  </p>
                </div>
                <div>
                  <p className="text-[#52645C]">Estimated TTC</p>
                  <p className="text-sm font-mono tabular-nums font-semibold text-[#344B45] mt-0.5">
                    {selectedEvent.estimatedTtcSec !== null
                      ? `${selectedEvent.estimatedTtcSec}s`
                      : 'Unavailable'}
                  </p>
                </div>
                <div>
                  <p className="text-[#52645C]">Estimated PET</p>
                  <p className="text-sm font-mono tabular-nums font-semibold text-[#344B45] mt-0.5">
                    {selectedEvent.estimatedPetSec !== undefined && selectedEvent.estimatedPetSec !== null
                      ? `${selectedEvent.estimatedPetSec}s`
                      : 'Unavailable'}
                  </p>
                </div>
                <div>
                  <p className="text-[#52645C]">Min Separation</p>
                  <p className="text-sm font-mono tabular-nums font-semibold text-[#344B45] mt-0.5">
                    {selectedEvent.estimatedMinSeparationMeters !== undefined &&
                    selectedEvent.estimatedMinSeparationMeters !== null
                      ? `${selectedEvent.estimatedMinSeparationMeters} m`
                      : selectedEvent.estimatedMinSeparationPx !== null
                        ? `${selectedEvent.estimatedMinSeparationPx} px`
                        : 'Unavailable'}
                  </p>
                </div>
                <div>
                  <p className="text-[#52645C]">Evasive Action</p>
                  <p
                    className={`text-xs font-mono mt-1 ${
                      selectedEvent.evasiveManeuverDetected ? 'text-[#398B78]' : 'text-[#52645C]'
                    }`}
                  >
                    {selectedEvent.evasiveManeuverDetected ? 'Detected' : 'Not detected'}
                  </p>
                </div>
                <div>
                  <p className="text-[#52645C]">Measurement Quality</p>
                  <p className="text-xs font-mono text-[#7A5810] mt-1">
                    {selectedEvent.measurementQuality.replace('_', ' ')}
                  </p>
                </div>
              </div>

              <div className="space-y-2 text-xs">
                <p className="font-semibold text-[#344B45]">Contributing Factors</p>
                <ul className="space-y-1 text-[#52645C]">
                  {selectedEvent.contributingFactors.map((f, idx) => (
                    <li key={idx}>• {f}</li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2 text-xs p-3 rounded-md bg-[#F5F8F2] border border-[#DCE5DC]">
                <p className="font-semibold text-[#7A5810]">Measurement Limitations</p>
                <ul className="space-y-1 text-[#52645C]">
                  {selectedEvent.measurementLimitations.map((m, idx) => (
                    <li key={idx}>• {m}</li>
                  ))}
                </ul>
              </div>

              {/* Gemini Explanation Trigger */}
              <div className="pt-2 border-t border-[#DCE5DC] space-y-2">
                <button
                  type="button"
                  disabled={aiLoading}
                  onClick={handleAiExplain}
                  className="inline-flex items-center gap-2 px-3.5 py-2 bg-[#EDF4EC] hover:bg-[#D5E0D0] border border-[#344B45]/50 text-[#398B78] text-xs font-medium rounded-full transition-colors"
                >
                  {aiLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Cpu className="w-3.5 h-3.5" />
                  )}
                  {aiLoading ? 'Interpreting with Gemini...' : 'Generate Plain-Language Interpretation'}
                </button>

                {aiError && (
                  <div role="alert" className="p-3 rounded-md bg-[#D97868]/10 border border-[#D97868]/40 text-xs text-[#344B45] flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-[#D97868] shrink-0 mt-0.5" />
                    <span>{aiError}</span>
                  </div>
                )}

                {selectedEvent.aiExplanation && (
                  <div className="p-3.5 rounded-md bg-[#EDF4EC] border border-[#344B45]/35 text-xs text-[#344B45] whitespace-pre-line leading-relaxed">
                    {selectedEvent.aiExplanation}
                  </div>
                )}
              </div>

              {/* Human Validation Workflow */}
              <div className="pt-4 border-t border-[#DCE5DC] space-y-3">
                <h3 className="text-sm font-semibold text-[#344B45]">Human Analyst Validation</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="review-status" className="block text-xs text-[#52645C] mb-1">
                      Validation Status
                    </label>
                    <select
                      id="review-status"
                      disabled={!canReview}
                      value={reviewStatus}
                      onChange={(e) => setReviewStatus(e.target.value as ValidationStatus)}
                      className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-1.5 text-sm text-[#344B45]"
                    >
                      {VALIDATION_STATUSES.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="review-type" className="block text-xs text-[#52645C] mb-1">
                      Analyst Classification
                    </label>
                    <select
                      id="review-type"
                      disabled={!canReview}
                      value={reviewType}
                      onChange={(e) => setReviewType(e.target.value as ConflictType)}
                      className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-1.5 text-sm text-[#344B45]"
                    >
                      {CONFLICT_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {t}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <label htmlFor="review-notes" className="block text-xs text-[#52645C] mb-1">
                    Analyst Notes
                  </label>
                  <textarea
                    id="review-notes"
                    rows={2}
                    disabled={!canReview}
                    value={reviewNotes}
                    onChange={(e) => setReviewNotes(e.target.value)}
                    placeholder="Document visibility obstructions, signal timing observations, or false-positive reasoning..."
                    className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45]"
                  />
                </div>

                <button
                  type="button"
                  disabled={!canReview || saving}
                  onClick={handleSaveReview}
                  className="w-full px-4 py-2 bg-[#E9B94D] hover:bg-[#DBA738] disabled:opacity-50 text-[#344B45] border border-[#CFA032] text-sm font-medium rounded-full transition-colors"
                >
                  {canReview
                    ? saving
                      ? 'Saving Validation...'
                      : 'Save Analyst Validation'
                    : 'Viewers Cannot Modify Event Validations'}
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-8 text-center text-sm text-[#52645C]">
              Select a conflict event from the table to inspect its scoring breakdown and review controls.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
