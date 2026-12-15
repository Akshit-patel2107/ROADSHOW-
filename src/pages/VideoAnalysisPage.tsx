import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Box,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Fingerprint,
  FlaskConical,
  Footprints,
  GitBranch,
  HelpCircle,
  Info,
  Loader2,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SkipBack,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { withMediaToken } from '../lib/apiClient';
import { ConfirmDialog } from '../components/ToastContainer';
import { AiVideoIntelligencePanel } from '../components/AiVideoIntelligencePanel';
import { Road3DViewport } from '../components/Road3DViewport';
import { RiskIndicator } from '../components/RiskBadge';
import { buildSpatialHeatmapGrid } from '../engine/spatialHeatmap';
import { buildRoadshadowAiVideoSummary } from '../engine/videoIntelligenceSummary';
import {
  buildConflict3DPoints,
  CONFLICT_PRIORITY_META,
  interpolateRoadUsersAtTime,
} from '../engine/road3dScene';
import { extractDigitalTwinTrajectories } from '../engine/digitalTwinSimulator';
import {
  buildAutoSafetyReportPayload,
  buildAutoVideoSceneSpec,
  derivePipelineModuleStatuses,
} from '../engine/pipelineOrchestrator';
import { analyzeVruIntelligence } from '../engine/vruIntelligence';
import { computeValidationMetrics, exportValidationReportCsv } from '../engine/validationLab';
import { generateSmartSafetyRecommendations } from '../engine/actionEngine';
import { canPerformAction } from '../engine/validation';
import type { AnalysisQualityMode, DetectedObjectClass, GeminiRiskLevel } from '../types/roadshadow';

const CLASS_STYLE: Record<DetectedObjectClass, { stroke: string; label: string }> = {
  person: { stroke: '#D97868', label: 'Person' },
  bicycle: { stroke: '#E9B94D', label: 'Bicycle' },
  motorcycle: { stroke: '#F28C38', label: 'Motorcycle' },
  scooter: { stroke: '#FB923C', label: 'Scooter' },
  car: { stroke: '#398B78', label: 'Car' },
  auto_rickshaw: { stroke: '#A855F7', label: 'Auto' },
  bus: { stroke: '#398B78', label: 'Bus' },
  truck: { stroke: '#38BDF8', label: 'Truck' },
  other_vehicle: { stroke: '#CBD5E1', label: 'Vehicle' },
};

const CORE_CV_CLASSES: DetectedObjectClass[] = [
  'car',
  'motorcycle',
  'bus',
  'truck',
  'bicycle',
  'person',
];

