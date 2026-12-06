import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  BarChart3,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileJson,
  FileSpreadsheet,
  FileText,
  Info,
  Lightbulb,
  ShieldAlert,
  Sparkles,
  Users,
} from 'lucide-react';
import { withMediaToken } from '../lib/apiClient';
import { formatVideoTimestamp } from '../engine/videoIntelligenceSummary';
import { downloadAiVideoSummaryPdf } from '../engine/videoIntelligencePdf';
import type { ConflictEvent, RoadshadowAiVideoSummary, VideoRecord } from '../types/roadshadow';

interface AiVideoIntelligencePanelProps {
  video: VideoRecord;
  summary: RoadshadowAiVideoSummary;
  events: ConflictEvent[];
  onSeekTo: (timestampSec: number) => void;
  onSelectEvent?: (eventId: string) => void;
}

function getSeverityBadgeClass(severity: string): string {
  switch (severity.toUpperCase()) {
    case 'CRITICAL':
      return 'bg-[#DC5555]/15 text-[#B91C1C] border-[#DC5555]/40';
    case 'HIGH':
      return 'bg-[#F28C38]/15 text-[#C2410C] border-[#F28C38]/40';
    case 'MEDIUM':
      return 'bg-[#E8A23B]/15 text-[#A16207] border-[#E8A23B]/40';
    case 'LOW':
      return 'bg-[#279B69]/15 text-[#15803D] border-[#279B69]/40';
    default:
      return 'bg-[#E9EEF3] text-[#475569] border-[#D5DEE7]';
  }
}

