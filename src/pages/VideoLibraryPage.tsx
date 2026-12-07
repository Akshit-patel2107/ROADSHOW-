import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  Film,
  HardDrive,
  Play,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { ConfirmDialog } from '../components/ToastContainer';
import { useRoadshadow } from '../context/RoadshadowContext';
import { buildRoadshadowAiVideoSummary, formatVideoTimestamp } from '../engine/videoIntelligenceSummary';
import { downloadAiVideoSummaryPdf } from '../engine/videoIntelligencePdf';
import { canPerformAction } from '../engine/validation';
import { roadshadowFetch, withMediaToken } from '../lib/apiClient';
import type { VideoRecord } from '../types/roadshadow';

interface DiskQuickTelemetry {
  totalDiskBytes: number;
  availableDiskBytes: number;
  roadshadowTotalBytes: number;
  originalsBytes: number;
  processedBytes: number;
  freePercent: number;
  warningLevel: 'ok' | 'warning' | 'critical';
  warningMessage: string | null;
}

const PAGE_SIZE = 8;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx >= 2 ? 2 : 0)} ${units[idx]}`;
}

export function VideoLibraryPage() {
  const navigate = useNavigate();
  const {
    currentUser,
    isDemoMode,
    videos,
    projects,
    cameras,
    conflictEvents,
    reports,
    selectedProjectId,
    retryVideoAnalysis,
    deleteVideo,
    pushToast,
  } = useRoadshadow();

  const canModify = currentUser ? canPerformAction(currentUser.role, 'upload_video') : false;

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'Completed' | 'Processing' | 'Failed' | 'HasEvents'>('ALL');
  const [sortBy, setSortBy] = useState<'newest' | 'oldest' | 'largest' | 'name' | 'incidents'>('newest');
  const [page, setPage] = useState(1);
  const [confirmDeleteVideo, setConfirmDeleteVideo] = useState<VideoRecord | null>(null);
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [diskTelemetry, setDiskTelemetry] = useState<DiskQuickTelemetry | null>(null);

  useEffect(() => {
    let active = true;
    const loadDisk = async () => {
      try {
        const resp = await roadshadowFetch('/api/system/health', {
          isDemoMode,
          demoRole: currentUser?.role,
        });
        if (!resp.ok || !active) return;
        const json = (await resp.json()) as { storage?: DiskQuickTelemetry };
        if (json.storage) setDiskTelemetry(json.storage);
      } catch {
        // Offline telemetry fallback omitted cleanly
      }
    };
    void loadDisk();
    return () => {
      active = false;
    };
  }, [isDemoMode, currentUser?.role, videos.length]);

  const projectVideos = useMemo(
    () =>
      videos.filter((v) =>
        selectedProjectId === 'ALL' ? true : v.projectId === selectedProjectId
      ),
    [videos, selectedProjectId]
  );

  const eventCountByVideo = useMemo(() => {
    const map = new Map<string, number>();
    for (const ev of conflictEvents) {
      map.set(ev.videoId, (map.get(ev.videoId) || 0) + 1);
    }
    return map;
  }, [conflictEvents]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = projectVideos.filter((v) => {
      if (q) {
        const projName = projects.find((p) => p.id === v.projectId)?.name || '';
        const match =
          v.title.toLowerCase().includes(q) ||
          v.fileName.toLowerCase().includes(q) ||
          projName.toLowerCase().includes(q) ||
          v.roadType.toLowerCase().includes(q);
        if (!match) return false;
      }
      if (statusFilter === 'Completed') return v.status === 'Completed';
      if (statusFilter === 'Failed') return v.status === 'Failed' || v.status === 'Cancelled';
      if (statusFilter === 'Processing') {
        return v.status !== 'Completed' && v.status !== 'Failed' && v.status !== 'Cancelled';
      }
      if (statusFilter === 'HasEvents') return (eventCountByVideo.get(v.id) || 0) > 0;
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'oldest') return a.createdAt.localeCompare(b.createdAt);
      if (sortBy === 'largest') return (b.fileSizeBytes || 0) - (a.fileSizeBytes || 0);
      if (sortBy === 'name') return a.fileName.localeCompare(b.fileName);
      if (sortBy === 'incidents') {
        return (eventCountByVideo.get(b.id) || 0) - (eventCountByVideo.get(a.id) || 0);
      }
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [projectVideos, searchQuery, statusFilter, sortBy, projects, eventCountByVideo]);

  const totalPages = Math.max(1, Math.ceil(filteredVideos.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const paginatedVideos = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return filteredVideos.slice(start, start + PAGE_SIZE);
  }, [filteredVideos, currentPage]);

  const userLibraryBytes = useMemo(
    () => projectVideos.reduce((acc, v) => acc + (v.fileSizeBytes || 0), 0),
    [projectVideos]
  );

  const handleAnalyseNow = async (video: VideoRecord) => {
    if (!canModify || retryingId) return;
    setRetryingId(video.id);
    try {
      await retryVideoAnalysis(video.id, undefined, 'balanced', 'CV_SERVICE');
    } finally {
      setRetryingId(null);
    }
  };

  const handleQuickSummaryPdf = (video: VideoRecord) => {
    try {
      const cam = cameras.find((c) => c.id === video.cameraId);
      const events = conflictEvents
        .filter((e) => e.videoId === video.id)
        .sort((a, b) => a.timestampSec - b.timestampSec);
      const summary =
        video.aiSummary ||
        buildRoadshadowAiVideoSummary({
          video,
          cameraName: cam?.name,
          events,
          unusualActivities: video.unusualActivities,
          trafficIntervals: video.trafficIntervals,
          coverage: video.coverage,
          geminiAnalysis: video.geminiAnalysis,
        });
      const outName = downloadAiVideoSummaryPdf(video, summary);
      pushToast({
        type: 'success',
        title: 'PDF Summary Exported',
        description: `Saved ${outName}`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Export Failed',
        description: err instanceof Error ? err.message : 'Unable to generate PDF summary.',
      });
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#344B45] flex items-center gap-2">
            <Film className="w-6 h-6 text-[#398B78]" />
            Persistent Video Library
          </h1>
          <p className="text-sm text-[#52645C] mt-1">
            Permanent local user-wise video archive backed by SQLite &amp; <span className="font-mono text-[#344B45]">ROADSHADOW_DATA</span>.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => navigate('/system-health')}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#FFFFFF] hover:bg-[#EDF4EC] border border-[#DCE5DC] text-xs font-medium text-[#344B45] rounded-md"
          >
            <HardDrive className="w-3.5 h-3.5 text-[#398B78]" />
            Storage &amp; Backups
          </button>
          {canModify && (
            <button
              type="button"
              onClick={() => navigate('/upload')}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#E9B94D] hover:bg-[#DBA738] text-[#344B45] border border-[#CFA032] text-xs font-semibold rounded-md shadow-sm"
            >
              <Upload className="w-3.5 h-3.5" />
              Upload Video
            </button>
          )}
        </div>
      </div>

      {/* Disk Space Warning */}
      {diskTelemetry && diskTelemetry.warningLevel !== 'ok' && (
        <div
          role="alert"
          className={`p-3.5 rounded-xl border flex items-start gap-3 text-xs ${
            diskTelemetry.warningLevel === 'critical'
              ? 'bg-[#D97868]/10 border-[#D97868]/45 text-[#344B45]'
              : 'bg-[#E9B94D]/15 border-[#E9B94D]/45 text-[#344B45]'
          }`}
        >
          <AlertTriangle
            className={`w-4 h-4 shrink-0 mt-0.5 ${
              diskTelemetry.warningLevel === 'critical' ? 'text-[#D97868]' : 'text-[#7A5810]'
            }`}
          />
          <span>{diskTelemetry.warningMessage}</span>
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-4">
          <p className="text-xs text-[#52645C]">Total User Videos</p>
          <p data-testid="video-library-total-count" className="text-2xl font-bold font-mono text-[#344B45] mt-1">
            {projectVideos.length}
          </p>
          <p className="text-[11px] text-[#52645C] mt-0.5">
            {projectVideos.filter((v) => v.status === 'Completed').length} analysed ·{' '}
            {projectVideos.filter((v) => Boolean(v.annotatedVideoUrl)).length} annotated MP4
          </p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-4">
          <p className="text-xs text-[#52645C]">User Originals Footprints</p>
          <p className="text-2xl font-bold font-mono text-[#398B78] mt-1">
            {formatBytes(userLibraryBytes)}
          </p>
          <p className="text-[11px] text-[#52645C] mt-0.5">Permanent original video records</p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-4">
          <p className="text-xs text-[#52645C]">Total ROADSHADOW Disk Used</p>
          <p className="text-2xl font-bold font-mono text-[#344B45] mt-1">
            {diskTelemetry ? formatBytes(diskTelemetry.roadshadowTotalBytes) : '—'}
          </p>
          <p className="text-[11px] text-[#52645C] mt-0.5">
            Originals + processed + DB + reports + backups
          </p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-4">
          <p className="text-xs text-[#52645C]">Available Disk Space</p>
          <p className="text-2xl font-bold font-mono text-[#398B78] mt-1">
            {diskTelemetry ? formatBytes(diskTelemetry.availableDiskBytes) : '—'}
          </p>
          <p className="text-[11px] text-[#52645C] mt-0.5">
            {diskTelemetry ? `${diskTelemetry.freePercent}% free of ${formatBytes(diskTelemetry.totalDiskBytes)}` : 'Telemetry unavailable in offline view'}
          </p>
        </div>
      </div>

      {/* Search, Filter & Sort Controls */}
      <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-4 flex flex-col md:flex-row md:items-center gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-[#52645C] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setPage(1);
            }}
            placeholder="Search by original filename, video title, project, or road type..."
            className="w-full pl-9 pr-3 py-2 bg-[#F5F8F2] border border-[#DCE5DC] rounded-md text-xs text-[#344B45] focus:outline-none focus:ring-2 focus:ring-[#398B78]"
          />
        </div>

        <select
          aria-label="Filter videos by status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value as typeof statusFilter);
            setPage(1);
          }}
          className="px-3 py-2 bg-[#F5F8F2] border border-[#DCE5DC] rounded-md text-xs text-[#344B45]"
        >
          <option value="ALL">All Videos ({projectVideos.length})</option>
          <option value="Completed">Analysed / Completed</option>
          <option value="Processing">Queued / Processing</option>
          <option value="Failed">Failed / Cancelled</option>
          <option value="HasEvents">With Flagged Incidents</option>
        </select>

        <select
          aria-label="Sort videos"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
          className="px-3 py-2 bg-[#F5F8F2] border border-[#DCE5DC] rounded-md text-xs text-[#344B45]"
        >
          <option value="newest">Newest Upload First</option>
          <option value="oldest">Oldest Upload First</option>
          <option value="largest">Largest File Size</option>
          <option value="name">Filename (A–Z)</option>
          <option value="incidents">Most Incidents First</option>
        </select>
      </div>

      {/* Video Cards / Table */}
      {paginatedVideos.length === 0 ? (
        <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-10 text-center space-y-3">
          <p className="text-sm font-semibold text-[#344B45]">No matching videos found</p>
          <p className="text-xs text-[#52645C]">
            {projectVideos.length === 0
              ? 'Upload CCTV or dashcam footage to build your persistent local road-safety library.'
              : 'Adjust your search query or status filter.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3" data-testid="video-library-list">
          {paginatedVideos.map((v) => {
            const evCount = eventCountByVideo.get(v.id) || 0;
            const matchingReports = reports.filter((r) => r.projectId === v.projectId);
            const origUrl = withMediaToken(v.fileUrl);
            const annUrl = withMediaToken(v.annotatedVideoUrl);
            const thumbUrl = withMediaToken(v.posterUrl);
            const isWorking = retryingId === v.id;

            return (
              <div
                key={v.id}
                data-testid={`video-library-item-${v.id}`}
                className="bg-[#FFFFFF] border border-[#D6CBB8] hover:border-[#648EBA]/70 rounded-xl p-4 flex flex-col xl:flex-row xl:items-center gap-4 transition-colors min-w-0"
              >
                {/* Thumbnail */}
                <div className="w-full xl:w-48 aspect-video rounded-lg bg-[#263B52] border border-[#D6CBB8] overflow-hidden shrink-0 relative">
                  {thumbUrl ? (
                    <img
                      src={thumbUrl}
                      alt={v.fileName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-slate-400 text-xs">
                      <Film className="w-5 h-5" />
                    </div>
                  )}
                  <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-[#1F2D29]/85 text-white font-mono text-[10px]">
                    {formatVideoTimestamp(v.durationSec)}
                  </span>
                </div>

                {/* Metadata */}
                <div className="flex-1 min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-[#344B45] truncate">{v.title}</h2>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        v.status === 'Completed'
                          ? 'bg-[#398B78]/12 text-[#15803D]'
                          : v.status === 'Failed' || v.status === 'Cancelled'
                            ? 'bg-[#D97868]/12 text-[#B91C1C]'
                            : 'bg-[#398B78]/12 text-[#0E7490]'
                      }`}
                    >
                      {v.status}
                    </span>
                    {v.isDemonstration && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#EDF4EC] text-[#52645C]">
                        Demo Sample
                      </span>
                    )}
                  </div>

                  <p className="text-xs font-mono text-[#52645C] truncate" title={v.fileName}>
                    Original file: <span className="text-[#344B45]">{v.fileName}</span>
                  </p>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#52645C]">
                    <span>Uploaded: {new Date(v.createdAt).toLocaleString()}</span>
                    <span className="font-mono">{formatBytes(v.fileSizeBytes)}</span>
                    <span className="font-mono">
                      {v.width && v.height ? `${v.width}×${v.height}` : 'Unknown res'} ·{' '}
                      {v.fps ?? '—'} fps
                    </span>
                    <span className="font-mono text-[#344B45]">
                      {evCount} conflict(s) · {matchingReports.length} report(s)
                    </span>
                  </div>

                  {v.errorMessage && (
                    <p className="text-xs text-[#B91C1C] bg-[#D97868]/8 px-2.5 py-1 rounded">
                      {v.errorMessage}
                    </p>
                  )}
                </div>

                {/* Actions */}
                <div className="w-full xl:w-[340px] flex flex-wrap items-center gap-2 xl:justify-end min-w-0">
                  <button
                    type="button"
                    onClick={() => navigate(`/video-analysis/${v.id}`)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 bg-[#2F7565] hover:bg-[#2C7262] text-white text-xs font-semibold rounded-md"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {v.status === 'Completed' ? 'View Results' : 'Open Video'}
                  </button>

                  {annUrl && (
                    <a
                      href={annUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#398B78]/10 hover:bg-[#398B78]/20 border border-[#398B78]/35 text-[#0E7490] text-xs font-semibold rounded-md"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      Annotated MP4
                    </a>
                  )}

                  {canModify && !v.isDemonstration && (
                    <button
                      type="button"
                      disabled={isWorking}
                      onClick={() => void handleAnalyseNow(v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#FFFFFF] hover:bg-[#EDF4EC] border border-[#DCE5DC] text-[#344B45] text-xs font-medium rounded-full disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 text-[#398B78] ${isWorking ? 'animate-spin' : ''}`} />
                      {v.status === 'Completed' ? 'Re-analyse' : 'Analyse Video'}
                    </button>
                  )}

                  {origUrl && !v.isDemonstration && (
                    <a
                      href={origUrl}
                      download={v.fileName}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#FFFFFF] hover:bg-[#EDF4EC] border border-[#DCE5DC] text-[#344B45] text-xs font-medium rounded-full"
                    >
                      <Download className="w-3.5 h-3.5 text-[#398B78]" />
                      Original
                    </a>
                  )}

                  {v.status === 'Completed' && (
                    <button
                      type="button"
                      onClick={() => handleQuickSummaryPdf(v)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#FFFFFF] hover:bg-[#EDF4EC] border border-[#DCE5DC] text-[#344B45] text-xs font-medium rounded-full"
                    >
                      <FileText className="w-3.5 h-3.5 text-[#398B78]" />
                      AI PDF
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => navigate('/reports')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#FFFFFF] hover:bg-[#EDF4EC] border border-[#DCE5DC] text-[#52645C] text-xs font-medium rounded-full"
                  >
                    <ExternalLink className="w-3 h-3" />
                    Reports
                  </button>

                  {canModify && !v.isDemonstration && (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteVideo(v)}
                      aria-label={`Delete ${v.fileName}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#FFFFFF] hover:border-[#D97868] border border-[#DCE5DC] text-[#D97868] text-xs font-medium rounded-full"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] px-4 py-3 text-xs text-[#52645C]">
          <span>
            Showing {(currentPage - 1) * PAGE_SIZE + 1}–
            {Math.min(currentPage * PAGE_SIZE, filteredVideos.length)} of {filteredVideos.length}{' '}
            video(s)
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="px-2.5 py-1 rounded border border-[#DCE5DC] bg-[#F5F8F2] disabled:opacity-40 flex items-center gap-1 text-[#344B45]"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Prev
            </button>
            <span className="font-mono text-[#344B45]">
              Page {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="px-2.5 py-1 rounded border border-[#DCE5DC] bg-[#F5F8F2] disabled:opacity-40 flex items-center gap-1 text-[#344B45]"
            >
              Next
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(confirmDeleteVideo)}
        title="Permanently Delete Video & Analysis?"
        description={
          confirmDeleteVideo
            ? `This permanently deletes "${confirmDeleteVideo.fileName}" and its SQLite analysis records from local storage. This action cannot be undone.`
            : ''
        }
        confirmLabel="Delete Permanently"
        destructive
        onCancel={() => setConfirmDeleteVideo(null)}
        onConfirm={() => {
          if (confirmDeleteVideo) {
            void deleteVideo(confirmDeleteVideo.id, { analysisOnly: false });
          }
          setConfirmDeleteVideo(null);
        }}
      />
    </div>
  );
}