export function VideoAnalysisPage() {
  const { videoId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const {
    currentUser,
    videos,
    processingJobs,
    conflictEvents,
    locations,
    cameras,
    selectedProjectId,
    serverHealth,
    retryVideoAnalysis,
    deleteVideo,
    reports,
    road3dScenes,
    missedEvents,
    conflictFingerprints,
    reviewConflictEvent,
    hydrateFullVideoAnalysis,
  } = useRoadshadow();

  const canRetry = currentUser ? canPerformAction(currentUser.role, 'upload_video') : false;
  const canReview = currentUser ? canPerformAction(currentUser.role, 'review_events') : false;
  const [confirmDeleteVideoId, setConfirmDeleteVideoId] = useState<string | null>(null);
  const [unifiedTab, setUnifiedTab] = useState<
    'overview' | 'fingerprints' | '3d' | 'vru_risk' | 'validation_reports'
  >('overview');

  const availableVideos = useMemo(
    () =>
      videos.filter((v) =>
        selectedProjectId === 'ALL' ? true : v.projectId === selectedProjectId
      ),
    [videos, selectedProjectId]
  );

  const selectedVideo = useMemo(() => {
    if (videoId) {
      return videos.find((v) => v.id === videoId) ?? availableVideos[0] ?? null;
    }
    return availableVideos[0] ?? null;
  }, [videoId, videos, availableVideos]);

  const relatedJob = useMemo(
    () => (selectedVideo ? processingJobs.find((j) => j.videoId === selectedVideo.id) ?? null : null),
    [selectedVideo, processingJobs]
  );

  const relatedEvents = useMemo(
    () =>
      selectedVideo
        ? conflictEvents
            .filter((e) => e.videoId === selectedVideo.id)
            .sort((a, b) => a.timestampSec - b.timestampSec)
        : [],
    [selectedVideo, conflictEvents]
  );

  // Real detection counts by class (derived strictly from CV worker summary or actual detections; never fabricated)
  const detectionsByClass = useMemo(() => {
    const counts: Record<string, number> = {
      car: 0,
      motorcycle: 0,
      bus: 0,
      truck: 0,
      bicycle: 0,
      person: 0,
    };
    if (selectedVideo?.detectionsSummary?.by_class) {
      for (const [cls, val] of Object.entries(selectedVideo.detectionsSummary.by_class)) {
        counts[cls] = Number(val || 0);
      }
      return counts;
    }
    for (const det of selectedVideo?.detections ?? []) {
      counts[det.objectClass] = (counts[det.objectClass] || 0) + 1;
    }
    return counts;
  }, [selectedVideo?.detectionsSummary, selectedVideo?.detections]);

  // Real tracked road-user rows (prefers FastAPI tracks[] with exact speed_px_per_s & speed_m_per_s, falls back to trajectories[])
  const trackedRoadUsers = useMemo(() => {
    if (selectedVideo?.tracks && selectedVideo.tracks.length > 0) {
      return selectedVideo.tracks.map((tr) => {
        const pts = tr.trajectory || [];
        const firstT = pts.length > 0 ? pts[0].t : 0;
        const lastT = pts.length > 0 ? pts[pts.length - 1].t : 0;
        return {
          id: tr.id,
          objectClass: tr.class,
          avgConfidence: tr.avg_confidence,
          speedPxPerSec: tr.speed_px_per_s,
          speedMps: tr.speed_m_per_s ?? null,
          speedKmh: tr.speed_kmh ?? null,
          evasiveDetected: Boolean(tr.evasive_maneuver_detected),
          pointsCount: pts.length,
          firstTimeSec: firstT,
          lastTimeSec: lastT,
          directionLabel: tr.direction_label || 'Tracked path',
        };
      });
    }
    if (selectedVideo?.trajectories && selectedVideo.trajectories.length > 0) {
      return selectedVideo.trajectories.map((traj) => {
        const pts = traj.positions || [];
        const firstT = pts.length > 0 ? pts[0].timestampSec : 0;
        const lastT = pts.length > 0 ? pts[pts.length - 1].timestampSec : 0;
        return {
          id: traj.trackingId,
          objectClass: traj.objectClass,
          avgConfidence: traj.trackingConfidence,
          speedPxPerSec: null as number | null,
          speedMps: null as number | null,
          speedKmh: null as number | null,
          evasiveDetected: false,
          pointsCount: pts.length,
          firstTimeSec: firstT,
          lastTimeSec: lastT,
          directionLabel: traj.directionLabel,
        };
      });
    }
    return [];
  }, [selectedVideo?.tracks, selectedVideo?.trajectories]);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1);
  const [showOverlay, setShowOverlay] = useState(true);
  const [showTrajectories, setShowTrajectories] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [timelineFilter, setTimelineFilter] = useState<'ALL' | 'PED' | 'BRAKING' | 'MERGE' | 'WRONG_WAY' | 'HIGH_RISK'>('ALL');
  const [videoViewMode, setVideoViewMode] = useState<'overlay' | 'annotated'>('overlay');
  const [videoLoadError, setVideoLoadError] = useState<string | null>(null);
  const [selectedTrackFilter, setSelectedTrackFilter] = useState<string[]>([]);
  const [inspectedTrackId, setInspectedTrackId] = useState<string | null>(null);
  const [activeEventId, setActiveEventId] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [liveRetryStage, setLiveRetryStage] = useState<string | null>(null);
  const [retryQuality, setRetryQuality] = useState<AnalysisQualityMode>('balanced');
  const [retryEngine, setRetryEngine] = useState<'CV_SERVICE' | 'GEMINI_AI'>(
    serverHealth.cvWorker?.workerReachable ? 'CV_SERVICE' : 'GEMINI_AI'
  );

  // Hydrate full un-truncated CV result from disk JSON when opening a stored video
  useEffect(() => {
    if (selectedVideo && !selectedVideo.isDemonstration && selectedVideo.status === 'Completed') {
      void hydrateFullVideoAnalysis(selectedVideo.id);
    }
    setSelectedTrackFilter([]);
    setInspectedTrackId(null);
    setVideoViewMode('overlay');
    setVideoLoadError(null);
  }, [selectedVideo?.id]);

  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const replayStopAtRef = useRef<number | null>(null);
  const pendingSeekRef = useRef<number | null>(null);

  const duration = Math.max(1, selectedVideo?.durationSec || 20);
  const queryEventId = searchParams.get('eventId') || searchParams.get('event');
  const queryTimeParam = searchParams.get('t');
  const queryReplay = searchParams.get('replay') === '1';

  useEffect(() => {
    const matchedEv = queryEventId
      ? relatedEvents.find((e) => e.id === queryEventId) ?? null
      : null;
    const parsedT = queryTimeParam !== null ? Number(queryTimeParam) : NaN;
    const targetSec = matchedEv
      ? matchedEv.timestampSec
      : Number.isFinite(parsedT)
        ? parsedT
        : null;

    if (matchedEv) {
      setActiveEventId(matchedEv.id);
    } else {
      setActiveEventId(relatedEvents[0]?.id ?? null);
    }

    if (targetSec !== null) {
      const clamped = Math.max(0, Math.min(duration, targetSec));
      if (queryReplay) {
        const startSec = Math.max(0, Number((clamped - 2.5).toFixed(1)));
        replayStopAtRef.current = Math.min(duration, Number((clamped + 2.5).toFixed(1)));
        pendingSeekRef.current = startSec;
        if (videoElRef.current && videoElRef.current.readyState >= 1) {
          videoElRef.current.currentTime = startSec;
        }
        setCurrentTime(startSec);
        setIsPlaying(true);
      } else {
        replayStopAtRef.current = null;
        pendingSeekRef.current = clamped;
        if (videoElRef.current && videoElRef.current.readyState >= 1) {
          videoElRef.current.currentTime = clamped;
        }
        setCurrentTime(clamped);
        setIsPlaying(false);
      }
    } else {
      replayStopAtRef.current = null;
      pendingSeekRef.current = 0;
      setCurrentTime(0);
      setIsPlaying(false);
    }
  }, [selectedVideo?.id, queryEventId, queryTimeParam, queryReplay, duration]);

  const hasPlayableVideo = Boolean(
    selectedVideo?.fileUrl && !selectedVideo?.isDemonstration && !videoLoadError
  );

  // Playback timer ONLY when there is no playable HTML5 <video> (demo/poster mode)
  useEffect(() => {
    if (!isPlaying || !selectedVideo || hasPlayableVideo) return;
    const interval = setInterval(() => {
      setCurrentTime((prev) => {
        const next = prev + 0.1 * playbackSpeed;
        const stopAt = replayStopAtRef.current;
        if (stopAt !== null && next >= stopAt) {
          replayStopAtRef.current = null;
          setIsPlaying(false);
          return stopAt;
        }
        if (next >= duration) {
          replayStopAtRef.current = null;
          setIsPlaying(false);
          return duration;
        }
        return Number(next.toFixed(2));
      });
    }, 100);
    return () => clearInterval(interval);
  }, [isPlaying, playbackSpeed, duration, selectedVideo, hasPlayableVideo]);

  // Synchronize HTML5 <video> play/pause & speed without fighting active playback frames
  useEffect(() => {
    const vid = videoElRef.current;
    if (!vid || !hasPlayableVideo) return;
    vid.playbackRate = playbackSpeed;
    if (isPlaying && vid.paused) {
      vid.play().catch(() => {
        setIsPlaying(false);
      });
    } else if (!isPlaying && !vid.paused) {
      vid.pause();
    }
  }, [isPlaying, playbackSpeed, hasPlayableVideo, videoViewMode]);

  const seekToTime = (sec: number) => {
    const clamped = Math.max(0, Math.min(duration, Number(sec.toFixed(3))));
    pendingSeekRef.current = clamped;
    setCurrentTime(clamped);
    const vid = videoElRef.current;
    if (vid && hasPlayableVideo && vid.readyState >= 1) {
      vid.currentTime = clamped;
    }
  };

  const stepFrame = (deltaFrames: -1 | 1) => {
    replayStopAtRef.current = null;
    setIsPlaying(false);
    const fps = selectedVideo?.fps && selectedVideo.fps > 0 ? selectedVideo.fps : 25;
    seekToTime(currentTime + deltaFrames * (1 / fps));
  };

  // Nearest frame detections strictly from actual stored detection array (never draws fake boxes!)
  const activeFrameDetections = useMemo(() => {
    const all = selectedVideo?.detections ?? [];
    if (all.length === 0) return [];
    let closestTime = all[0].timestampSec;
    let minDiff = Math.abs(all[0].timestampSec - currentTime);
    for (const d of all) {
      const diff = Math.abs(d.timestampSec - currentTime);
      if (diff < minDiff) {
        minDiff = diff;
        closestTime = d.timestampSec;
      }
    }
    if (minDiff > 1.2) return [];
    return all.filter((d) => Math.abs(d.timestampSec - closestTime) < 0.05);
  }, [selectedVideo?.detections, currentTime]);

  const heatmapCells = useMemo(() => {
    if (!selectedVideo || !showHeatmap) return [];
    return buildSpatialHeatmapGrid(
      relatedEvents,
      [selectedVideo],
      selectedVideo.tracks || [],
      12,
      16
    );
  }, [selectedVideo, relatedEvents, showHeatmap]);

  const filteredTimelineEvents = useMemo(() => {
    return relatedEvents.filter((ev) => {
      if (timelineFilter === 'ALL') return true;
      if (timelineFilter === 'PED') {
        return ev.roadUsers.includes('person') || ev.conflictType === 'Pedestrian versus vehicle';
      }
      if (timelineFilter === 'BRAKING') {
        return (
          ev.conflictType === 'Sudden braking' ||
          ev.contributingFactors.some((f) => f.toLowerCase().includes('braking'))
        );
      }
      if (timelineFilter === 'MERGE') {
        return ev.conflictType === 'Unsafe merging';
      }
      if (timelineFilter === 'WRONG_WAY') {
        return (
          ev.conflictType === 'Wrong-direction movement' ||
          (ev.trajectoryConvergenceDeg !== null && ev.trajectoryConvergenceDeg >= 145)
        );
      }
      return ev.riskCategory === 'Critical' || ev.riskCategory === 'High';
    });
  }, [relatedEvents, timelineFilter]);

  // Draw detection & tracked trajectory overlay on canvas (letterbox/aspect-ratio accurate!)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    if (videoViewMode === 'annotated') return;

    const cw = canvas.width;
    const ch = canvas.height;
    const vidEl = videoElRef.current;
    const mediaW =
      vidEl && vidEl.videoWidth > 0
        ? vidEl.videoWidth
        : selectedVideo?.width && selectedVideo.width > 0
          ? selectedVideo.width
          : cw;
    const mediaH =
      vidEl && vidEl.videoHeight > 0
        ? vidEl.videoHeight
        : selectedVideo?.height && selectedVideo.height > 0
          ? selectedVideo.height
          : ch;

    let drawX = 0;
    let drawY = 0;
    let drawW = cw;
    let drawH = ch;
    if (selectedVideo?.fileUrl && !selectedVideo.isDemonstration && mediaW > 0 && mediaH > 0) {
      const containerRatio = cw / ch;
      const mediaRatio = mediaW / mediaH;
      if (mediaRatio > containerRatio) {
        drawW = cw;
        drawH = cw / mediaRatio;
        drawY = (ch - drawH) / 2;
      } else {
        drawH = ch;
        drawW = ch * mediaRatio;
        drawX = (cw - drawW) / 2;
      }
    }

    const activeTrackSet = selectedTrackFilter.length > 0 ? new Set(selectedTrackFilter) : null;

    // 0. Optional Spatial Conflict Heatmap overlay on actual video plane
    if (showHeatmap && heatmapCells.length > 0) {
      const cellW = drawW / 16;
      const cellH = drawH / 12;
      for (const cell of heatmapCells) {
        if (cell.intensity < 0.08) continue;
        const cx = drawX + cell.xNorm * drawW;
        const cy = drawY + cell.yNorm * drawH;
        const rad = Math.max(cellW, cellH) * 1.45;
        const grad = ctx.createRadialGradient(cx, cy, 2, cx, cy, rad);
        if (cell.intensity >= 0.65) {
          grad.addColorStop(0, `rgba(220, 85, 85, ${0.42 * cell.intensity})`);
        } else {
          grad.addColorStop(0, `rgba(242, 140, 56, ${0.38 * cell.intensity})`);
        }
        grad.addColorStop(1, 'rgba(242, 140, 56, 0)');
        ctx.fillStyle = grad;
        ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
      }
    }

    // 1. Tracked movement trajectory polylines up to current timestamp
    if (showOverlay && showTrajectories && selectedVideo?.trajectories && selectedVideo.trajectories.length > 0) {
      for (const traj of selectedVideo.trajectories) {
        if (activeTrackSet && !activeTrackSet.has(traj.trackingId)) continue;
        const pts = traj.positions.filter((pt) => pt.timestampSec <= currentTime + 0.6);
        if (pts.length < 2) continue;
        const style = CLASS_STYLE[traj.objectClass] || CLASS_STYLE.other_vehicle;
        ctx.save();
        ctx.strokeStyle = style.stroke;
        ctx.globalAlpha = inspectedTrackId === traj.trackingId ? 0.98 : 0.78;
        ctx.lineWidth = inspectedTrackId === traj.trackingId ? 3.5 : 2.5;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(drawX + pts[0].cx * drawW, drawY + pts[0].cy * drawH);
        for (let i = 1; i < pts.length; i++) {
          ctx.lineTo(drawX + pts[i].cx * drawW, drawY + pts[i].cy * drawH);
        }
        ctx.stroke();
        ctx.setLineDash([]);

        const last = pts[pts.length - 1];
        ctx.fillStyle = style.stroke;
        ctx.beginPath();
        ctx.arc(drawX + last.cx * drawW, drawY + last.cy * drawH, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    if (!showOverlay) return;

    const filteredDets = activeTrackSet
      ? activeFrameDetections.filter((d) => activeTrackSet.has(d.trackingId))
      : activeFrameDetections;

    for (const det of filteredDets) {
      const style = CLASS_STYLE[det.objectClass] || CLASS_STYLE.other_vehicle;
      const x = drawX + det.bbox.x * drawW;
      const y = drawY + det.bbox.y * drawH;
      const bw = det.bbox.w * drawW;
      const bh = det.bbox.h * drawH;

      ctx.strokeStyle = style.stroke;
      ctx.lineWidth =
        inspectedTrackId === det.trackingId ? 4 : det.objectClass === 'person' ? 3 : 2;
      if (
        det.objectClass === 'motorcycle' ||
        det.objectClass === 'scooter' ||
        det.objectClass === 'bicycle'
      ) {
        ctx.setLineDash([6, 3]);
      } else {
        ctx.setLineDash([]);
      }
      ctx.strokeRect(x, y, bw, bh);
      ctx.setLineDash([]);

      const label = `${det.trackingId} · ${style.label} ${Math.round(det.confidence * 100)}%`;
      ctx.font = '600 12px "JetBrains Mono", monospace';
      const textWidth = ctx.measureText(label).width;
      ctx.fillStyle = 'rgba(7, 20, 38, 0.88)';
      ctx.fillRect(x, Math.max(0, y - 20), textWidth + 10, 19);
      ctx.fillStyle = style.stroke;
      ctx.fillText(label, x + 5, Math.max(13, y - 6));
    }

    // Frame timestamp bar in bottom-left of canvas
    const frameNum =
      filteredDets[0]?.frameNumber ??
      activeFrameDetections[0]?.frameNumber ??
      Math.round(currentTime * (selectedVideo?.fps || 25));
    const stamp = `FRAME ${String(frameNum).padStart(4, '0')} · T=${currentTime.toFixed(1)}s`;
    ctx.font = '500 11px "JetBrains Mono", monospace';
    const sw = ctx.measureText(stamp).width;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.fillRect(12, ch - 30, sw + 14, 20);
    ctx.fillStyle = '#F8FAFC';
    ctx.fillText(stamp, 19, ch - 16);
  }, [
    activeFrameDetections,
    showOverlay,
    showTrajectories,
    showHeatmap,
    heatmapCells,
    videoViewMode,
    selectedTrackFilter,
    inspectedTrackId,
    selectedVideo?.trajectories,
    selectedVideo?.width,
    selectedVideo?.height,
    selectedVideo?.fps,
    selectedVideo?.fileUrl,
    selectedVideo?.isDemonstration,
    currentTime,
  ]);

  const activeEvent = relatedEvents.find((e) => e.id === activeEventId) ?? relatedEvents[0] ?? null;

  const jumpToEvent = (evId: string, sec: number) => {
    replayStopAtRef.current = null;
    setActiveEventId(evId);
    setIsPlaying(false);
    seekToTime(sec);
  };

  const replayEventContext = (evId: string, sec: number) => {
    const startSec = Math.max(0, Number((sec - 2.5).toFixed(1)));
    replayStopAtRef.current = Math.min(duration, Number((sec + 2.5).toFixed(1)));
    setActiveEventId(evId);
    seekToTime(startSec);
    setIsPlaying(true);
  };

  const toggleFullscreen = () => {
    const el = playerContainerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    } else {
      el.requestFullscreen?.().catch(() => {});
    }
  };

  const aiSummary = useMemo(() => {
    if (!selectedVideo || selectedVideo.status !== 'Completed') return null;
    if (selectedVideo.aiSummary) return selectedVideo.aiSummary;
    const cam = cameras.find((c) => c.id === selectedVideo.cameraId);
    return buildRoadshadowAiVideoSummary({
      video: selectedVideo,
      cameraName: cam?.name,
      job: relatedJob,
      events: relatedEvents,
      unusualActivities: selectedVideo.unusualActivities,
      trafficIntervals: selectedVideo.trafficIntervals,
      coverage: selectedVideo.coverage,
      geminiAnalysis: selectedVideo.geminiAnalysis,
      roadDamage: selectedVideo.roadDamage,
      trafficIntelligence: selectedVideo.trafficIntelligence,
      experimentalRisk: selectedVideo.experimentalRisk,
    });
  }, [selectedVideo, cameras, relatedJob, relatedEvents]);

  const activeSceneSpec = useMemo(() => {
    if (!selectedVideo) return null;
    const saved = road3dScenes.find((s) => s.videoId === selectedVideo.id);
    if (saved) return saved;
    return buildAutoVideoSceneSpec({
      projectId: selectedVideo.projectId,
      ownerId: selectedVideo.ownerId,
      locationId: selectedVideo.locationId,
      video: selectedVideo,
    });
  }, [selectedVideo, road3dScenes]);

  const video3DPoints = useMemo(() => {
    if (!selectedVideo || !activeSceneSpec) return [];
    return buildConflict3DPoints(relatedEvents, videos, activeSceneSpec, conflictFingerprints);
  }, [selectedVideo, activeSceneSpec, relatedEvents, videos, conflictFingerprints]);

  const videoTrajectories3D = useMemo(
    () => extractDigitalTwinTrajectories(selectedVideo?.tracks || [], relatedEvents, 26),
    [selectedVideo?.tracks, relatedEvents]
  );

  const liveActors3D = useMemo(() => {
    if (!selectedVideo || !activeSceneSpec) return [];
    return interpolateRoadUsersAtTime(
      selectedVideo.tracks || [],
      relatedEvents,
      currentTime,
      activeSceneSpec
    );
  }, [selectedVideo, activeSceneSpec, relatedEvents, currentTime]);

  const vruSummary = useMemo(() => {
    if (!selectedVideo) return null;
    return analyzeVruIntelligence(relatedEvents, [selectedVideo], {
      videoId: selectedVideo.id,
    });
  }, [selectedVideo, relatedEvents]);

  const videoRecs = useMemo(() => {
    if (!selectedVideo) return [];
    return generateSmartSafetyRecommendations({
      events: relatedEvents,
      fingerprints: conflictFingerprints,
      locations,
    });
  }, [selectedVideo, relatedEvents, conflictFingerprints, locations]);

  const videoValidationSummary = useMemo(() => {
    if (!selectedVideo) return null;
    return computeValidationMetrics(
      relatedEvents,
      missedEvents,
      selectedVideo.tracks || [],
      [selectedVideo],
      { videoId: selectedVideo.id }
    );
  }, [selectedVideo, relatedEvents, missedEvents]);

  const pipelineModules = useMemo(() => {
    if (!selectedVideo) return [];
    const autoRep = reports.find((r) => r.id.includes(selectedVideo.id));
    return derivePipelineModuleStatuses({
      workflowStatus: selectedVideo.status,
      job: relatedJob,
      calibrated: Boolean(
        selectedVideo.calibration?.valid && selectedVideo.calibration?.mode === 'calibrated'
      ),
      hasAnnotatedVideo: Boolean(selectedVideo.annotatedVideoUrl),
      has3DScene: Boolean(activeSceneSpec),
      hasAutoReport: Boolean(autoRep || selectedVideo.status === 'Completed'),
      partialCoverage: selectedVideo.coverage ? !selectedVideo.coverage.complete_coverage : false,
    });
  }, [selectedVideo, relatedJob, activeSceneSpec, reports]);

  const jumpToConflictFingerprint = (eventId: string, timestampSec: number, trackIds: string[]) => {
    setActiveEventId(eventId);
    if (trackIds.length > 0) setSelectedTrackFilter(trackIds);
    seekToTime(timestampSec);
  };

  if (!selectedVideo) {
    return (
      <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-10 text-center max-w-xl mx-auto">
        <h1 className="text-lg font-semibold text-[#344B45]">No Analysed Videos Available</h1>
        <p className="text-sm text-[#52645C] mt-2">
          Upload a traffic video clip first to inspect bounding-box detections, tracked trajectories, and event timelines.
        </p>
        <button
          type="button"
          onClick={() => navigate('/upload')}
          className="mt-5 inline-flex items-center gap-2 px-4 py-2 bg-[#E9B94D] hover:bg-[#DBA738] text-[#344B45] border border-[#CFA032] text-sm font-medium rounded-full"
        >
          <Upload className="w-4 h-4" />
          Upload Video
        </button>
      </div>
    );
  }

  const location = locations.find((l) => l.id === selectedVideo.locationId);
  const geminiAnalysis = selectedVideo.geminiAnalysis ?? null;

  const getGeminiRiskStyle = (level: GeminiRiskLevel) => {
    switch (level) {
      case 'high':
        return 'bg-[#D97868]/15 text-[#F87171] border-[#D97868]/40';
      case 'medium':
        return 'bg-[#F28C38]/15 text-[#FB923C] border-[#344B45]/40';
      case 'low':
        return 'bg-[#E9B94D]/15 text-[#FACC15] border-[#E9B94D]/40';
      default:
        return 'bg-[#398B78]/15 text-[#4ADE80] border-[#398B78]/40';
    }
  };

  const handleRunAiAnalysis = async () => {
    if (!selectedVideo || retrying) return;
    setRetrying(true);
    setLiveRetryStage(
      retryEngine === 'CV_SERVICE'
        ? 'Submitting video to Python YOLOv8 + ByteTrack CV worker...'
        : `Submitting video to Gemini AI (${retryQuality} mode)...`
    );
    try {
      await retryVideoAnalysis(
        selectedVideo.id,
        (jobUpdate) => {
          setLiveRetryStage(jobUpdate.stageMessage || `${jobUpdate.status} (${jobUpdate.progress}%)`);
        },
        retryQuality,
        retryEngine
      );
    } finally {
      setRetrying(false);
      setLiveRetryStage(null);
    }
  };

  // Computed telemetry statistics from actual CV records
  const ttcValues = relatedEvents
    .map((e) => e.estimatedTtcSec)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const petValues = relatedEvents
    .map((e) => e.estimatedPetSec)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  const avgTtcSec =
    ttcValues.length > 0
      ? (ttcValues.reduce((a, b) => a + b, 0) / ttcValues.length).toFixed(2)
      : null;
  const avgPetSec =
    petValues.length > 0
      ? (petValues.reduce((a, b) => a + b, 0) / petValues.length).toFixed(2)
      : null;
  const uniquePedCount = trackedRoadUsers.filter((t) => t.objectClass === 'person').length;
  const uniqueVehicleCount = trackedRoadUsers.length - uniquePedCount;
  const inspectedTrack = inspectedTrackId
    ? trackedRoadUsers.find((t) => t.id === inspectedTrackId) ?? null
    : null;

  return (
    <div className="space-y-6">
      {/* Header + Video Selector */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#398B78]">
            Video Investigation Workspace
          </p>
          <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[#344B45] mt-0.5">
            Video Analysis Engine
          </h1>
          <p className="text-sm text-[#52645C] mt-1">
            {location?.name || selectedVideo.locationId} · {selectedVideo.recordingDate}{' '}
            {selectedVideo.recordingTime} ·{' '}
            <span
              className={
                selectedVideo.isDemonstration
                  ? 'text-[#398B78] font-medium'
                  : selectedVideo.status === 'Failed'
                    ? 'text-[#7A5810] font-medium'
                    : 'text-[#398B78] font-medium'
              }
            >
              {selectedVideo.isDemonstration
                ? 'Demonstration Precomputed Output'
                : selectedVideo.status === 'Failed'
                  ? 'Stored Video · AI Analysis Failed'
                  : geminiAnalysis || relatedJob?.engineMode === 'GEMINI_AI'
                    ? `Gemini AI Video Analysis (${geminiAnalysis?.model_version || relatedJob?.modelVersion || 'gemini-3.1-flash-lite'})`
                    : 'Stored Video'}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!selectedVideo.isDemonstration && selectedVideo.status === 'Completed' && canRetry && (
            <>
              <select
                aria-label="Re-analysis engine"
                value={retryEngine}
                disabled={retrying}
                onChange={(e) => setRetryEngine(e.target.value as 'CV_SERVICE' | 'GEMINI_AI')}
                className="h-9 bg-[#FFFFFF] border border-[#DCE5DC] text-[#344B45] text-xs rounded-full px-3.5 focus:outline-none focus:border-[#344B45]"
              >
                <option value="CV_SERVICE">YOLOv8 + ByteTrack CV</option>
                <option value="GEMINI_AI">Gemini Multimodal</option>
              </select>
              <select
                aria-label="Re-analysis quality mode"
                value={retryQuality}
                disabled={retrying}
                onChange={(e) => setRetryQuality(e.target.value as AnalysisQualityMode)}
                className="h-9 bg-[#FFFFFF] border border-[#DCE5DC] text-[#344B45] text-xs rounded-full px-3.5 focus:outline-none focus:border-[#344B45]"
              >
                <option value="fast">Fast</option>
                <option value="balanced">Balanced</option>
                <option value="detailed">Detailed</option>
              </select>
              <button
                type="button"
                disabled={retrying}
                onClick={handleRunAiAnalysis}
                data-testid="rerun-ai-analysis-btn"
                className="h-9 inline-flex items-center gap-1.5 px-4 bg-[#FFFFFF] hover:bg-[#EDF4EC]/70 border border-[#DCE5DC] disabled:opacity-50 text-[#344B45] text-xs font-medium rounded-full whitespace-nowrap cursor-pointer"
              >
                {retrying ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#398B78]" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5 text-[#398B78]" />
                )}
                {retrying ? 'Re-analysing...' : 'Re-run Analysis'}
              </button>
            </>
          )}
          <label htmlFor="video-selector" className="sr-only">
            Select analysed video
          </label>
          <select
            id="video-selector"
            value={selectedVideo.id}
            onChange={(e) => navigate(`/video-analysis/${e.target.value}`)}
            className="h-9 bg-[#FFFFFF] border border-[#DCE5DC] text-[#344B45] text-sm rounded-full px-4 max-w-xs truncate focus:outline-none focus:border-[#344B45]"
          >
            {availableVideos.map((v) => (
              <option key={v.id} value={v.id}>
                {v.title} {v.isDemonstration ? '(Demo)' : v.status === 'Failed' ? '(AI Failed)' : ''}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Live Retry Progress Banner */}
      {retrying && liveRetryStage && (
        <div
          role="status"
          className="p-3.5 rounded-lg bg-[#EDF4EC] border border-[#344B45]/50 flex items-center gap-2.5 text-xs text-[#344B45]"
        >
          <Loader2 className="w-4 h-4 animate-spin text-[#398B78] shrink-0" />
          <span>
            <strong className="text-[#398B78]">Gemini AI Analysis Running:</strong> {liveRetryStage}
          </span>
        </div>
      )}

      {/* ROADSHOW 3.0 Unified Intelligence Navigation Strip */}
      <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[18px] p-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'overview', label: 'Unified Video & Overview', icon: Eye },
              { id: '3d', label: `3D Conflict Map (${video3DPoints.length})`, icon: Box },
              { id: 'fingerprints', label: `Conflict Fingerprints (${relatedEvents.length})`, icon: Fingerprint },
              { id: 'vru_risk', label: `VRU, Risk & Interventions`, icon: Footprints },
              { id: 'validation_reports', label: `Validation & Auto-Report`, icon: FlaskConical },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = unifiedTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setUnifiedTab(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#344B45] text-[#FFFFFF]'
                    : 'bg-[#F5F8F2] text-[#344B45] hover:bg-[#EDF4EC]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
        {relatedJob?.id && (
          <span className="text-[11px] font-mono text-[#52645C] px-2.5">
            Analysis ID: <strong className="text-[#398B78]">{relatedJob.id}</strong>
          </span>
        )}
      </div>

      {/* Synchronised 3D Conflict Scene Panel (Visible on 3D tab or Fingerprints tab) */}
      {(unifiedTab === '3d' || unifiedTab === 'fingerprints') && activeSceneSpec && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5">
          <div className="lg:col-span-8 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[#344B45] flex items-center gap-2">
                  <Box className="w-4 h-4 text-[#398B78]" />
                  Synchronised 3D Conflict Mapping — {selectedVideo.title}
                </h2>
                <p className="text-xs text-[#52645C] mt-0.5">
                  {activeSceneSpec.uncertaintyNote}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate(`/3d-conflicts?videoId=${encodeURIComponent(selectedVideo.id)}`)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#EDF4EC] border border-[#DCE5DC] text-xs font-semibold text-[#344B45] hover:border-[#398B78]"
              >
                <ExternalLink className="w-3.5 h-3.5 text-[#398B78]" />
                Full Photo-to-3D Studio
              </button>
            </div>
            <Road3DViewport
              sceneSpec={activeSceneSpec}
              conflictPoints={video3DPoints}
              trajectories={videoTrajectories3D}
              activeActors={liveActors3D}
              selectedEventId={activeEventId}
              onSelectConflict={(pt) => {
                jumpToConflictFingerprint(pt.eventId, pt.timestampSec, pt.involvedTrackIds);
              }}
              showTrajectories
              showRoadUsers
              showHeatmap
              showLabels
              heightClassName="h-[400px]"
            />
          </div>

          <div className="lg:col-span-4 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#344B45] flex items-center gap-1.5">
              <Fingerprint className="w-3.5 h-3.5 text-[#398B78]" />
              Click Fingerprint &rarr; Sync Video &amp; 3D
            </h3>
            {video3DPoints.length === 0 ? (
              <p className="text-xs text-[#52645C] p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
                No candidate conflict fingerprints flagged in this video.
              </p>
            ) : (
              <div className="space-y-2 max-h-[385px] overflow-y-auto pr-1">
                {video3DPoints.map((pt) => {
                  const isActive = activeEventId === pt.eventId;
                  return (
                    <button
                      key={pt.eventId}
                      type="button"
                      onClick={() =>
                        jumpToConflictFingerprint(pt.eventId, pt.timestampSec, pt.involvedTrackIds)
                      }
                      className={`w-full text-left p-3 rounded-xl border text-xs transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-[#EDF4EC] border-[#398B78]'
                          : 'bg-[#F5F8F2] border-[#DCE5DC] hover:border-[#398B78]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-bold text-[#344B45]">
                          {pt.conflictCode} · {pt.timestampSec.toFixed(1)}s
                        </span>
                        <span
                          className="px-2 py-0.5 rounded-full text-[10px] font-semibold text-white"
                          style={{
                            backgroundColor:
                              CONFLICT_PRIORITY_META[pt.priorityTier].colorHex,
                          }}
                        >
                          {CONFLICT_PRIORITY_META[pt.priorityTier].badgeText}
                        </span>
                      </div>
                      <p className="font-semibold text-[#344B45] mt-1">
                        {pt.roadUsers.map((u) => u.replace('_', ' ')).join(' × ')} · {pt.conflictType}
                      </p>
                      <p className="text-[11px] text-[#52645C] mt-0.5 line-clamp-2">
                        {pt.evidenceSummary}
                      </p>
                      <p className="text-[10px] font-mono text-[#52645C] mt-1">
                        TTC: {pt.ttcSec !== null ? `${pt.ttcSec}s` : 'N/A'} · PET:{' '}
                        {pt.petSec !== null ? `${pt.petSec}s` : 'N/A'} · Tracks:{' '}
                        {pt.involvedTrackIds.join(', ') || '—'}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* VRU, Risk & Intervention Engine Tab */}
      {unifiedTab === 'vru_risk' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-6 bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#344B45] flex items-center gap-2">
                <Footprints className="w-4 h-4 text-[#398B78]" />
                Vulnerable Road User (VRU) Observations
              </h2>
              <button
                type="button"
                onClick={() => navigate('/vru-intelligence')}
                className="text-xs font-semibold text-[#398B78] hover:underline"
              >
                Open Full VRU Workbench →
              </button>
            </div>
            {vruSummary ? (
              <div className="space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-2">
                  <div className="p-2.5 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
                    <p className="text-[#52645C]">VRU Events</p>
                    <p className="text-lg font-bold font-mono text-[#344B45]">
                      {vruSummary.totalVruEvents}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
                    <p className="text-[#52645C]">Pedestrian / 2W</p>
                    <p className="text-lg font-bold font-mono text-[#398B78]">
                      {vruSummary.pedestrianCrossingEvents} / {vruSummary.twoWheelerTurningConflicts}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
                    <p className="text-[#52645C]">Uncertain Class</p>
                    <p className="text-lg font-bold font-mono text-[#D97868]">
                      {vruSummary.uncertainClassificationCount}
                    </p>
                  </div>
                </div>
                <p className="text-[11px] text-[#52645C] bg-[#EDF4EC] rounded-lg p-2.5">
                  {vruSummary.limitationNote}
                </p>
                {vruSummary.interactions.slice(0, 5).map((item) => (
                  <div
                    key={item.eventId}
                    className="p-2.5 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2] flex items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-semibold text-[#344B45]">
                        {item.vruClasses.join(' + ')} · {item.conflictType}
                      </span>
                      <p className="text-[11px] text-[#52645C]">{item.evidenceSummary}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        jumpToConflictFingerprint(item.eventId, item.timestampSec, [])
                      }
                      className="px-2.5 py-1 rounded bg-white border border-[#DCE5DC] font-mono text-[11px] text-[#398B78]"
                    >
                      {item.timestampSec.toFixed(1)}s
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          <div className="lg:col-span-6 bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#344B45] flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-[#E9B94D]" />
                Evidence-Linked Safety Interventions
              </h2>
              <button
                type="button"
                onClick={() => navigate('/improvement-lab')}
                className="text-xs font-semibold text-[#398B78] hover:underline"
              >
                Test in 3D Simulator →
              </button>
            </div>
            {videoRecs.length === 0 ? (
              <p className="text-xs text-[#52645C] p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
                No automated infrastructure investigation prompts triggered for this video&apos;s observed interactions.
              </p>
            ) : (
              <div className="space-y-2.5 text-xs">
                {videoRecs.slice(0, 4).map((rec) => (
                  <div
                    key={rec.id}
                    className="p-3 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#344B45]">{rec.identifiedIssue}</span>
                      <RiskIndicator category={rec.priorityLevel} score={rec.priorityScore} compact />
                    </div>
                    <p className="text-[#344B45]">{rec.suggestedIntervention}</p>
                    <p className="text-[11px] text-[#52645C]">
                      <strong>Evidence:</strong> {rec.supportingEvidence}
                    </p>
                    <p className="text-[10px] font-mono text-[#7A5810]">
                      Requires certified engineering review · No unvalidated crash reduction claim
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Validation & Automated Unified Report Tab */}
      {unifiedTab === 'validation_reports' && videoValidationSummary && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-7 bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#344B45] flex items-center gap-2">
                <FlaskConical className="w-4 h-4 text-[#398B78]" />
                Human Validation &amp; Ground-Truth Accuracy ({relatedEvents.length} candidates)
              </h2>
              <button
                type="button"
                onClick={() => navigate('/validation-lab')}
                className="text-xs font-semibold text-[#398B78] hover:underline"
              >
                Open Full Validation Lab →
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="p-2.5 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
                <p className="text-[#52645C]">Precision</p>
                <p className="text-base font-bold font-mono text-[#344B45]">
                  {videoValidationSummary.precisionPct !== null
                    ? `${videoValidationSummary.precisionPct}%`
                    : 'Insufficient GT'}
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
                <p className="text-[#52645C]">Recall</p>
                <p className="text-base font-bold font-mono text-[#344B45]">
                  {videoValidationSummary.recallPct !== null
                    ? `${videoValidationSummary.recallPct}%`
                    : 'Insufficient GT'}
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
                <p className="text-[#52645C]">Verified / FP</p>
                <p className="text-base font-bold font-mono text-[#398B78]">
                  {videoValidationSummary.confirmedRelevantTp} /{' '}
                  {videoValidationSummary.falsePositivesFp}
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
                <p className="text-[#52645C]">Pending Review</p>
                <p className="text-base font-bold font-mono text-[#E9B94D]">
                  {videoValidationSummary.pendingReviewCount}
                </p>
              </div>
            </div>
            <p className="text-[11px] text-[#52645C] bg-[#EDF4EC] rounded-lg p-2.5">
              {videoValidationSummary.methodologyNote}
            </p>

            {relatedEvents.length > 0 && (
              <div className="space-y-1.5 max-h-60 overflow-y-auto">
                {relatedEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="p-2.5 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2] flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <span className="font-semibold text-[#344B45]">
                        {ev.conflictType} · {ev.timestampSec.toFixed(1)}s
                      </span>
                      <span className="ml-2 font-mono text-[11px] text-[#52645C]">
                        [{ev.validationStatus}]
                      </span>
                    </div>
                    {canReview && (
                      <div className="inline-flex gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            void reviewConflictEvent(ev.id, {
                              validationStatus: 'Verified',
                              conflictType: ev.conflictType,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#EDF4EC] text-[#398B78] font-semibold hover:bg-[#398B78] hover:text-white"
                        >
                          <CheckCircle2 className="w-3 h-3" /> Verify
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void reviewConflictEvent(ev.id, {
                              validationStatus: 'Uncertain',
                              conflictType: ev.conflictType,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#FDF6E3] text-[#B87D20] font-semibold"
                        >
                          <HelpCircle className="w-3 h-3" /> Uncertain
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void reviewConflictEvent(ev.id, {
                              validationStatus: 'False positive',
                              conflictType: ev.conflictType,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#FDECEB] text-[#C65346] font-semibold"
                        >
                          <XCircle className="w-3 h-3" /> False +
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="lg:col-span-5 bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-3 text-xs">
            <h2 className="text-base font-semibold text-[#344B45]">
              Automated Module Status &amp; Exports
            </h2>
            <div className="max-h-56 overflow-y-auto border border-[#DCE5DC] rounded-lg divide-y divide-[#DCE5DC] bg-[#F5F8F2]">
              {pipelineModules.map((mod) => (
                <div key={mod.key} className="px-2.5 py-1.5 flex items-center justify-between gap-2">
                  <span className="text-[#344B45]">{mod.label}</span>
                  <span className="font-mono text-[10px] text-[#398B78]">{mod.status}</span>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  if (!selectedVideo || !relatedJob) return;
                  const { artifactJson } = buildAutoSafetyReportPayload({
                    reportId: `rep_auto_${selectedVideo.id}`,
                    projectId: selectedVideo.projectId,
                    ownerId: selectedVideo.ownerId,
                    video: selectedVideo,
                    job: relatedJob,
                    events: relatedEvents,
                    locations,
                    tracks: selectedVideo.tracks || [],
                    detectionsSummary: selectedVideo.detectionsSummary,
                    calibration: selectedVideo.calibration,
                    roadDamage: selectedVideo.roadDamage,
                    trafficIntelligence: selectedVideo.trafficIntelligence,
                    experimentalRisk: selectedVideo.experimentalRisk,
                    aiSummary: aiSummary ?? undefined,
                    sceneSpec: activeSceneSpec,
                  });
                  const blob = new Blob([JSON.stringify(artifactJson, null, 2)], {
                    type: 'application/json',
                  });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `roadshow_3_0_report_${selectedVideo.id}.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-full bg-[#398B78] text-white font-semibold hover:bg-[#2F7565]"
              >
                <Download className="w-3.5 h-3.5" /> Unified JSON Report
              </button>
              <button
                type="button"
                onClick={() => {
                  const csv = exportValidationReportCsv(
                    videoValidationSummary,
                    relatedEvents,
                    missedEvents.filter((m) => m.videoId === selectedVideo.id)
                  );
                  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `roadshow_3_0_validation_${selectedVideo.id}.csv`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-full bg-[#EDF4EC] border border-[#DCE5DC] text-[#344B45] font-semibold"
              >
                <Download className="w-3.5 h-3.5 text-[#398B78]" /> Conflict Register CSV
              </button>
              {activeSceneSpec && (
                <button
                  type="button"
                  onClick={() => {
                    const blob = new Blob(
                      [
                        JSON.stringify(
                          { sceneSpec: activeSceneSpec, conflictPoints: video3DPoints },
                          null,
                          2
                        ),
                      ],
                      { type: 'application/json' }
                    );
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `roadshow_3_0_3d_scene_${selectedVideo.id}.json`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="sm:col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-full bg-[#F5F8F2] border border-[#DCE5DC] text-[#344B45] font-semibold"
                >
                  <Box className="w-3.5 h-3.5 text-[#398B78]" /> Export 3D Scene &amp; Markers JSON
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Honest Failure / Retry Banner for stored non-demo videos that failed AI analysis */}
      {!selectedVideo.isDemonstration && selectedVideo.status === 'Failed' && (
        <div
          role="status"
          data-testid="video-ai-failed-banner"
          className="p-4 rounded-lg bg-[#FFFFFF] border border-[#E9B94D]/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start gap-2.5 text-xs text-[#52645C]">
            <AlertTriangle className="w-4 h-4 text-[#E9B94D] shrink-0 mt-0.5" />
            <div>
              <p className="text-sm font-semibold text-[#344B45]">
                Uploaded Video Stored — Gemini AI Analysis Did Not Complete
              </p>
              <p className="mt-0.5 leading-relaxed">
                {selectedVideo.errorMessage ||
                  relatedJob?.errorMessage ||
                  'Gemini multimodal analysis did not complete when this video was submitted. No synthetic events or detections were fabricated.'}
              </p>
            </div>
          </div>
          {canRetry && (
            <button
              type="button"
              disabled={retrying}
              onClick={handleRunAiAnalysis}
              data-testid="retry-ai-analysis-btn"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#E9B94D] hover:bg-[#DBA738] disabled:opacity-50 text-[#344B45] border border-[#CFA032] text-xs font-medium rounded-full whitespace-nowrap shrink-0"
            >
              {retrying ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              {retrying ? 'Analysing...' : 'Retry AI Analysis'}
            </button>
          )}
        </div>
      )}

      {/* Main Player + Event Details Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-w-0">
        <div className="lg:col-span-8 min-w-0 space-y-4">
          <div
            ref={playerContainerRef}
            className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] overflow-hidden shadow-[0_12px_28px_-12px_rgba(52,75,69,0.12)]"
          >
            <div className="relative aspect-[16/9] bg-[#1F2D29]">
              {selectedVideo.fileUrl && !selectedVideo.isDemonstration && !videoLoadError ? (
                <video
                  ref={videoElRef}
                  src={withMediaToken(
                    videoViewMode === 'annotated' && selectedVideo.annotatedVideoUrl
                      ? selectedVideo.annotatedVideoUrl
                      : selectedVideo.fileUrl
                  )}
                  poster={withMediaToken(selectedVideo.posterUrl)}
                  onLoadedMetadata={(e) => {
                    const vid = e.currentTarget;
                    if (pendingSeekRef.current !== null) {
                      vid.currentTime = Math.min(
                        vid.duration || duration,
                        Math.max(0, pendingSeekRef.current)
                      );
                      pendingSeekRef.current = null;
                    }
                  }}
                  onTimeUpdate={(e) => {
                    const t = Number(e.currentTarget.currentTime.toFixed(2));
                    const stopAt = replayStopAtRef.current;
                    if (stopAt !== null && t >= stopAt) {
                      replayStopAtRef.current = null;
                      e.currentTarget.pause();
                      setIsPlaying(false);
                      setCurrentTime(stopAt);
                      return;
                    }
                    setCurrentTime(t);
                  }}
                  onEnded={() => {
                    replayStopAtRef.current = null;
                    setIsPlaying(false);
                  }}
                  onError={() => {
                    setIsPlaying(false);
                    setVideoLoadError(
                      'Original video stream could not be loaded cleanly. Showing poster/frame telemetry fallback.'
                    );
                  }}
                  className="w-full h-full object-contain"
                  muted
                  playsInline
                />
              ) : (
                <img
                  src={withMediaToken(selectedVideo.posterUrl)}
                  alt={selectedVideo.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              )}

              {videoLoadError && (
                <div className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded bg-[#1F2D29]/85 text-white text-[11px]">
                  {videoLoadError}
                </div>
              )}

              {/* Synchronized Detection Overlay Canvas */}
              <canvas
                ref={canvasRef}
                width={1280}
                height={720}
                data-testid="detection-overlay-canvas"
                className="absolute inset-0 w-full h-full pointer-events-none"
              />
            </div>

            {/* Event Timeline Markers + Bright Light Control Deck */}
            <div className="p-4 sm:p-5 border-t border-[#DCE5DC] space-y-3.5 bg-[#EDF4EC]/85 text-[#344B45]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[#398B78]">
                  Automatic Incident Timeline ({filteredTimelineEvents.length}/{relatedEvents.length})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { id: 'ALL', label: 'All' },
                      { id: 'PED', label: 'Pedestrian' },
                      { id: 'HIGH_RISK', label: 'High/Critical' },
                      { id: 'BRAKING', label: 'Braking' },
                      { id: 'MERGE', label: 'Merging' },
                      { id: 'WRONG_WAY', label: 'Wrong-Way' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTimelineFilter(f.id)}
                      className={`px-3 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer ${
                        timelineFilter === f.id
                          ? 'bg-[#E9B94D] text-[#263833] border-[#CFA032] font-semibold'
                          : 'bg-[#FFFFFF] text-[#52645C] border-[#DCE5DC] hover:text-[#344B45] hover:border-[#B9D9CC]'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="relative pt-4 pb-1">
                {/* Conflict Event Timeline Markers */}
                {filteredTimelineEvents.map((ev) => {
                  const pct = Math.max(0, Math.min(100, (ev.timestampSec / duration) * 100));
                  const markerColor =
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
                      onClick={() => jumpToEvent(ev.id, ev.timestampSec)}
                      title={`${ev.conflictType} at ${ev.timestampSec}s (${ev.riskCategory} ${ev.riskScore}/100)`}
                      aria-label={`Jump to ${ev.conflictType} at ${ev.timestampSec} seconds`}
                      style={{ left: `${pct}%` }}
                      className={`absolute top-0 -translate-x-1/2 w-3 h-3 rounded-full ${markerColor} border border-[#FFFFFF] shadow-xs hover:scale-125 transition-transform cursor-pointer`}
                    />
                  );
                })}

                <input
                  type="range"
                  min={0}
                  max={duration}
                  step={0.05}
                  value={currentTime}
                  aria-label="Video playback position"
                  onChange={(e) => {
                    replayStopAtRef.current = null;
                    seekToTime(Number(e.target.value));
                  }}
                  className="w-full accent-[#E9B94D] cursor-pointer"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setIsPlaying((p) => !p)}
                    aria-label={isPlaying ? 'Pause video' : 'Play video'}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 bg-[#E9B94D] hover:bg-[#DBA738] text-[#344B45] text-xs font-medium rounded-full cursor-pointer"
                  >
                    {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                    {isPlaying ? 'Pause' : 'Play'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      replayStopAtRef.current = null;
                      setIsPlaying(false);
                      seekToTime(0);
                    }}
                    aria-label="Restart video"
                    className="p-2 bg-[#FFFFFF] border border-[#DCE5DC] text-[#52645C] hover:text-[#344B45] hover:border-[#398B78] rounded-full cursor-pointer"
                  >
                    <SkipBack className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => stepFrame(-1)}
                    aria-label="Step back one frame"
                    title="Step back 1 frame"
                    className="px-2.5 py-1.5 bg-[#FFFFFF] border border-[#DCE5DC] text-[11px] font-mono text-[#344B45] hover:border-[#398B78] rounded-full cursor-pointer"
                  >
                    -1F
                  </button>
                  <button
                    type="button"
                    onClick={() => stepFrame(1)}
                    aria-label="Step forward one frame"
                    title="Step forward 1 frame"
                    className="px-2.5 py-1.5 bg-[#FFFFFF] border border-[#DCE5DC] text-[11px] font-mono text-[#344B45] hover:border-[#398B78] rounded-full cursor-pointer"
                  >
                    +1F
                  </button>
                  <span className="text-xs font-mono tabular-nums text-[#344B45] ml-1">
                    {currentTime.toFixed(2)}s / {duration.toFixed(1)}s
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {selectedVideo.annotatedVideoUrl && (
                    <div className="inline-flex rounded-full border border-[#DCE5DC] bg-[#FFFFFF] p-0.5 text-xs">
                      <button
                        type="button"
                        onClick={() => {
                          pendingSeekRef.current = currentTime;
                          setVideoLoadError(null);
                          setVideoViewMode('overlay');
                        }}
                        className={`px-3 py-1 rounded-full cursor-pointer ${
                          videoViewMode === 'overlay'
                            ? 'bg-[#E9B94D] text-[#263833] font-semibold'
                            : 'text-[#52645C] hover:text-[#344B45]'
                        }`}
                      >
                        Interactive Overlay
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          pendingSeekRef.current = currentTime;
                          setVideoLoadError(null);
                          setVideoViewMode('annotated');
                        }}
                        className={`px-3 py-1 rounded-full cursor-pointer ${
                          videoViewMode === 'annotated'
                            ? 'bg-[#E9B94D] text-[#263833] font-semibold'
                            : 'text-[#52645C] hover:text-[#344B45]'
                        }`}
                      >
                        Annotated MP4
                      </button>
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => setShowOverlay((s) => !s)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#FFFFFF] border border-[#DCE5DC] text-xs font-medium text-[#344B45] rounded-full hover:border-[#398B78] whitespace-nowrap cursor-pointer"
                  >
                    {showOverlay ? <Eye className="w-3.5 h-3.5 text-[#398B78]" /> : <EyeOff className="w-3.5 h-3.5 text-[#52645C]" />}
                    {showOverlay ? 'Boxes On' : 'Boxes Off'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowTrajectories((s) => !s)}
                    disabled={!showOverlay}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#FFFFFF] border border-[#DCE5DC] disabled:opacity-40 text-xs font-medium text-[#344B45] rounded-full hover:border-[#398B78] whitespace-nowrap cursor-pointer"
                  >
                    <GitBranch className="w-3.5 h-3.5 text-[#398B78]" />
                    {showTrajectories ? 'Trajectories On' : 'Trajectories Off'}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowHeatmap((s) => !s)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 border text-xs rounded-full whitespace-nowrap cursor-pointer ${
                      showHeatmap
                        ? 'bg-[#FDF0EE] border-[#D97868] text-[#8D3326] font-semibold'
                        : 'bg-[#FFFFFF] border-[#DCE5DC] text-[#344B45] hover:border-[#398B78]'
                    }`}
                  >
                    <span>{showHeatmap ? 'Heatmap On' : 'Heatmap Off'}</span>
                  </button>

                  <select
                    aria-label="Playback speed"
                    value={playbackSpeed}
                    onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
                    className="bg-[#FFFFFF] border border-[#DCE5DC] text-xs font-mono text-[#344B45] rounded-full px-3 py-1.5"
                  >
                    <option value={0.5}>0.5x</option>
                    <option value={1}>1.0x</option>
                    <option value={1.5}>1.5x</option>
                    <option value={2}>2.0x</option>
                  </select>

                  <button
                    type="button"
                    onClick={toggleFullscreen}
                    aria-label="Toggle fullscreen player"
                    className="p-2 bg-[#FFFFFF] border border-[#DCE5DC] text-[#52645C] hover:text-[#344B45] hover:border-[#398B78] rounded-full cursor-pointer"
                  >
                    <Maximize2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          </div>

          {/* 8-Section Offline-First ROADSHADOW AI Video Intelligence Summary + PDF Export */}
          {aiSummary && (
            <AiVideoIntelligencePanel
              video={selectedVideo}
              summary={aiSummary}
              events={relatedEvents}
              onSeekTo={seekToTime}
              onSelectEvent={setActiveEventId}
            />
          )}

          {/* Structured Gemini AI Video Intelligence Results */}
          {geminiAnalysis && (
            <section
              data-testid="gemini-video-intelligence-panel"
              className="bg-[#FFFFFF] border border-[#344B45]/40 rounded-lg p-5 space-y-5"
            >
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#DCE5DC] pb-4">
                <div>
                  <h2 className="text-base font-semibold text-[#344B45] flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-[#398B78]" />
                    Gemini AI Video Intelligence
                  </h2>
                  <p className="text-xs text-[#52645C] mt-0.5">
                    Multimodal footage understanding from actual uploaded video · Click any timestamp to jump the player
                  </p>
                </div>
                <div className="text-right text-[11px] font-mono text-[#52645C]">
                  <p className="text-[#398B78]">{geminiAnalysis.model_version}</p>
                  <p>{new Date(geminiAnalysis.analyzed_at).toLocaleString()}</p>
                </div>
              </div>

              {/* Summary & Overall Assessment */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="p-4 rounded-md bg-[#EDF4EC] border border-[#DCE5DC] space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#398B78]">
                    Observed Video Summary
                  </p>
                  <p
                    data-testid="gemini-video-summary"
                    className="text-sm text-[#344B45] leading-relaxed"
                  >
                    {geminiAnalysis.video_summary}
                  </p>
                </div>
                <div className="p-4 rounded-md bg-[#EDF4EC] border border-[#DCE5DC] space-y-1.5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#52645C] flex items-center gap-1.5">
                    <Info className="w-3.5 h-3.5 text-[#398B78]" />
                    AI Safety Assessment (Provisional)
                  </p>
                  <p
                    data-testid="gemini-overall-assessment"
                    className="text-sm text-[#344B45] leading-relaxed"
                  >
                    {geminiAnalysis.overall_assessment}
                  </p>
                </div>
              </div>

              {/* Detected Objects & Estimated Counts */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[#52645C]">
                  Observed Objects &amp; Road Users ({geminiAnalysis.detected_objects.length})
                </h3>
                {geminiAnalysis.detected_objects.length === 0 ? (
                  <p className="text-xs text-[#52645C] p-3 rounded-md bg-[#EDF4EC] border border-[#DCE5DC]">
                    No distinct vehicles, pedestrians, or traffic objects were confidently identified in this footage.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {geminiAnalysis.detected_objects.map((obj, idx) => (
                      <div
                        key={`${obj.label}-${idx}`}
                        className="p-3 rounded-md bg-[#EDF4EC] border border-[#DCE5DC] space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#344B45] capitalize">
                            {obj.label}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-[#FFFFFF] border border-[#DCE5DC] font-mono text-[11px] text-[#398B78]">
                            ~{obj.count_estimate}
                          </span>
                        </div>
                        {obj.notes && (
                          <p className="text-[11px] text-[#52645C] leading-relaxed">{obj.notes}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Timestamped AI Events Timeline */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[#52645C]">
                  Timestamped Timeline Events ({geminiAnalysis.events.length})
                </h3>
                {geminiAnalysis.events.length === 0 ? (
                  <p className="text-xs text-[#52645C] p-3 rounded-md bg-[#EDF4EC] border border-[#DCE5DC]">
                    No distinct traffic events or anomalous interactions were observed during this clip.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {geminiAnalysis.events.map((ev, idx) => (
                      <div
                        key={`${ev.timestamp_start}-${idx}`}
                        className="p-3.5 rounded-md bg-[#EDF4EC] border border-[#DCE5DC] space-y-2"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              replayStopAtRef.current = null;
                              setCurrentTime(Math.max(0, Math.min(duration, ev.timestamp_start_sec)));
                              setIsPlaying(false);
                            }}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#FFFFFF] hover:bg-[#D5E0D0] border border-[#344B45]/40 font-mono text-xs text-[#398B78]"
                          >
                            <Clock className="w-3.5 h-3.5" />
                            {ev.timestamp_start} – {ev.timestamp_end}
                            {ev.is_approximate && (
                              <span className="text-[10px] text-[#52645C]">(approx.)</span>
                            )}
                          </button>

                          <div className="flex items-center gap-2 text-[11px] font-mono">
                            <span className="px-2 py-0.5 rounded bg-[#FFFFFF] border border-[#DCE5DC] text-[#52645C]">
                              conf: {ev.confidence}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded border uppercase ${getGeminiRiskStyle(ev.risk_level)}`}
                            >
                              risk: {ev.risk_level}
                            </span>
                          </div>
                        </div>

                        <div>
                          <p className="text-sm font-semibold text-[#344B45]">{ev.event}</p>
                          <p className="text-xs text-[#52645C] mt-0.5">{ev.activity}</p>
                        </div>

                        {ev.reason && (
                          <p className="text-xs text-[#344B45] leading-relaxed border-l-2 border-[#344B45]/60 pl-2.5">
                            {ev.reason}
                          </p>
                        )}

                        {ev.objects_detected.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {ev.objects_detected.map((o, i) => (
                              <span
                                key={`${o}-${i}`}
                                className="px-2 py-0.5 rounded bg-[#FFFFFF] border border-[#DCE5DC] text-[11px] text-[#52645C]"
                              >
                                {o}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Important Moments + Safety Observations */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                <div className="p-4 rounded-md bg-[#EDF4EC] border border-[#DCE5DC] space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[#52645C]">
                    Important Moments ({geminiAnalysis.important_moments.length})
                  </h3>
                  {geminiAnalysis.important_moments.length === 0 ? (
                    <p className="text-xs text-[#52645C]">No notable highlight moments flagged.</p>
                  ) : (
                    <ul className="space-y-2">
                      {geminiAnalysis.important_moments.map((m, idx) => (
                        <li key={`${m.timestamp}-${idx}`} className="flex items-start gap-2 text-xs">
                          <button
                            type="button"
                            onClick={() => {
                              replayStopAtRef.current = null;
                              setCurrentTime(Math.max(0, Math.min(duration, m.timestamp_sec)));
                              setIsPlaying(false);
                            }}
                            className="font-mono text-[#398B78] hover:underline shrink-0 mt-0.5"
                          >
                            @{m.timestamp}
                          </button>
                          <span className="text-[#344B45] leading-relaxed">{m.description}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="p-4 rounded-md bg-[#EDF4EC] border border-[#DCE5DC] space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[#52645C] flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-[#E9B94D]" />
                    Safety Observations ({geminiAnalysis.safety_observations.length})
                  </h3>
                  {geminiAnalysis.safety_observations.length === 0 ? (
                    <p className="text-xs text-[#52645C] flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-[#398B78] shrink-0" />
                      No specific safety hazards flagged in this clip.
                    </p>
                  ) : (
                    <ul className="space-y-1.5 text-xs text-[#344B45] list-disc pl-4">
                      {geminiAnalysis.safety_observations.map((obs, idx) => (
                        <li key={idx} className="leading-relaxed">
                          {obs}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </section>
          )}

          {/* 11.4 Analysis Summary Metrics */}
          <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-4">
            <h2 className="text-base font-semibold text-[#344B45]">Analysis Summary</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-xs">
              <div>
                <p className="text-[#52645C]">Duration</p>
                <p className="text-sm font-mono tabular-nums font-semibold text-[#344B45] mt-1">
                  {selectedVideo.durationSec}s
                </p>
              </div>
              <div>
                <p className="text-[#52645C]">Analysed Frames</p>
                <p className="text-sm font-mono tabular-nums font-semibold text-[#344B45] mt-1">
                  {relatedJob?.analyzedFrames ?? 0}
                </p>
              </div>
              <div>
                <p className="text-[#52645C]">Processing Time</p>
                <p className="text-sm font-mono tabular-nums font-semibold text-[#344B45] mt-1">
                  {relatedJob ? `${(relatedJob.processingTimeMs / 1000).toFixed(1)}s` : '—'}
                </p>
              </div>
              <div>
                <p className="text-[#52645C]">Total Detections</p>
                <p className="text-sm font-mono tabular-nums font-semibold text-[#344B45] mt-1">
                  {selectedVideo.detectionsSummary?.total_detections ??
                    selectedVideo.detections?.length ??
                    relatedJob?.detectedObjectCount ??
                    0}
                </p>
              </div>
              <div>
                <p className="text-[#52645C]">Unique Tracks (Ped / Veh)</p>
                <p className="text-sm font-mono tabular-nums font-semibold text-[#344B45] mt-1">
                  {trackedRoadUsers.length > 0
                    ? `${trackedRoadUsers.length} (${uniquePedCount} / ${uniqueVehicleCount})`
                    : geminiAnalysis
                      ? `${geminiAnalysis.events.length} AI events`
                      : 0}
                </p>
              </div>
              <div>
                <p className="text-[#52645C]">Conflicts (Avg TTC / PET)</p>
                <p className="text-sm font-mono tabular-nums font-semibold text-[#344B45] mt-1">
                  {relatedEvents.length}
                  {avgTtcSec !== null ? ` · ${avgTtcSec}s` : ''}
                  {avgPetSec !== null ? ` / ${avgPetSec}s` : ''}
                </p>
              </div>
            </div>

            {selectedVideo.calibration && (
              <div className="p-2.5 rounded-md bg-[#EDF4EC] border border-[#DCE5DC] text-xs flex flex-wrap items-center justify-between gap-2">
                <span className="text-[#52645C]">
                  Measurement Mode:{' '}
                  <strong className="font-mono text-[#344B45]">
                    {selectedVideo.calibration.mode === 'calibrated'
                      ? `Calibrated Homography (${selectedVideo.calibration.quality_label})`
                      : 'Uncalibrated Image Space (px)'}
                  </strong>
                </span>
                {selectedVideo.calibration.reprojection_error_m !== null && (
                  <span className="font-mono text-[#398B78]">
                    Mean Error: {selectedVideo.calibration.reprojection_error_m} m
                  </span>
                )}
              </div>
            )}

            <div className="pt-3 border-t border-[#DCE5DC] text-xs text-[#52645C] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p>
                  <span className="text-[#344B45] font-medium">Model / Engine:</span>{' '}
                  {relatedJob?.modelVersion || 'No processing job metadata'}
                  {relatedJob?.analysisQuality ? ` · ${relatedJob.analysisQuality} mode` : ''}
                </p>
                {selectedVideo.width && selectedVideo.height && (
                  <p className="font-mono text-[#52645C]">
                    {selectedVideo.width}×{selectedVideo.height}
                    {selectedVideo.fps ? ` · ${selectedVideo.fps} FPS` : ''}
                  </p>
                )}
              </div>

              {/* Real Measured Pipeline Stage Timings */}
              {relatedJob?.timings && (
                <div
                  data-testid="analysis-timings-bar"
                  className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-2 border-t border-[#DCE5DC]/70 text-[11px] font-mono"
                >
                  <div className="px-2.5 py-1.5 rounded bg-[#EDF4EC] border border-[#DCE5DC]">
                    Prep: <span className="text-[#344B45]">{(relatedJob.timings.preparationMs / 1000).toFixed(2)}s</span>
                  </div>
                  <div className="px-2.5 py-1.5 rounded bg-[#EDF4EC] border border-[#DCE5DC]">
                    Fast Scan: <span className="text-[#344B45]">{(relatedJob.timings.fastScanMs / 1000).toFixed(2)}s</span>
                  </div>
                  <div className="px-2.5 py-1.5 rounded bg-[#EDF4EC] border border-[#DCE5DC]">
                    Detailed: <span className="text-[#344B45]">{(relatedJob.timings.detailedAnalysisMs / 1000).toFixed(2)}s</span>
                  </div>
                  <div className="px-2.5 py-1.5 rounded bg-[#EDF4EC] border border-[#DCE5DC]">
                    Segments: <span className="text-[#344B45]">{relatedJob.timings.segmentsCompleted}/{relatedJob.timings.segmentsTotal}</span>
                  </div>
                  <div className="px-2.5 py-1.5 rounded bg-[#EDF4EC] border border-[#DCE5DC]">
                    Total: <span className="text-[#398B78]">{(relatedJob.timings.totalMs / 1000).toFixed(2)}s</span>
                    {relatedJob.timings.cacheHit ? ' · cache' : ''}
                  </div>
                </div>
              )}

              {/* Detections Summary by Class */}
              <div data-testid="detections-by-class-grid" className="pt-2 border-t border-[#DCE5DC]/70">
                <p className="text-xs font-medium text-[#344B45] mb-2">
                  Detections by Road-User Class
                </p>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                  {CORE_CV_CLASSES.map((cls) => {
                    const style = CLASS_STYLE[cls];
                    const count = detectionsByClass[cls] ?? 0;
                    return (
                      <div
                        key={cls}
                        className="p-2.5 rounded-md bg-[#EDF4EC] border border-[#DCE5DC] flex items-center justify-between gap-1.5"
                      >
                        <span className="flex items-center gap-1.5 text-[11px] text-[#52645C] truncate">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: style.stroke }}
                          />
                          {style.label}
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-[#344B45]">
                          {count}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {relatedJob?.warnings && relatedJob.warnings.length > 0 && (
                <div className="mt-2 p-3 rounded-md bg-[#EDF4EC] border border-[#E9B94D]/35 space-y-1">
                  <p className="text-[#7A5810] font-medium flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Processing Warnings &amp; Limitations
                  </p>
                  {relatedJob.warnings.map((w, i) => (
                    <p key={i} className="text-xs text-[#52645C]">
                      • {w}
                    </p>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Tracked Road Users Table */}
          <div
            data-testid="tracked-road-users-table"
            className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] overflow-hidden"
          >
            <div className="p-4 border-b border-[#DCE5DC] flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[#344B45]">
                  Tracked Road Users ({trackedRoadUsers.length})
                </h2>
                <p className="text-xs text-[#52645C]">
                  {geminiAnalysis && trackedRoadUsers.length === 0
                    ? 'Per-frame pixel-space bounding-box tracks are not generated by Gemini-only video analysis.'
                    : 'Toggle checkboxes to isolate trajectories on the video overlay, or click a row to inspect & jump.'}
                </p>
              </div>
              {selectedTrackFilter.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedTrackFilter([])}
                  className="px-2.5 py-1 bg-[#EDF4EC] border border-[#DCE5DC] rounded text-xs text-[#398B78] hover:border-[#B9D9CC]"
                >
                  Show All Tracks ({selectedTrackFilter.length} filtered)
                </button>
              )}
            </div>
            {inspectedTrack && (
              <div className="px-4 py-2.5 bg-[#EDF4EC] border-b border-[#DCE5DC] flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-mono font-semibold text-[#398B78]">{inspectedTrack.id}</span>
                  <span className="text-[#344B45] capitalize">{inspectedTrack.objectClass.replace('_', ' ')}</span>
                  <span className="text-[#52645C] font-mono">
                    Conf {Math.round(inspectedTrack.avgConfidence * 100)}%
                  </span>
                  <span className="text-[#52645C] font-mono">
                    {inspectedTrack.speedPxPerSec !== null
                      ? `${inspectedTrack.speedPxPerSec.toFixed(1)} px/s`
                      : 'N/A'}
                    {inspectedTrack.speedMps !== null
                      ? ` · ${inspectedTrack.speedMps.toFixed(1)} m/s (${inspectedTrack.speedKmh?.toFixed(1)} km/h)`
                      : ''}
                  </span>
                  {inspectedTrack.evasiveDetected && (
                    <span className="px-1.5 py-0.5 rounded bg-[#F28C38]/20 text-[#398B78] font-mono text-[10px]">
                      Evasive maneuver
                    </span>
                  )}
                </div>
                <span className="text-[#52645C]">{inspectedTrack.directionLabel}</span>
              </div>
            )}
            {trackedRoadUsers.length === 0 ? (
              <div className="p-5 text-xs text-[#52645C]">
                {geminiAnalysis
                  ? 'Gemini AI video analysis provides scene-level summaries, estimated object counts, safety observations, and timestamped events rather than per-frame pixel trajectories.'
                  : 'No tracked road users stored for this video yet.'}
              </div>
            ) : (
              <div className="overflow-x-auto max-h-64 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 bg-[#EDF4EC] border-b border-[#DCE5DC] text-[#52645C]">
                    <tr>
                      <th className="py-2 px-3 font-medium">Show</th>
                      <th className="py-2 px-4 font-medium">Track ID</th>
                      <th className="py-2 px-4 font-medium">Class</th>
                      <th className="py-2 px-4 font-medium text-right">Avg Conf</th>
                      <th className="py-2 px-4 font-medium text-right">
                        Speed ({selectedVideo.calibration?.valid ? 'm/s | px/s' : 'px/s'})
                      </th>
                      <th className="py-2 px-4 font-medium text-right">Time Span</th>
                      <th className="py-2 px-4 font-medium">Movement</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#DCE5DC]">
                    {trackedRoadUsers.slice(0, 80).map((tr) => {
                      const style =
                        CLASS_STYLE[tr.objectClass as DetectedObjectClass] ||
                        CLASS_STYLE.other_vehicle;
                      const isShown =
                        selectedTrackFilter.length === 0 || selectedTrackFilter.includes(tr.id);
                      return (
                        <tr
                          key={tr.id}
                          onClick={() => {
                            replayStopAtRef.current = null;
                            setInspectedTrackId(tr.id);
                            setCurrentTime(Math.max(0, Math.min(duration, tr.firstTimeSec)));
                            setIsPlaying(false);
                          }}
                          className={`hover:bg-[#EDF4EC]/70 cursor-pointer transition-colors ${
                            inspectedTrackId === tr.id ? 'bg-[#F28C38]/15' : ''
                          }`}
                        >
                          <td
                            className="py-2 px-3"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={isShown}
                              aria-label={`Toggle trajectory visibility for ${tr.id}`}
                              onChange={() => {
                                setSelectedTrackFilter((prev) => {
                                  if (prev.length === 0) {
                                    return [tr.id];
                                  }
                                  return prev.includes(tr.id)
                                    ? prev.filter((id) => id !== tr.id)
                                    : [...prev, tr.id];
                                });
                              }}
                              className="accent-[#F28C38]"
                            />
                          </td>
                          <td className="py-2 px-4 font-mono text-[#398B78] whitespace-nowrap">
                            {tr.id}
                          </td>
                          <td className="py-2 px-4 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 text-[#344B45]">
                              <span
                                className="w-2 h-2 rounded-full"
                                style={{ backgroundColor: style.stroke }}
                              />
                              {style.label}
                            </span>
                          </td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums text-[#344B45]">
                            {Math.round(tr.avgConfidence * 100)}%
                          </td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums text-[#344B45] whitespace-nowrap">
                            {tr.speedMps !== null
                              ? `${tr.speedMps.toFixed(1)} m/s | `
                              : ''}
                            {tr.speedPxPerSec !== null ? `${tr.speedPxPerSec.toFixed(1)}` : 'N/A'}
                          </td>
                          <td className="py-2 px-4 text-right font-mono tabular-nums text-[#52645C] whitespace-nowrap">
                            {tr.firstTimeSec.toFixed(1)}s – {tr.lastTimeSec.toFixed(1)}s ({tr.pointsCount} pts)
                          </td>
                          <td className="py-2 px-4 text-[#52645C] truncate max-w-[160px]">
                            {tr.directionLabel}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Detected Timeline Events & Risk Explanation */}
        <div className="lg:col-span-4 min-w-0 space-y-4">
          <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-3">
            <h2 className="text-base font-semibold text-[#344B45]">
              Detected Events ({relatedEvents.length})
            </h2>
            {relatedEvents.length === 0 ? (
              <p className="text-xs text-[#52645C]">
                No potential conflict events detected for this video clip.
              </p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                {relatedEvents.map((ev) => {
                  const selected = activeEvent?.id === ev.id;
                  return (
                    <button
                      key={ev.id}
                      type="button"
                      onClick={() => jumpToEvent(ev.id, ev.timestampSec)}
                      className={`w-full text-left p-3 rounded-md border transition-colors ${
                        selected
                          ? 'bg-[#EDF4EC] border-[#344B45]'
                          : 'bg-[#EDF4EC]/60 border-[#DCE5DC] hover:border-[#B9D9CC]/50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <RiskIndicator category={ev.riskCategory} score={ev.riskScore} compact />
                        <span className="text-xs font-mono tabular-nums text-[#398B78]">
                          @{ev.timestampSec.toFixed(1)}s
                        </span>
                      </div>
                      <p className="text-sm font-medium text-[#344B45] mt-1">{ev.conflictType}</p>
                      <p className="text-xs text-[#52645C] mt-0.5">
                        {ev.roadUsers.map((r) => r.replace('_', ' ')).join(' + ')} · {ev.validationStatus}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {activeEvent && (
            <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-5 space-y-3 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-[#344B45]">
                    Explainable Risk Intelligence
                  </h3>
                  <p className="text-[11px] font-mono text-[#52645C]">
                    {activeEvent.id} · Frame #{activeEvent.frameNumber} · @{activeEvent.timestampSec.toFixed(2)}s
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="replay-event-btn"
                    onClick={() => replayEventContext(activeEvent.id, activeEvent.timestampSec)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#E9B94D] hover:bg-[#DBA738] text-[#344B45] border border-[#CFA032] text-[11px] font-medium rounded"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Replay (-2.5s / +2.5s)
                  </button>
                  <button
                    type="button"
                    onClick={() => navigate(`/events?eventId=${activeEvent.id}`)}
                    className="text-xs font-medium text-[#398B78] hover:underline"
                  >
                    Open Review
                  </button>
                </div>
              </div>
              <RiskIndicator category={activeEvent.riskCategory} score={activeEvent.riskScore} />
              <div className="flex flex-wrap items-center gap-1.5">
                {activeEvent.verificationStatus && (
                  <span className="px-2 py-0.5 rounded bg-[#EDF4EC] border border-[#DCE5DC] text-[11px] font-mono font-semibold text-[#344B45]">
                    State: {activeEvent.verificationStatus}
                  </span>
                )}
                {activeEvent.eventSubtype && (
                  <span className="px-2 py-0.5 rounded bg-[#F5F8F2] border border-[#DCE5DC] text-[11px] font-mono text-[#52645C]">
                    Subtype: {activeEvent.eventSubtype}
                  </span>
                )}
                {activeEvent.postBehavior && (
                  <span className="px-2 py-0.5 rounded bg-[#F5F8F2] border border-[#DCE5DC] text-[11px] font-mono text-[#52645C]">
                    Post: {activeEvent.postBehavior}
                  </span>
                )}
              </div>
              <div className="p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC] space-y-1">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#52645C]">
                  Why Classified as Risky
                </p>
                <p className="text-xs text-[#344B45] leading-relaxed">
                  {activeEvent.evidenceSummary}
                </p>
              </div>
              <p className="text-[11px] px-2.5 py-1.5 rounded bg-[#E9B94D]/12 border border-[#E9B94D]/30 text-[#8A5608]">
                Provisional conflict-risk indicator based on observed trajectories — NOT an accident probability.
              </p>
              {activeEvent.involvedTrackIds && activeEvent.involvedTrackIds.length > 0 && (
                <p className="text-[11px] font-mono text-[#398B78]">
                  Involved Tracks: {activeEvent.involvedTrackIds.join(' ↔ ')} ({activeEvent.roadUsers.join(', ')})
                  {activeEvent.movementDirection ? ` · ${activeEvent.movementDirection}` : ''}
                </p>
              )}
              <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-[#DCE5DC]">
                <div>
                  <span className="text-[#52645C]">Interaction Tier:</span>{' '}
                  <span className="font-mono text-[#344B45]">
                    {activeEvent.interactionTier || (activeEvent.riskScore >= 65 ? 'Near miss' : 'Potential conflict')}
                  </span>
                </div>
                <div>
                  <span className="text-[#52645C]">Est. TTC:</span>{' '}
                  <span className="font-mono text-[#344B45]">
                    {activeEvent.estimatedTtcSec !== null ? `${activeEvent.estimatedTtcSec}s` : 'N/A'}
                  </span>
                </div>
                <div>
                  <span className="text-[#52645C]">Est. PET:</span>{' '}
                  <span className="font-mono text-[#344B45]">
                    {activeEvent.estimatedPetSec !== undefined && activeEvent.estimatedPetSec !== null
                      ? `${activeEvent.estimatedPetSec}s`
                      : 'N/A'}
                  </span>
                </div>
                <div>
                  <span className="text-[#52645C]">Evasive Action:</span>{' '}
                  <span
                    className={`font-mono ${
                      activeEvent.evasiveManeuverDetected ? 'text-[#398B78]' : 'text-[#52645C]'
                    }`}
                  >
                    {activeEvent.evasiveManeuverDetected ? 'Detected' : 'Not detected'}
                  </span>
                </div>
                <div>
                  <span className="text-[#52645C]">Confidence:</span>{' '}
                  <span className="font-mono text-[#344B45]">
                    {Math.round(activeEvent.detectionConfidence * 100)}%
                  </span>
                </div>
                <div>
                  <span className="text-[#52645C]">Min Clearance:</span>{' '}
                  <span className="font-mono text-[#344B45]">
                    {activeEvent.estimatedMinSeparationMeters !== undefined &&
                    activeEvent.estimatedMinSeparationMeters !== null
                      ? `${activeEvent.estimatedMinSeparationMeters} m`
                      : activeEvent.estimatedMinSeparationPx !== null
                        ? `${activeEvent.estimatedMinSeparationPx} px`
                        : 'N/A'}
                  </span>
                </div>
                <div>
                  <span className="text-[#52645C]">Severity Band:</span>{' '}
                  <span className="font-mono uppercase text-[#344B45]">
                    {activeEvent.severity || activeEvent.riskCategory.toLowerCase()}
                  </span>
                </div>
                <div>
                  <span className="text-[#52645C]">Detection Method:</span>{' '}
                  <span className="font-mono text-[#344B45]">
                    {activeEvent.detectionMethod || 'ttc_proximity'}
                  </span>
                </div>
                <div>
                  <span className="text-[#52645C]">Location:</span>{' '}
                  <span className="font-mono text-[#344B45]">
                    {activeEvent.locationWorldM && activeEvent.locationWorldM.length === 2
                      ? `(${activeEvent.locationWorldM[0]}m, ${activeEvent.locationWorldM[1]}m)`
                      : activeEvent.locationXy && activeEvent.locationXy.length === 2
                        ? `(${Math.round(activeEvent.locationXy[0])}, ${Math.round(activeEvent.locationXy[1])}) px`
                        : 'N/A'}
                  </span>
                </div>
                <div>
                  <span className="text-[#52645C]">Trajectory Convergence:</span>{' '}
                  <span className="font-mono text-[#344B45]">
                    {activeEvent.trajectoryConvergenceDeg !== null
                      ? `${activeEvent.trajectoryConvergenceDeg}°`
                      : 'N/A'}
                  </span>
                </div>
              </div>
              <div className="pt-2 border-t border-[#DCE5DC]">
                <p className="text-xs font-medium text-[#344B45] mb-1">Contributing Factors</p>
                <ul className="space-y-1 text-xs text-[#52645C]">
                  {activeEvent.contributingFactors.map((f, i) => (
                    <li key={i}>• {f}</li>
                  ))}
                </ul>
              </div>
              {activeEvent.evidenceScreenshotUrl && (
                <div className="pt-2 border-t border-[#DCE5DC] space-y-1.5">
                  <p className="text-xs font-medium text-[#344B45]">Linked Incident Evidence Frame</p>
                  <img
                    src={withMediaToken(activeEvent.evidenceScreenshotUrl)}
                    alt={`Incident frame ${activeEvent.frameNumber}`}
                    className="w-full rounded-md border border-[#DCE5DC] object-cover max-h-44"
                  />
                </div>
              )}
            </div>
          )}

          {/* Documented Conflict Thresholds Returned by CV Service */}
          {selectedVideo.thresholds && (
            <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-2.5 text-xs">
              <h3 className="text-sm font-semibold text-[#344B45]">
                Documented Conflict Thresholds
              </h3>
              <div className="grid grid-cols-2 gap-2 font-mono text-[11px] text-[#52645C]">
                {selectedVideo.thresholds.proximity_px !== undefined && (
                  <div>
                    Proximity: <span className="text-[#344B45]">{selectedVideo.thresholds.proximity_px} px</span>
                  </div>
                )}
                {selectedVideo.thresholds.max_ttc_s !== undefined && (
                  <div>
                    Max TTC: <span className="text-[#344B45]">{selectedVideo.thresholds.max_ttc_s}s</span>
                  </div>
                )}
                {selectedVideo.thresholds.max_pet_s !== undefined && (
                  <div>
                    Max PET: <span className="text-[#344B45]">{selectedVideo.thresholds.max_pet_s}s</span>
                  </div>
                )}
                {selectedVideo.thresholds.min_closing_speed_px_per_s !== undefined && (
                  <div>
                    Min Closing: <span className="text-[#344B45]">{selectedVideo.thresholds.min_closing_speed_px_per_s} px/s</span>
                  </div>
                )}
              </div>
              {selectedVideo.thresholds.severity && (
                <div className="pt-2 border-t border-[#DCE5DC] space-y-1 text-[11px] text-[#52645C]">
                  {Object.entries(selectedVideo.thresholds.severity).map(([band, rule]) => (
                    <p key={band}>
                      <span className="font-mono uppercase text-[#344B45]">{band}:</span>{' '}
                      {String(rule)}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Persistent Local Video Library & File Governance */}
      <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-[#344B45]">
              Video Library &amp; Local Storage Actions ({availableVideos.length})
            </h2>
            <p className="text-xs text-[#52645C]">
              Original videos remain stored permanently until explicitly deleted with confirmation. Clearing analysis keeps the source video safe.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/reports')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#EDF4EC] hover:bg-[#D5E0D0] border border-[#DCE5DC] text-xs font-medium text-[#344B45] rounded-md"
          >
            <Download className="w-3.5 h-3.5 text-[#398B78]" />
            Reports ({reports.length})
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#DCE5DC] text-[#52645C]">
                <th className="py-2 pr-3 font-medium">Video / Filename</th>
                <th className="py-2 pr-3 font-medium">Upload / Processed</th>
                <th className="py-2 pr-3 font-medium">Size / Stream</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2 pr-3 font-medium">Incidents / Near-Miss</th>
                <th className="py-2 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#DCE5DC]">
              {availableVideos.map((v) => {
                const evs = conflictEvents.filter((e) => e.videoId === v.id);
                const nearMisses = evs.filter(
                  (e) => e.interactionTier === 'Near miss' || e.interactionTier === 'Observed collision candidate'
                ).length;
                const projReps = reports.filter((r) => r.projectId === v.projectId).length;
                const origHref = withMediaToken(v.fileUrl);
                return (
                  <tr key={v.id} className={v.id === selectedVideo.id ? 'bg-[#F5F8F2]' : ''}>
                    <td className="py-2.5 pr-3">
                      <p className="font-semibold text-[#344B45]">{v.title}</p>
                      <p className="font-mono text-[11px] text-[#52645C] truncate max-w-[220px]">{v.fileName}</p>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-[#52645C]">
                      <div>Up: {v.createdAt.slice(0, 10)}</div>
                      <div>Proc: {v.status === 'Completed' ? v.updatedAt.slice(0, 10) : '—'}</div>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-[#52645C]">
                      <div>{(v.fileSizeBytes / (1024 * 1024)).toFixed(2)} MB · {Math.round(v.durationSec)}s</div>
                      <div>{v.width && v.height ? `${v.width}×${v.height}` : '—'} · {v.fps ?? '—'} FPS</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-[#EDF4EC] text-[#344B45]">
                        {v.status}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-[#344B45]">
                      {evs.length} ({nearMisses} high/near-miss) · {projReps} report(s)
                    </td>
                    <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => navigate(`/video-analysis/${v.id}`)}
                        className="px-2 py-1 bg-[#FFFFFF] border border-[#DCE5DC] hover:border-[#398B78] rounded text-[#344B45]"
                      >
                        View
                      </button>
                      {origHref && !v.isDemonstration && (
                        <a
                          href={origHref}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-0.5 px-2 py-1 bg-[#FFFFFF] border border-[#DCE5DC] hover:border-[#398B78] rounded text-[#344B45]"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Original
                        </a>
                      )}
                      {canRetry && !v.isDemonstration && v.status === 'Completed' && (
                        <button
                          type="button"
                          onClick={() => void deleteVideo(v.id, { analysisOnly: true })}
                          className="px-2 py-1 bg-[#FFFFFF] border border-[#DCE5DC] hover:border-[#E9B94D] rounded text-[#52645C]"
                        >
                          Clear Analysis
                        </button>
                      )}
                      {canRetry && !v.isDemonstration && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteVideoId(v.id)}
                          aria-label={`Delete original video ${v.title}`}
                          className="inline-flex items-center gap-0.5 px-2 py-1 bg-[#FFFFFF] border border-[#DCE5DC] hover:border-[#D97868] rounded text-[#D97868]"
                        >
                          <Trash2 className="w-3 h-3" />
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(confirmDeleteVideoId)}
        title="Delete Original Video Permanently?"
        description="This permanently deletes the original video file from ROADSHADOW_DATA/videos/originals/, any annotated video, and its analysis history. This cannot be undone."
        confirmLabel="Delete Original Video"
        onConfirm={() => {
          if (confirmDeleteVideoId) {
            const vid = confirmDeleteVideoId;
            setConfirmDeleteVideoId(null);
            void deleteVideo(vid, { confirmOriginalDelete: true });
          }
        }}
        onCancel={() => setConfirmDeleteVideoId(null)}
      />
    </div>
  );
}