export function AiVideoIntelligencePanel({
  video,
  summary,
  events,
  onSeekTo,
  onSelectEvent,
}: AiVideoIntelligencePanelProps) {
  const [timelineKindFilter, setTimelineKindFilter] = useState<
    'ALL' | 'conflict_incident' | 'unusual_activity' | 'normal_traffic' | 'hourly_summary'
  >('ALL');
  const [pdfDownloading, setPdfDownloading] = useState(false);
  const [pdfStatusMsg, setPdfStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    setPdfStatusMsg(null);
    setTimelineKindFilter('ALL');
  }, [video.id]);

  const filteredTimeline = useMemo(() => {
    if (timelineKindFilter === 'ALL') return summary.chronologicalTimeline;
    return summary.chronologicalTimeline.filter((item) => item.kind === timelineKindFilter);
  }, [summary.chronologicalTimeline, timelineKindFilter]);

  const intervalRows = useMemo(
    () =>
      summary.trafficStatistics.hourlySummaries.length > 1
        ? summary.trafficStatistics.hourlySummaries
        : summary.trafficStatistics.intervals,
    [summary.trafficStatistics]
  );

  const handleDownloadPdf = () => {
    setPdfDownloading(true);
    setPdfStatusMsg(null);
    try {
      const fileName = downloadAiVideoSummaryPdf(video, summary);
      setPdfStatusMsg(`Downloaded ${fileName}`);
    } catch (err) {
      setPdfStatusMsg(err instanceof Error ? err.message : 'Unable to generate PDF');
    } finally {
      setPdfDownloading(false);
    }
  };

  const handleDownloadJson = () => {
    const blob = new Blob([JSON.stringify({ videoId: video.id, videoTitle: video.title, aiSummary: summary, events }, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ROADSHADOW_AI_Summary_${video.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadCsv = () => {
    const header = [
      'Timestamp',
      'TimestampSec',
      'Kind',
      'Severity',
      'Title',
      'Description',
    ];
    const escapeCsv = (v: unknown) => {
      const s = String(v ?? '');
      return s.includes(',') || s.includes('"') || s.includes('\n')
        ? `"${s.replace(/"/g, '""')}"`
        : s;
    };
    const rows = summary.chronologicalTimeline.map((item) =>
      [
        item.timestampLabel,
        item.timestampSec,
        item.kind,
        item.severity,
        item.title,
        item.description,
      ]
        .map(escapeCsv)
        .join(',')
    );
    const csv = [header.join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ROADSHADOW_Timeline_${video.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section
      data-testid="roadshadow-ai-video-summary-panel"
      className="bg-[#FFFFFF] border border-[#16A6B6]/35 rounded-xl p-5 space-y-6 shadow-sm"
    >
      {/* Header + Export Actions */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#D5DEE7] pb-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-[#16A6B6]/12 text-[#0E7490] border border-[#16A6B6]/30">
              <Sparkles className="w-3.5 h-3.5" />
              ROADSHADOW AI VIDEO SUMMARY
            </span>
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                summary.coverageComplete
                  ? 'bg-[#279B69]/12 text-[#15803D] border-[#279B69]/30'
                  : 'bg-[#DC5555]/12 text-[#B91C1C] border-[#DC5555]/30'
              }`}
            >
              {summary.coverageComplete ? (
                <CheckCircle2 className="w-3 h-3" />
              ) : (
                <AlertTriangle className="w-3 h-3" />
              )}
              {summary.coverageComplete ? 'Complete Coverage' : 'Partial / Incomplete Coverage'}
            </span>
            <span className="text-[11px] font-mono text-[#5E7185]">
              {summary.generatorMode === 'local_cv_plus_gemini'
                ? 'Local CV + Grounded Gemini'
                : 'Local Offline Deterministic CV'}
            </span>
          </div>
          <h2 className="text-lg font-bold text-[#25364A] mt-2">
            AI Video Intelligence &amp; Automatic Incident Summary
          </h2>
          <p className="text-xs text-[#5E7185] mt-0.5">{summary.coverageNote}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="download-ai-summary-pdf-btn"
            onClick={handleDownloadPdf}
            disabled={pdfDownloading}
            className="px-3.5 py-2 rounded-lg bg-[#25364A] hover:bg-[#1B2838] text-white text-xs font-semibold flex items-center gap-1.5 shadow-sm disabled:opacity-60"
          >
            <FileText className="w-3.5 h-3.5" />
            {pdfDownloading ? 'Generating PDF...' : 'Download 8-Section PDF'}
          </button>
          <button
            type="button"
            onClick={handleDownloadCsv}
            className="px-3 py-2 rounded-lg bg-[#F4F7FA] hover:bg-[#E9EEF3] border border-[#D5DEE7] text-[#25364A] text-xs font-medium flex items-center gap-1.5"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#16A6B6]" />
            Timeline CSV
          </button>
          <button
            type="button"
            onClick={handleDownloadJson}
            className="px-3 py-2 rounded-lg bg-[#F4F7FA] hover:bg-[#E9EEF3] border border-[#D5DEE7] text-[#25364A] text-xs font-medium flex items-center gap-1.5"
          >
            <FileJson className="w-3.5 h-3.5 text-[#F28C38]" />
            JSON
          </button>
          {video.annotatedVideoUrl && (
            <a
              href={withMediaToken(video.annotatedVideoUrl)}
              download
              className="px-3 py-2 rounded-lg bg-[#16A6B6]/10 hover:bg-[#16A6B6]/20 border border-[#16A6B6]/35 text-[#0E7490] text-xs font-semibold flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Annotated MP4
            </a>
          )}
        </div>
      </div>

      {pdfStatusMsg && (
        <div className="px-3 py-2 rounded-md bg-[#279B69]/10 border border-[#279B69]/30 text-xs text-[#15803D] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{pdfStatusMsg}</span>
        </div>
      )}

      {/* Section A: Overview KPI Cards + Section 2 Metadata */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
        <div className="p-3 rounded-lg bg-[#F4F7FA] border border-[#D5DEE7]">
          <p className="text-[11px] font-medium text-[#5E7185]">Video Duration</p>
          <p className="text-base font-bold font-mono text-[#25364A] mt-0.5">
            {formatVideoTimestamp(summary.videoOverview.durationSec)}
          </p>
          <p className="text-[10px] text-[#5E7185]">
            {summary.videoOverview.resolution} · {summary.videoOverview.fps} fps
          </p>
        </div>
        <div className="p-3 rounded-lg bg-[#F4F7FA] border border-[#D5DEE7]">
          <p className="text-[11px] font-medium text-[#5E7185]">Tracked Vehicles</p>
          <p className="text-base font-bold font-mono text-[#16A6B6] mt-0.5">
            {summary.videoOverview.totalTrackedVehicles}
          </p>
          <p className="text-[10px] text-[#5E7185]">Deduplicated track IDs</p>
        </div>
        <div className="p-3 rounded-lg bg-[#F4F7FA] border border-[#D5DEE7]">
          <p className="text-[11px] font-medium text-[#5E7185]">Pedestrians</p>
          <p className="text-base font-bold font-mono text-[#25364A] mt-0.5">
            {summary.videoOverview.totalPedestrians}
          </p>
          <p className="text-[10px] text-[#5E7185]">Unique foot-traffic tracks</p>
        </div>
        <div className="p-3 rounded-lg bg-[#F4F7FA] border border-[#D5DEE7]">
          <p className="text-[11px] font-medium text-[#5E7185]">Major Incidents</p>
          <p
            className={`text-base font-bold font-mono mt-0.5 ${
              summary.majorIncidents.length > 0 ? 'text-[#DC5555]' : 'text-[#279B69]'
            }`}
          >
            {summary.majorIncidents.length}
          </p>
          <p className="text-[10px] text-[#5E7185]">Total events: {summary.videoOverview.totalDetectedEvents}</p>
        </div>
        <div className="p-3 rounded-lg bg-[#F4F7FA] border border-[#D5DEE7]">
          <p className="text-[11px] font-medium text-[#5E7185]">Unusual Activities</p>
          <p className="text-base font-bold font-mono text-[#F28C38] mt-0.5">
            {summary.unusualActivityReport.length}
          </p>
          <p className="text-[10px] text-[#5E7185]">Human review flagged</p>
        </div>
        <div className="p-3 rounded-lg bg-[#F4F7FA] border border-[#D5DEE7]">
          <p className="text-[11px] font-medium text-[#5E7185]">Camera</p>
          <p className="text-xs font-semibold text-[#25364A] mt-1 truncate" title={summary.videoOverview.cameraIdentifier}>
            {summary.videoOverview.cameraIdentifier}
          </p>
          <p className="text-[10px] text-[#5E7185] truncate">{summary.videoOverview.fileName}</p>
        </div>
      </div>

      {/* Section B: 1. Executive Summary + 5. Safety Analysis */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-4 rounded-xl bg-[#F4F7FA] border border-[#D5DEE7] space-y-2">
          <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#0E7490]">
            <Info className="w-4 h-4" />
            1. Executive Summary
          </div>
          <p
            data-testid="ai-summary-executive"
            className="text-sm text-[#25364A] leading-relaxed break-words [overflow-wrap:anywhere]"
          >
            {summary.executiveSummary}
          </p>
        </div>

        <div className="p-4 rounded-xl bg-[#F4F7FA] border border-[#D5DEE7] space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-[#25364A]">
              <ShieldAlert className="w-4 h-4 text-[#F28C38]" />
              5. Safety Analysis (Most Concerning Observation)
            </span>
            {summary.safetyAnalysis.humanVerificationRequired && (
              <span className="px-2 py-0.5 rounded bg-[#E8A23B]/15 text-[#A16207] text-[10px] font-semibold">
                Human Review Required
              </span>
            )}
          </div>
          <p className="text-sm font-semibold text-[#25364A]">
            {summary.safetyAnalysis.mostConcerningTitle}
          </p>
          <p className="text-xs text-[#475569] leading-relaxed">{summary.safetyAnalysis.whyFlagged}</p>
          {summary.safetyAnalysis.supportingEvidence.length > 0 && (
            <ul className="space-y-1 text-xs text-[#25364A]">
              {summary.safetyAnalysis.supportingEvidence.map((item, idx) => (
                <li key={idx} className="flex items-start gap-1.5">
                  <span className="text-[#16A6B6] font-bold">•</span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      {/* Section C: 3. Major Incidents + Evidence Thumbnails */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#25364A] flex items-center gap-2">
            <AlertOctagon className="w-4 h-4 text-[#DC5555]" />
            3. Major Incidents &amp; High-Risk Interactions ({summary.majorIncidents.length})
          </h3>
          <span className="text-[11px] text-[#5E7185]">
            Confidence = detection certainty · Severity = collision risk · Click timestamp to inspect
          </span>
        </div>

        {summary.majorIncidents.length === 0 ? (
          <div className="p-4 rounded-lg bg-[#279B69]/8 border border-[#279B69]/25 text-xs text-[#15803D] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>No major dangerous traffic interactions or collision candidates crossed risk thresholds in this video.</span>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {summary.majorIncidents.map((inc) => (
              <div
                key={inc.id}
                className="rounded-xl border border-[#D5DEE7] bg-[#FFFFFF] p-3.5 space-y-2.5 hover:border-[#16A6B6] transition-colors"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-bold ${getSeverityBadgeClass(inc.severity)}`}
                      >
                        {inc.severity}
                      </span>
                      <span className="text-xs font-bold text-[#25364A]">{inc.category}</span>
                    </div>
                    <p className="text-[11px] text-[#5E7185] font-mono">
                      Detection Confidence: {Math.round(inc.confidenceScore * 100)}% · Duration: {inc.durationSec.toFixed(1)}s
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onSeekTo(inc.timestampSec);
                      onSelectEvent?.(inc.id);
                    }}
                    className="px-2.5 py-1 rounded bg-[#16A6B6]/10 hover:bg-[#16A6B6]/20 text-[#0E7490] font-mono text-xs font-semibold shrink-0"
                  >
                    @{inc.timestampLabel}
                  </button>
                </div>

                {inc.evidenceImageUrl && (
                  <img
                    src={withMediaToken(inc.evidenceImageUrl)}
                    alt={`Incident evidence at ${inc.timestampLabel}`}
                    className="w-full h-36 object-cover rounded-lg border border-[#D5DEE7]"
                  />
                )}

                <p className="text-xs text-[#25364A] leading-relaxed">{inc.description}</p>
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-[#5E7185] pt-1 border-t border-[#E9EEF3]">
                  <span>TTC: {inc.ttcSec !== null ? `${inc.ttcSec.toFixed(2)}s` : 'N/A'}</span>
                  <span>· PET: {inc.petSec !== null ? `${inc.petSec.toFixed(2)}s` : 'N/A'}</span>
                  <span>· Sep: {inc.minSeparationText}</span>
                  <span>· {inc.objectsInvolved.join(' & ')}</span>
                </div>
                <p className="text-[10px] font-medium text-[#A16207]">{inc.verificationStatus}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Section D: 4. Interactive Chronological Timeline + 6. Neutral Unusual Activity Report */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Chronological Timeline */}
        <div className="lg:col-span-7 rounded-xl border border-[#D5DEE7] bg-[#F4F7FA] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#25364A] flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#16A6B6]" />
              4. Chronological Event Timeline ({filteredTimeline.length})
            </h3>
            <select
              value={timelineKindFilter}
              onChange={(e) =>
                setTimelineKindFilter(e.target.value as typeof timelineKindFilter)
              }
              className="px-2.5 py-1 rounded-md border border-[#D5DEE7] bg-[#FFFFFF] text-xs text-[#25364A]"
            >
              <option value="ALL">All Timeline Entries</option>
              <option value="conflict_incident">Conflict Incidents</option>
              <option value="unusual_activity">Unusual Activities</option>
              <option value="hourly_summary">Hourly / Interval Rollups</option>
              <option value="normal_traffic">Traffic Periods</option>
            </select>
          </div>

          <div className="max-h-80 overflow-y-auto space-y-2 pr-1">
            {filteredTimeline.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => onSeekTo(item.timestampSec)}
                className="w-full text-left p-2.5 rounded-lg bg-[#FFFFFF] border border-[#D5DEE7] hover:border-[#16A6B6] transition-colors flex items-start gap-3"
              >
                <span className="px-2 py-0.5 rounded bg-[#25364A] text-white font-mono text-[11px] shrink-0 mt-0.5">
                  {item.timestampLabel}
                </span>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`px-1.5 py-0.2 rounded border text-[10px] font-semibold ${getSeverityBadgeClass(item.severity)}`}
                    >
                      {item.severity}
                    </span>
                    <span className="text-xs font-semibold text-[#25364A]">{item.title}</span>
                  </div>
                  <p className="text-xs text-[#5E7185] leading-snug">{item.description}</p>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Section 6: Unusual Activity Report (Strictly Neutral & Separate) */}
        <div className="lg:col-span-5 rounded-xl border border-[#F28C38]/40 bg-[#FFF9F2] p-4 space-y-3">
          <div>
            <h3 className="text-sm font-bold text-[#25364A] flex items-center gap-2">
              <Eye className="w-4 h-4 text-[#F28C38]" />
              6. Unusual Activity Report ({summary.unusualActivityReport.length})
            </h3>
            <p className="text-[11px] text-[#7C522B] mt-0.5">
              Automated visual anomaly flags separated from traffic incidents. Neutral descriptions — human verification required.
            </p>
          </div>

          {summary.unusualActivityReport.length === 0 ? (
            <div className="p-3 rounded-lg bg-[#FFFFFF] border border-[#F28C38]/25 text-xs text-[#5E7185]">
              No stationary obstructions, counter-flow outliers, pedestrian clusters, or restricted-zone incursions flagged in this footage.
            </div>
          ) : (
            <div className="max-h-72 overflow-y-auto space-y-2.5 pr-1">
              {summary.unusualActivityReport.map((ua) => (
                <div
                  key={ua.id}
                  className="p-3 rounded-lg bg-[#FFFFFF] border border-[#F28C38]/30 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#C2410C]">
                      {ua.activity_type} · {ua.category_label}
                    </span>
                    <button
                      type="button"
                      onClick={() => onSeekTo(ua.timestamp)}
                      className="px-2 py-0.5 rounded bg-[#F28C38]/15 text-[#C2410C] font-mono text-[11px] font-semibold"
                    >
                      @{formatVideoTimestamp(ua.timestamp)}
                    </button>
                  </div>
                  <p className="text-xs text-[#25364A] leading-snug">{ua.description}</p>
                  {ua.evidence_screenshot_url && (
                    <img
                      src={withMediaToken(ua.evidence_screenshot_url)}
                      alt={`Unusual activity frame at ${formatVideoTimestamp(ua.timestamp)}`}
                      className="w-full h-24 object-cover rounded border border-[#D5DEE7]"
                    />
                  )}
                  <p className="text-[10px] text-[#5E7185] font-mono">
                    Confidence: {Math.round(ua.confidence * 100)}% · Duration: {ua.duration_sec.toFixed(1)}s · Tracks: {ua.track_ids.join(', ') || 'N/A'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Section E: 7. Traffic Statistics & Interval Density + 8. Recommendations */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-7 rounded-xl border border-[#D5DEE7] bg-[#F4F7FA] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[#25364A] flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-[#16A6B6]" />
              7. Traffic Statistics &amp; Interval Density
            </h3>
            <span className="text-[11px] text-[#5E7185] flex items-center gap-1">
              <Users className="w-3.5 h-3.5" />
              Unique Track IDs (no frame double-counting)
            </span>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 text-center">
            {[
              { label: 'Cars', val: summary.trafficStatistics.cars },
              { label: 'Motorcycles', val: summary.trafficStatistics.motorcycles },
              { label: 'Buses', val: summary.trafficStatistics.buses },
              { label: 'Trucks', val: summary.trafficStatistics.trucks },
              { label: 'Bicycles', val: summary.trafficStatistics.bicycles },
              { label: 'Pedestrians', val: summary.trafficStatistics.pedestrians },
            ].map((stat) => (
              <div key={stat.label} className="p-2 rounded-lg bg-[#FFFFFF] border border-[#D5DEE7]">
                <p className="text-[10px] text-[#5E7185]">{stat.label}</p>
                <p className="text-sm font-bold font-mono text-[#25364A]">{stat.val}</p>
              </div>
            ))}
          </div>

          {intervalRows.length > 0 && (
            <div className="overflow-x-auto max-h-52 overflow-y-auto rounded-lg border border-[#D5DEE7] bg-[#FFFFFF]">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#E9EEF3] text-[#5E7185] text-[11px]">
                  <tr>
                    <th className="py-1.5 px-2.5">Interval</th>
                    <th className="py-1.5 px-2.5">Vehicles</th>
                    <th className="py-1.5 px-2.5">Pedestrians</th>
                    <th className="py-1.5 px-2.5">Density</th>
                    <th className="py-1.5 px-2.5">Dominant Flow</th>
                    <th className="py-1.5 px-2.5">Events</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9EEF3]">
                  {intervalRows.map((iv) => (
                    <tr
                      key={iv.label}
                      onClick={() => onSeekTo(iv.interval_start_sec)}
                      className="hover:bg-[#F4F7FA] cursor-pointer"
                    >
                      <td className="py-1.5 px-2.5 font-mono text-[#0E7490]">{iv.label}</td>
                      <td className="py-1.5 px-2.5 font-mono">{iv.active_vehicles}</td>
                      <td className="py-1.5 px-2.5 font-mono">{iv.active_pedestrians}</td>
                      <td className="py-1.5 px-2.5 capitalize">{iv.density_level}</td>
                      <td className="py-1.5 px-2.5 text-[#5E7185]">{iv.dominant_flow}</td>
                      <td className="py-1.5 px-2.5 font-mono">{iv.event_count}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Section 8: Recommendations */}
        <div className="lg:col-span-5 rounded-xl border border-[#D5DEE7] bg-[#F4F7FA] p-4 space-y-3">
          <div>
            <h3 className="text-sm font-bold text-[#25364A] flex items-center gap-2">
              <Lightbulb className="w-4 h-4 text-[#16A6B6]" />
              8. Automated Safety Recommendations ({summary.recommendations.length})
            </h3>
            <p className="text-[11px] text-[#5E7185] mt-0.5">
              Generated directly from observed telemetry patterns. Requires engineering and site review.
            </p>
          </div>
          <div className="space-y-2.5">
            {summary.recommendations.map((rec, idx) => (
              <div key={idx} className="p-3 rounded-lg bg-[#FFFFFF] border border-[#D5DEE7] space-y-1">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-xs font-bold text-[#25364A]">{rec.title}</p>
                  <span className="px-1.5 py-0.5 rounded bg-[#16A6B6]/10 text-[#0E7490] text-[10px] font-medium shrink-0">
                    Automated
                  </span>
                </div>
                <p className="text-xs text-[#5E7185] leading-snug">{rec.rationale}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Footer note */}
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E9EEF3] text-[11px] text-[#5E7185]">
        <span className="flex items-center gap-1.5">
          <Activity className="w-3.5 h-3.5 text-[#16A6B6]" />
          Summary anchored strictly to observed detections, ByteTrack trajectories, TTC/PET physics, and configured thresholds.
        </span>
        <span className="flex items-center gap-1">
          <Camera className="w-3.5 h-3.5" />
          Generated {new Date(summary.generatedAt).toLocaleString()}
        </span>
      </div>
    </section>
  );
}
