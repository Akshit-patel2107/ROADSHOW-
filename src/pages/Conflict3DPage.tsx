import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams, Link } from 'react-router-dom';
import {
  AlertTriangle,
  Box,
  Camera,
  CheckCircle2,
  Compass,
  Eye,
  EyeOff,
  FileImage,
  HelpCircle,
  Layers,
  MapPin,
  Maximize2,
  Plus,
  RotateCcw,
  Save,
  Sliders,
  Trash2,
  Video as VideoIcon,
  XCircle,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { Road3DViewport } from '../components/Road3DViewport';
import {
  analyzeRoadPhotoPixels,
  buildConflict3DPoints,
  buildDefaultRoadElements,
  CONFLICT_PRIORITY_META,
  createDefaultRoad3DSceneSpec,
  interpolateRoadUsersAtTime,
} from '../engine/road3dScene';
import { extractDigitalTwinTrajectories } from '../engine/digitalTwinSimulator';
import { canPerformAction } from '../engine/validation';
import { withMediaToken } from '../lib/apiClient';
import { Button, Card, Chip } from '../components/ui';
import type {
  Conflict3DPoint,
  Road3DPhotoReference,
  Road3DReconstructionInputType,
  Road3DSceneSpec,
  RoadJunctionTopology,
  RoadLayoutElement,
  RoadLayoutElementKind,
} from '../types/roadshadow';

async function analyzeUploadedPhotoFile(file: File): Promise<Road3DPhotoReference> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read road image file.'));
    reader.readAsDataURL(file);
  });

  const metrics = await new Promise<Road3DPhotoReference['extractedMetrics']>((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        const tw = Math.min(256, Math.max(32, img.width || 128));
        const th = Math.min(192, Math.max(32, img.height || 96));
        canvas.width = tw;
        canvas.height = th;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(undefined);
          return;
        }
        ctx.drawImage(img, 0, 0, tw, th);
        const imageData = ctx.getImageData(0, 0, tw, th);
        resolve(analyzeRoadPhotoPixels(imageData.data, tw, th));
      } catch {
        resolve(undefined);
      }
    };
    img.onerror = () => resolve(undefined);
    img.src = dataUrl;
  });

  return {
    id: `photo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    label: file.name,
    dataUrl,
    extractedMetrics: metrics,
  };
}

export const Conflict3DPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const {
    currentUser,
    selectedProjectId,
    videos,
    conflictEvents,
    conflictFingerprints,
    locations,
    road3dScenes,
    saveRoad3DScene,
    reviewConflictEvent,
    hydrateFullVideoAnalysis,
    pushToast,
  } = useRoadshadow();

  const canModify = currentUser ? canPerformAction(currentUser.role, 'review_events') : false;

  const scopedVideos = useMemo(
    () =>
      selectedProjectId === 'ALL'
        ? videos
        : videos.filter((v) => v.projectId === selectedProjectId),
    [videos, selectedProjectId]
  );

  const initialVideoId = searchParams.get('videoId') || scopedVideos[0]?.id || 'all';
  const [selectedVideoId, setSelectedVideoId] = useState<string>(initialVideoId);
  const [inputMode, setInputMode] = useState<Road3DReconstructionInputType>('traffic_video');
  const [selectedEventId, setSelectedEventId] = useState<string | null>(
    searchParams.get('eventId')
  );

  const activeVideo = useMemo(
    () => scopedVideos.find((v) => v.id === selectedVideoId) || scopedVideos[0],
    [scopedVideos, selectedVideoId]
  );

  const scopedEvents = useMemo(
    () =>
      conflictEvents.filter((ev) => {
        if (selectedProjectId !== 'ALL' && ev.projectId !== selectedProjectId) return false;
        if (selectedVideoId !== 'all' && activeVideo && ev.videoId !== activeVideo.id) {
          return false;
        }
        return true;
      }),
    [conflictEvents, selectedProjectId, selectedVideoId, activeVideo]
  );

  const locationMap = useMemo(
    () => new Map(locations.map((l) => [l.id, l.name])),
    [locations]
  );

  // Hydrate full tracks if selected video lacks heavy trajectory arrays
  useEffect(() => {
    if (activeVideo && (!activeVideo.tracks || activeVideo.tracks.length === 0)) {
      void hydrateFullVideoAnalysis(activeVideo.id);
    }
  }, [activeVideo, hydrateFullVideoAnalysis]);

  // Build or restore saved 3D scene specification
  const matchingSavedScene = useMemo(() => {
    if (activeVideo) {
      const byVideo = road3dScenes.find((s) => s.videoId === activeVideo.id);
      if (byVideo) return byVideo;
    }
    if (selectedProjectId !== 'ALL') {
      return road3dScenes.find((s) => s.projectId === selectedProjectId);
    }
    return road3dScenes[0];
  }, [road3dScenes, activeVideo, selectedProjectId]);

  const [sceneSpec, setSceneSpec] = useState<Road3DSceneSpec>(() =>
    createDefaultRoad3DSceneSpec({
      projectId: selectedProjectId === 'ALL' ? scopedVideos[0]?.projectId || 'default' : selectedProjectId,
      ownerId: currentUser?.uid || 'local-user',
      video: activeVideo,
      inputType: inputMode,
    })
  );

  useEffect(() => {
    if (matchingSavedScene) {
      setSceneSpec(matchingSavedScene);
      setInputMode(matchingSavedScene.inputType);
    } else if (activeVideo) {
      setSceneSpec(
        createDefaultRoad3DSceneSpec({
          projectId: activeVideo.projectId,
          ownerId: currentUser?.uid || 'local-user',
          locationId: activeVideo.locationId,
          video: activeVideo,
          inputType: inputMode,
        })
      );
    }
  }, [matchingSavedScene?.id, activeVideo?.id]);

  // Layer toggles & Camera controls
  const [cameraMode, setCameraMode] = useState<'perspective' | 'top_down'>('perspective');
  const [resetSignal, setResetSignal] = useState(0);
  const [showTrajectories, setShowTrajectories] = useState(true);
  const [showRoadUsers, setShowRoadUsers] = useState(true);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [simplifiedMode, setSimplifiedMode] = useState(false);

  // Video <-> 3D Playback Sync
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [videoTimeSec, setVideoTimeSec] = useState(0);
  const [reviewNotes, setReviewNotes] = useState('');

  const conflictPoints = useMemo(
    () => buildConflict3DPoints(scopedEvents, videos, sceneSpec, conflictFingerprints),
    [scopedEvents, videos, sceneSpec, conflictFingerprints]
  );

  const selectedPoint = useMemo(() => {
    if (selectedEventId) {
      return conflictPoints.find((p) => p.eventId === selectedEventId) || conflictPoints[0] || null;
    }
    return conflictPoints[0] || null;
  }, [conflictPoints, selectedEventId]);

  const trajectories = useMemo(
    () => extractDigitalTwinTrajectories(activeVideo?.tracks || [], scopedEvents, 26),
    [activeVideo?.tracks, scopedEvents]
  );

  const activeActors = useMemo(
    () =>
      interpolateRoadUsersAtTime(
        activeVideo?.tracks || [],
        scopedEvents,
        videoTimeSec,
        sceneSpec
      ),
    [activeVideo?.tracks, scopedEvents, videoTimeSec, sceneSpec]
  );

  // Synchronize 3D selection -> seek original video player
  const handleSelectConflict = (pt: Conflict3DPoint) => {
    setSelectedEventId(pt.eventId);
    setVideoTimeSec(pt.timestampSec);
    if (videoRef.current && Number.isFinite(pt.timestampSec)) {
      videoRef.current.currentTime = pt.timestampSec;
    }
  };

  // Synchronize video timeline scrubbing -> highlight nearest conflict point in 3D
  const handleVideoTimeUpdate = () => {
    if (!videoRef.current) return;
    const t = videoRef.current.currentTime;
    setVideoTimeSec(t);
    const nearby = conflictPoints.find((pt) => Math.abs(pt.timestampSec - t) <= 0.75);
    if (nearby && nearby.eventId !== selectedEventId) {
      setSelectedEventId(nearby.eventId);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;

    const analyzed = await Promise.all(files.slice(0, 4).map(analyzeUploadedPhotoFile));
    const primary = analyzed[0];
    const detectedTopology = primary?.extractedMetrics?.detectedTopologyHint || sceneSpec.topology;
    const detectedOrient = primary?.extractedMetrics?.estimatedOrientationDeg ?? 0;

    setSceneSpec((prev) => ({
      ...prev,
      title: `Photo Reconstruction · ${primary.label}`,
      inputType: analyzed.length > 1 ? 'multi_photo' : 'single_photo',
      reliability: 'approximate_visual_uncalibrated',
      topology: detectedTopology,
      orientationDeg: detectedOrient,
      referencePhotos: [...analyzed, ...prev.referencePhotos].slice(0, 4),
      elements: buildDefaultRoadElements(detectedTopology, prev.hasPedestrianCrossings),
      uncertaintyNote:
        analyzed.length > 1
          ? `Multi-photo structural reference (${analyzed.length} angles). Reconstructed geometry is an approximate visual aid — verify lanes and dimensions manually.`
          : 'Single-photograph reconstruction is an approximate uncalibrated visual interpretation. Do not interpret perspective pixels as exact metric distance.',
    }));
    setInputMode(analyzed.length > 1 ? 'multi_photo' : 'single_photo');
    pushToast({
      type: 'success',
      title: 'Road Photograph Analyzed',
      description: `Detected ${detectedTopology.replace(/_/g, ' ')} cues (${primary.extractedMetrics?.asphaltCoveragePct ?? 0}% asphalt ROI).`,
    });
    e.target.value = '';
  };

  const handleAddAssistedElement = (kind: RoadLayoutElementKind) => {
    const labelMap: Record<RoadLayoutElementKind, string> = {
      crosswalk: 'Added Pedestrian Crossing',
      lane_divider: 'Added Lane Divider',
      turning_channelizer: 'Added Turning Channelizer',
      speed_calming: 'Added Speed Calming Strip',
      road_boundary: 'Marked Road Edge Boundary',
      lane_line: 'Marked Lane Line',
    };
    const count = sceneSpec.elements.length;
    const offset = (count % 4) * 0.08 - 0.12;
    const newEl: RoadLayoutElement = {
      id: `el_${Date.now()}_${count}`,
      kind,
      label: labelMap[kind],
      x1: Math.max(0.12, Math.min(0.88, 0.34 + offset)),
      y1: kind === 'lane_divider' ? 0.2 : Math.max(0.18, Math.min(0.84, 0.5 + offset)),
      x2: kind === 'lane_divider' ? Math.max(0.12, Math.min(0.88, 0.34 + offset)) : 0.66,
      y2: kind === 'lane_divider' ? 0.8 : Math.max(0.18, Math.min(0.84, 0.5 + offset)),
      widthNorm: 0.055,
    };
    setSceneSpec((prev) => ({
      ...prev,
      reliability: prev.reliability === 'calibrated_metric' ? 'calibrated_metric' : 'manual_assisted',
      elements: [...prev.elements, newEl],
    }));
  };

  const handleSaveScene = async () => {
    if (!canModify) {
      pushToast({ type: 'error', title: 'Read-only Role', description: 'Analysts or Admins can save 3D scene configs.' });
      return;
    }
    const saved = await saveRoad3DScene({
      ...sceneSpec,
      projectId: activeVideo?.projectId || sceneSpec.projectId,
      locationId: activeVideo?.locationId || sceneSpec.locationId,
      videoId: activeVideo?.id,
    });
    setSceneSpec(saved);
  };

  const playbackUrl = useMemo(() => {
    if (!activeVideo) return undefined;
    return withMediaToken(activeVideo.annotatedVideoUrl || activeVideo.fileUrl || undefined);
  }, [activeVideo]);

  const activePhotoRef = sceneSpec.referencePhotos[0];

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#398B78]">
            ROADSHOW 3.0 · Signature Intelligence
          </p>
          <h1 className="text-2xl font-bold text-[#344B45] mt-1">
            3D Conflict Fingerprint Visualisation & Image-to-3D Road Studio
          </h1>
          <p className="text-sm text-[#52645C] mt-1 max-w-3xl">
            Interactive road-intersection digital twin linking real tracked trajectories and
            conflict candidates with bidirectional original video timestamp synchronization.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={activeVideo?.id || ''}
            onChange={(e) => setSelectedVideoId(e.target.value)}
            className="text-xs font-medium bg-white border border-[#DCEBDD] rounded-lg px-3 py-2 text-[#344B45]"
          >
            {scopedVideos.length === 0 && <option value="">No project videos uploaded</option>}
            {scopedVideos.map((v) => (
              <option key={v.id} value={v.id}>
                {v.title} ({conflictEvents.filter((e) => e.videoId === v.id).length} events)
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="primary"
            leftIcon={<Save className="w-3.5 h-3.5" />}
            onClick={() => void handleSaveScene()}
            disabled={!canModify}
          >
            Save 3D Scene
          </Button>
        </div>
      </div>

      {/* Input Mode Tabs & Uncertainty Disclosure */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <Card className="xl:col-span-2 p-4 border-[#DCEBDD] bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <span className="text-xs font-semibold text-[#344B45] uppercase tracking-wider">
              3D Scene Input Source
            </span>
            <Chip
              tone={
                sceneSpec.reliability === 'calibrated_metric' ? 'low' : 'medium'
              }
            >
              {sceneSpec.reliability === 'calibrated_metric'
                ? 'Calibrated Homography Scale'
                : sceneSpec.reliability === 'manual_assisted'
                ? 'Assisted Visual Reconstruction (Uncalibrated)'
                : 'Approximate Visual Reconstruction — Uncalibrated'}
            </Chip>
          </div>

          <div className="flex flex-wrap gap-2">
            {(
              [
                { id: 'traffic_video', label: 'A · Traffic Video', icon: VideoIcon },
                { id: 'single_photo', label: 'B · Single Road Photo', icon: Camera },
                { id: 'multi_photo', label: 'C · Multi-Photo Reference', icon: Layers },
                { id: 'trajectory_output', label: 'D · Trajectory Output', icon: Compass },
                { id: 'manual_layout', label: 'E · Assisted Road Layout', icon: Sliders },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = inputMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setInputMode(opt.id);
                    setSceneSpec((p) => ({ ...p, inputType: opt.id }));
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    active
                      ? 'bg-[#344B45] text-white border-[#344B45]'
                      : 'bg-[#F5F8F2] text-[#344B45] border-[#DCEBDD] hover:border-[#398B78]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {opt.label}
                </button>
              );
            })}

            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-dashed border-[#398B78] bg-[#EDF4EC] text-[#344B45] cursor-pointer hover:bg-[#DCEBDD]">
              <FileImage className="w-3.5 h-3.5 text-[#398B78]" />
              Upload Road Photo(s)
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                multiple
                className="hidden"
                onChange={(e) => void handlePhotoUpload(e)}
              />
            </label>
          </div>

          <p className="text-xs text-[#52645C] mt-2.5">{sceneSpec.uncertaintyNote}</p>
        </Card>

        {/* Camera & Layer Toolbar Card */}
        <Card className="p-4 border-[#DCEBDD] bg-white space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-[#344B45]">
              3D Viewport Controls
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setCameraMode('perspective')}
                className={`px-2 py-1 rounded text-[11px] font-semibold border ${
                  cameraMode === 'perspective'
                    ? 'bg-[#398B78] text-white border-[#398B78]'
                    : 'bg-[#F5F8F2] text-[#344B45] border-[#DCEBDD]'
                }`}
              >
                Perspective
              </button>
              <button
                type="button"
                onClick={() => setCameraMode('top_down')}
                className={`px-2 py-1 rounded text-[11px] font-semibold border ${
                  cameraMode === 'top_down'
                    ? 'bg-[#398B78] text-white border-[#398B78]'
                    : 'bg-[#F5F8F2] text-[#344B45] border-[#DCEBDD]'
                }`}
              >
                Top-Down
              </button>
              <button
                type="button"
                onClick={() => setResetSignal((s) => s + 1)}
                title="Reset Camera"
                className="p-1 rounded border border-[#DCEBDD] bg-[#F5F8F2] text-[#344B45] hover:border-[#398B78]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { label: 'Trajectories', active: showTrajectories, set: setShowTrajectories },
                { label: 'Road Users', active: showRoadUsers, set: setShowRoadUsers },
                { label: 'Heatmap', active: showHeatmap, set: setShowHeatmap },
                { label: '#CF Labels', active: showLabels, set: setShowLabels },
                { label: 'Low-GPU Mode', active: simplifiedMode, set: setSimplifiedMode },
              ] as const
            ).map((t) => (
              <button
                key={t.label}
                type="button"
                onClick={() => t.set(!t.active)}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border ${
                  t.active
                    ? 'bg-[#EDF4EC] border-[#398B78] text-[#344B45]'
                    : 'bg-white border-[#DCEBDD] text-[#52645C]'
                }`}
              >
                {t.active ? <Eye className="w-3 h-3 text-[#398B78]" /> : <EyeOff className="w-3 h-3" />}
                {t.label}
              </button>
            ))}
          </div>
        </Card>
      </div>

      {/* Main 3D Canvas + Right Evidence Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <div className="xl:col-span-8 space-y-4">
          <Road3DViewport
            sceneSpec={sceneSpec}
            conflictPoints={conflictPoints}
            trajectories={trajectories}
            activeActors={activeActors}
            selectedEventId={selectedPoint?.eventId ?? null}
            onSelectConflict={handleSelectConflict}
            showTrajectories={showTrajectories}
            showRoadUsers={showRoadUsers}
            showHeatmap={showHeatmap}
            showLabels={showLabels}
            simplifiedMode={simplifiedMode}
            cameraMode={cameraMode}
            resetSignal={resetSignal}
            heightClassName="h-[500px]"
          />

          {/* Side-by-side Original Photo & Synchronised Original Video Evidence */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card className="p-4 border-[#DCEBDD] bg-white">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-[#344B45] flex items-center gap-1.5">
                  <VideoIcon className="w-4 h-4 text-[#398B78]" />
                  Synchronised Original Video Player
                </span>
                <span className="text-[11px] font-mono text-[#52645C]">
                  t = {videoTimeSec.toFixed(1)}s · {activeActors.length} active tracks
                </span>
              </div>
              {playbackUrl ? (
                <video
                  ref={videoRef}
                  src={playbackUrl}
                  controls
                  onTimeUpdate={handleVideoTimeUpdate}
                  onSeeked={handleVideoTimeUpdate}
                  className="w-full aspect-video rounded-lg bg-black border border-[#DCEBDD]"
                />
              ) : (
                <div className="w-full aspect-video rounded-lg bg-[#EDF4EC] border border-[#DCEBDD] flex flex-col items-center justify-center text-xs text-[#52645C] p-4 text-center">
                  <VideoIcon className="w-6 h-6 text-[#398B78] mb-2" />
                  Select or upload a processed video to synchronize timeline scrubbing with 3D vehicles & conflict markers.
                </div>
              )}
            </Card>

            <Card className="p-4 border-[#DCEBDD] bg-white">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-semibold text-[#344B45] flex items-center gap-1.5">
                  <FileImage className="w-4 h-4 text-[#398B78]" />
                  Original Photo Side-by-Side Reference
                </span>
                {activePhotoRef?.extractedMetrics && (
                  <span className="text-[11px] font-mono text-[#398B78]">
                    Asphalt {activePhotoRef.extractedMetrics.asphaltCoveragePct}% · Orient{' '}
                    {activePhotoRef.extractedMetrics.estimatedOrientationDeg}°
                  </span>
                )}
              </div>
              {activePhotoRef ? (
                <div className="space-y-2">
                  <img
                    src={activePhotoRef.dataUrl}
                    alt={activePhotoRef.label}
                    className="w-full aspect-video object-cover rounded-lg border border-[#DCEBDD]"
                  />
                  <div className="flex items-center justify-between text-[11px] text-[#52645C]">
                    <span className="truncate">{activePhotoRef.label}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSceneSpec((p) => ({
                          ...p,
                          referencePhotos: p.referencePhotos.slice(1),
                        }))
                      }
                      className="text-[#C65346] hover:underline"
                    >
                      Remove Photo
                    </button>
                  </div>
                </div>
              ) : (
                <div className="w-full aspect-video rounded-lg bg-[#F5F8F2] border border-dashed border-[#B9D9CC] flex flex-col items-center justify-center text-xs text-[#52645C] p-4 text-center">
                  <Camera className="w-6 h-6 text-[#398B78] mb-2" />
                  Upload single or multiple intersection photographs above to compare directly beside the reconstructed 3D scene.
                </div>
              )}
            </Card>
          </div>
        </div>

        {/* Right Panel: Conflict Fingerprint #CF-xxx Inspector + Assisted Reconstruction Editor */}
        <div className="xl:col-span-4 space-y-4">
          <Card className="p-4 border-[#DCEBDD] bg-white">
            <div className="flex items-center justify-between border-b border-[#EDF4EC] pb-2.5 mb-3">
              <h2 className="text-sm font-bold text-[#344B45] font-mono">
                {selectedPoint
                  ? `CONFLICT FINGERPRINT ${selectedPoint.conflictCode}`
                  : 'CONFLICT FINGERPRINT INSPECTOR'}
              </h2>
              {selectedPoint && (
                <span
                  className="px-2 py-0.5 rounded text-[10px] font-semibold text-white"
                  style={{
                    backgroundColor:
                      CONFLICT_PRIORITY_META[selectedPoint.priorityTier].colorHex,
                  }}
                >
                  {CONFLICT_PRIORITY_META[selectedPoint.priorityTier].badgeText}
                </span>
              )}
            </div>

            {selectedPoint ? (
              <div className="space-y-3 text-xs">
                {selectedPoint.evidenceScreenshotUrl && (
                  <img
                    src={withMediaToken(selectedPoint.evidenceScreenshotUrl)}
                    alt={selectedPoint.conflictCode}
                    className="w-full h-36 object-cover rounded-lg border border-[#DCEBDD]"
                  />
                )}

                <div className="grid grid-cols-2 gap-2 bg-[#F5F8F2] rounded-lg p-2.5 border border-[#DCEBDD]">
                  <div>
                    <p className="text-[10px] text-[#52645C]">Timestamp</p>
                    <p className="font-mono font-semibold text-[#344B45]">
                      {selectedPoint.timestampSec.toFixed(2)}s
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-[#52645C]">Review Status</p>
                    <p className="font-semibold text-[#344B45]">
                      {selectedPoint.validationStatus}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-[#52645C]">TTC / PET</p>
                    <p className="font-mono font-semibold text-[#344B45]">
                      {selectedPoint.ttcSec !== null ? `${selectedPoint.ttcSec}s` : 'N/A'} /{' '}
                      {selectedPoint.petSec !== null ? `${selectedPoint.petSec}s` : 'N/A'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] text-[#52645C]">Detector Conf.</p>
                    <p className="font-mono font-semibold text-[#344B45]">
                      {Math.round(selectedPoint.detectionConfidence * 100)}%
                    </p>
                  </div>
                </div>

                <div>
                  <p className="text-[11px] font-semibold text-[#344B45]">
                    Road Users & Track IDs
                  </p>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {selectedPoint.roadUsers.map((u, idx) => (
                      <Chip key={`${u}_${idx}`} tone="forest">
                        {u.replace('_', ' ')}
                      </Chip>
                    ))}
                    {selectedPoint.involvedTrackIds.map((id) => (
                      <span
                        key={id}
                        className="px-1.5 py-0.5 rounded bg-[#EDF4EC] border border-[#DCEBDD] font-mono text-[10px] text-[#344B45]"
                      >
                        Track #{id}
                      </span>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="text-[11px] font-semibold text-[#344B45]">
                    Interaction Description & Evidence
                  </p>
                  <p className="text-[#52645C] mt-0.5 leading-relaxed">
                    {selectedPoint.evidenceSummary}
                  </p>
                  {selectedPoint.isApproximateSpatial && (
                    <p className="text-[11px] text-[#B87D20] mt-1 flex items-start gap-1">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        Projected from uncalibrated image coordinates onto approximate road plane.
                      </span>
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="flex-1"
                    leftIcon={<VideoIcon className="w-3.5 h-3.5" />}
                    onClick={() => handleSelectConflict(selectedPoint)}
                  >
                    Jump to {selectedPoint.timestampSec.toFixed(1)}s
                  </Button>
                  <Link
                    to={`/events`}
                    className="px-2.5 py-1.5 rounded-lg border border-[#DCEBDD] text-xs font-semibold text-[#344B45] hover:border-[#398B78]"
                  >
                    Full Log
                  </Link>
                </div>

                {canModify && (
                  <div className="pt-2 border-t border-[#EDF4EC] space-y-2">
                    <input
                      type="text"
                      value={reviewNotes}
                      onChange={(e) => setReviewNotes(e.target.value)}
                      placeholder="Reviewer notes for Validation Lab..."
                      className="w-full px-2.5 py-1.5 text-xs border border-[#DCEBDD] rounded-lg bg-[#F5F8F2]"
                    />
                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void reviewConflictEvent(selectedPoint.eventId, {
                            validationStatus: 'Verified',
                            conflictType: selectedPoint.conflictType,
                            analystNotes: reviewNotes || undefined,
                          })
                        }
                        className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-[#398B78] text-white text-[11px] font-semibold hover:bg-[#2f7564]"
                      >
                        <CheckCircle2 className="w-3 h-3" /> Verify
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void reviewConflictEvent(selectedPoint.eventId, {
                            validationStatus: 'Uncertain',
                            conflictType: selectedPoint.conflictType,
                            analystNotes: reviewNotes || undefined,
                          })
                        }
                        className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-[#E9B94D] text-[#344B45] text-[11px] font-semibold"
                      >
                        <HelpCircle className="w-3 h-3" /> Uncertain
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void reviewConflictEvent(selectedPoint.eventId, {
                            validationStatus: 'False positive',
                            conflictType: selectedPoint.conflictType,
                            analystNotes: reviewNotes || undefined,
                          })
                        }
                        className="inline-flex items-center justify-center gap-1 py-1.5 rounded-lg bg-[#C65346] text-white text-[11px] font-semibold"
                      >
                        <XCircle className="w-3 h-3" /> False +
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-[#52645C] py-4">
                No conflict candidates detected for the current video selection.
              </p>
            )}
          </Card>

          {/* Assisted Road-Layout Correction Editor */}
          <Card className="p-4 border-[#DCEBDD] bg-white space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#344B45] flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-[#398B78]" />
                Assisted Road Geometry Editor
              </h3>
              <MapPin className="w-3.5 h-3.5 text-[#52645C]" />
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className="block text-[11px] text-[#52645C] mb-1">Topology</label>
                <select
                  value={sceneSpec.topology}
                  onChange={(e) => {
                    const topo = e.target.value as RoadJunctionTopology;
                    setSceneSpec((prev) => ({
                      ...prev,
                      topology: topo,
                      reliability:
                        prev.reliability === 'calibrated_metric'
                          ? 'calibrated_metric'
                          : 'manual_assisted',
                      elements: buildDefaultRoadElements(topo, prev.hasPedestrianCrossings),
                    }));
                  }}
                  className="w-full border border-[#DCEBDD] rounded-lg px-2 py-1.5 bg-[#F5F8F2] text-[#344B45]"
                >
                  <option value="4_arm_intersection">4-Arm Intersection</option>
                  <option value="3_arm_t">3-Arm T-Junction</option>
                  <option value="2_way_corridor">2-Way Corridor</option>
                  <option value="merge_ramp">Merge Ramp</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#52645C] mb-1">
                  Orientation ({sceneSpec.orientationDeg}°)
                </label>
                <input
                  type="range"
                  min={-90}
                  max={90}
                  step={5}
                  value={sceneSpec.orientationDeg}
                  onChange={(e) =>
                    setSceneSpec((p) => ({
                      ...p,
                      orientationDeg: Number(e.target.value),
                      reliability:
                        p.reliability === 'calibrated_metric'
                          ? 'calibrated_metric'
                          : 'manual_assisted',
                    }))
                  }
                  className="w-full accent-[#398B78]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#52645C] mb-1">
                  Primary Lanes ({sceneSpec.laneCountPrimary})
                </label>
                <input
                  type="range"
                  min={1}
                  max={6}
                  value={sceneSpec.laneCountPrimary}
                  onChange={(e) =>
                    setSceneSpec((p) => ({
                      ...p,
                      laneCountPrimary: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-[#398B78]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#52645C] mb-1">
                  Approx. Span ({sceneSpec.sceneWidthM}m)
                </label>
                <input
                  type="range"
                  min={20}
                  max={60}
                  step={2}
                  value={sceneSpec.sceneWidthM}
                  onChange={(e) => {
                    const dim = Number(e.target.value);
                    setSceneSpec((p) => ({
                      ...p,
                      sceneWidthM: dim,
                      sceneLengthM: dim,
                    }));
                  }}
                  className="w-full accent-[#398B78]"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-2 text-[11px]">
              <label className="inline-flex items-center gap-1.5 text-[#344B45]">
                <input
                  type="checkbox"
                  checked={sceneSpec.hasSidewalks}
                  onChange={(e) =>
                    setSceneSpec((p) => ({ ...p, hasSidewalks: e.target.checked }))
                  }
                  className="accent-[#398B78]"
                />
                Sidewalks
              </label>
              <label className="inline-flex items-center gap-1.5 text-[#344B45]">
                <input
                  type="checkbox"
                  checked={sceneSpec.hasPedestrianCrossings}
                  onChange={(e) =>
                    setSceneSpec((p) => ({
                      ...p,
                      hasPedestrianCrossings: e.target.checked,
                      elements: buildDefaultRoadElements(p.topology, e.target.checked),
                    }))
                  }
                  className="accent-[#398B78]"
                />
                Crosswalks
              </label>
            </div>

            <div>
              <p className="text-[11px] font-semibold text-[#52645C] mb-1.5">
                Mark Scene Elements Manually
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                {(
                  [
                    { kind: 'road_boundary', label: '+ Road Boundary' },
                    { kind: 'lane_line', label: '+ Lane Marking' },
                    { kind: 'crosswalk', label: '+ Pedestrian Crossing' },
                    { kind: 'lane_divider', label: '+ Lane Divider' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.kind}
                    type="button"
                    onClick={() => handleAddAssistedElement(item.kind)}
                    className="inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded border border-[#DCEBDD] bg-[#F5F8F2] text-[11px] font-medium text-[#344B45] hover:border-[#398B78]"
                  >
                    <Plus className="w-3 h-3 text-[#398B78]" />
                    {item.label.replace('+ ', '')}
                  </button>
                ))}
              </div>
            </div>

            {sceneSpec.elements.length > 0 && (
              <div className="max-h-28 overflow-y-auto space-y-1 border-t border-[#EDF4EC] pt-2">
                {sceneSpec.elements.map((el) => (
                  <div
                    key={el.id}
                    className="flex items-center justify-between text-[11px] text-[#52645C] bg-[#F5F8F2] rounded px-2 py-1"
                  >
                    <span className="truncate">{el.label}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setSceneSpec((p) => ({
                          ...p,
                          elements: p.elements.filter((x) => x.id !== el.id),
                        }))
                      }
                      className="text-[#C65346] hover:opacity-80 ml-2"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {/* All Conflict Points Quick Jump Strip */}
          {conflictPoints.length > 0 && (
            <Card className="p-4 border-[#DCEBDD] bg-white">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#344B45]">
                  Mapped Points ({conflictPoints.length})
                </h3>
                <Maximize2 className="w-3.5 h-3.5 text-[#52645C]" />
              </div>
              <div className="max-h-44 overflow-y-auto space-y-1.5">
                {conflictPoints.map((pt) => {
                  const active = selectedPoint?.eventId === pt.eventId;
                  return (
                    <button
                      key={pt.eventId}
                      type="button"
                      onClick={() => handleSelectConflict(pt)}
                      className={`w-full text-left px-2.5 py-2 rounded-lg border text-xs flex items-center justify-between transition-colors ${
                        active
                          ? 'bg-[#EDF4EC] border-[#398B78]'
                          : 'bg-[#F5F8F2] border-[#DCEBDD] hover:border-[#398B78]'
                      }`}
                    >
                      <div>
                        <span className="font-mono font-bold text-[#344B45]">
                          {pt.conflictCode}
                        </span>{' '}
                        <span className="text-[#52645C]">· {pt.conflictType}</span>
                        <div className="text-[10px] text-[#52645C]">
                          {locationMap.get(pt.locationId) || pt.locationId} ·{' '}
                          {pt.timestampSec.toFixed(1)}s
                        </div>
                      </div>
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{
                          backgroundColor:
                            CONFLICT_PRIORITY_META[pt.priorityTier].colorHex,
                        }}
                      />
                    </button>
                  );
                })}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
};
