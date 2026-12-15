import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  FileVideo,
  Info,
  Loader2,
  RefreshCw,
  Upload,
  XCircle,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import {
  buildAutoSafetyReportPayload,
  buildAutoVideoSceneSpec,
  derivePipelineModuleStatuses,
} from '../engine/pipelineOrchestrator';
import { canPerformAction, sanitizeFirestoreId, validateCoordinates, validateVideoFileMeta } from '../engine/validation';
import { fetchDemoSampleVideoFile, roadshadowFetch, uploadVideoWithProgress } from '../lib/apiClient';
import { mapFirebaseError } from '../lib/firebaseError';
import type {
  AnalysisQualityMode,
  CalibrationPointPair,
  CalibrationValidationResult,
  CameraCalibrationConfig,
  ConflictEvent,
  CvAnalysisOptions,
  CvConflictRecord,
  CvDetectionsSummary,
  CvThresholds,
  CvTrackRecord,
  CvVideoMetadata,
  FrameDetection,
  GeminiVideoAnalysis,
  ProcessingJob,
  ProcessingStatus,
  RoadshadowAiVideoSummary,
  TrackedTrajectory,
  TrafficIntervalStat,
  UnusualActivityRecord,
  VideoCoverageSummary,
  VideoRecord,
} from '../types/roadshadow';

export function UploadVideoPage() {
  const {
    currentUser,
    isDemoMode,
    projects,
    locations,
    cameras,
    videos,
    processingJobs,
    settings,
    serverHealth,
    refreshServerHealth,
    selectedProjectId,
    setSelectedProjectId,
    selectedSourceByProject,
    registerUploadedVideoAndResults,
    retryVideoAnalysis,
    saveRoad3DScene,
    createReport,
    refreshWorkspaceFromServer,
    pushToast,
  } = useRoadshadow();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const canUpload = currentUser ? canPerformAction(currentUser.role, 'upload_video') : false;
  const maxUploadMb = Math.min(settings.maxUploadMb, serverHealth.maxUploadMb);

  const urlProjectId = searchParams.get('projectId') || '';
  const urlCameraId = searchParams.get('cameraId') || '';

  const [title, setTitle] = useState('');
  const [projectId, setProjectId] = useState(
    urlProjectId || (selectedProjectId !== 'ALL' ? selectedProjectId : projects[0]?.id || '')
  );
  const [locationId, setLocationId] = useState(locations[0]?.id || '');
  const [cameraId, setCameraId] = useState(urlCameraId || cameras[0]?.id || '');
  const [recordingDate, setRecordingDate] = useState(new Date().toISOString().slice(0, 10));
  const [recordingTime, setRecordingTime] = useState('08:45');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [roadType, setRoadType] = useState('Intersection');
  const [description, setDescription] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  const [validationError, setValidationError] = useState<string | null>(null);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);
  const [analysisQuality, setAnalysisQuality] = useState<AnalysisQualityMode>('balanced');
  const [selectedEngine, setSelectedEngine] = useState<'CV_SERVICE' | 'GEMINI_AI'>('CV_SERVICE');
  const [confThreshold, setConfThreshold] = useState(0.3);
  const [iouThreshold, setIouThreshold] = useState(0.45);
  const [minTrackLength, setMinTrackLength] = useState(10);
  const [sampleStride, setSampleStride] = useState(1);
  const [targetWidth, setTargetWidth] = useState(1280);
  const [includeGeminiSummary, setIncludeGeminiSummary] = useState(true);
  const [calibrationMode, setCalibrationMode] = useState<'uncalibrated' | 'calibrated'>('uncalibrated');
  const [calibrationPoints, setCalibrationPoints] = useState<CalibrationPointPair[]>([]);
  const [calWorldX, setCalWorldX] = useState('0');
  const [calWorldY, setCalWorldY] = useState('0');
  const [calibrationValidation, setCalibrationValidation] = useState<CalibrationValidationResult | null>(null);
  const [validatingCal, setValidatingCal] = useState(false);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const [workflowStatus, setWorkflowStatus] = useState<ProcessingStatus>('Draft');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [activeJob, setActiveJob] = useState<
    (ProcessingJob & {
      resultPayload?: {
        annotatedVideoUrl?: string;
        calibration?: CalibrationValidationResult;
        cvConfig?: CvAnalysisOptions;
        geminiAnalysis?: GeminiVideoAnalysis;
      };
    }) | null
  >(null);
  const [completedVideoId, setCompletedVideoId] = useState<string | null>(null);
  const [errorDetail, setErrorDetail] = useState<string | null>(null);
  const [backendJobs, setBackendJobs] = useState<ProcessingJob[]>([]);
  const [loadingJobs, setLoadingJobs] = useState(false);
  const [sampleLoading, setSampleLoading] = useState(false);
  const [refreshingHealth, setRefreshingHealth] = useState(false);
  const [retryingVideoId, setRetryingVideoId] = useState<string | null>(null);

  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const submittingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Sync projectId with URL param or workspace selection when projects hydrate
  useEffect(() => {
    if (urlProjectId && projects.some((p) => p.id === urlProjectId)) {
      setProjectId(urlProjectId);
      setSelectedProjectId(urlProjectId);
      return;
    }
    if (selectedProjectId !== 'ALL' && projects.some((p) => p.id === selectedProjectId)) {
      setProjectId(selectedProjectId);
      return;
    }
    if (!projectId || !projects.some((p) => p.id === projectId)) {
      if (projects[0]) setProjectId(projects[0].id);
    }
  }, [urlProjectId, selectedProjectId, projects]);

  const filteredLocations = useMemo(
    () => (projectId ? locations.filter((l) => l.projectId === projectId) : locations),
    [locations, projectId]
  );

  // Sync locationId whenever projectId or locations change
  useEffect(() => {
    const pool = filteredLocations.length > 0 ? filteredLocations : locations;
    if (pool.length === 0) return;
    if (!locationId || !pool.some((l) => l.id === locationId)) {
      setLocationId(pool[0].id);
    }
  }, [filteredLocations, locations, locationId]);

  const filteredCameras = useMemo(
    () => (locationId ? cameras.filter((c) => c.locationId === locationId) : cameras),
    [cameras, locationId]
  );

  // Sync cameraId with URL camera param, remembered project camera, or location cameras
  useEffect(() => {
    const pool = filteredCameras.length > 0 ? filteredCameras : cameras;
    if (pool.length === 0) return;

    if (urlCameraId && cameras.some((c) => c.id === urlCameraId)) {
      const targetCam = cameras.find((c) => c.id === urlCameraId);
      if (targetCam) {
        setCameraId(targetCam.id);
        if (targetCam.locationId && targetCam.locationId !== locationId) {
          setLocationId(targetCam.locationId);
        }
        return;
      }
    }

    const remembered = projectId ? selectedSourceByProject[projectId] : undefined;
    if (remembered?.cameraId && pool.some((c) => c.id === remembered.cameraId)) {
      setCameraId(remembered.cameraId);
      return;
    }

    if (!cameraId || !pool.some((c) => c.id === cameraId)) {
      setCameraId(pool[0].id);
    }
  }, [urlCameraId, filteredCameras, cameras, projectId, selectedSourceByProject, locationId, cameraId]);

  // Manage local object URL for real browser video preview
  useEffect(() => {
    if (!file) {
      setPreviewUrl(null);
      return;
    }
    const objUrl = URL.createObjectURL(file);
    setPreviewUrl(objUrl);
    return () => {
      URL.revokeObjectURL(objUrl);
    };
  }, [file]);

  const loadBackendJobs = useCallback(async () => {
    setLoadingJobs(true);
    try {
      const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
      const resp = await roadshadowFetch(`/api/processing/jobs${qs}`, {
        isDemoMode,
        demoRole: currentUser?.role,
      });
      if (resp.ok) {
        const data = (await resp.json()) as { jobs?: ProcessingJob[] };
        setBackendJobs(data.jobs || []);
      }
    } catch {
      // Keep workspace jobs as fallback if server poll fails temporarily
    } finally {
      setLoadingJobs(false);
    }
  }, [projectId, isDemoMode, currentUser?.role]);

  useEffect(() => {
    void loadBackendJobs();
  }, [loadBackendJobs]);

  const mergedJobs = useMemo(() => {
    const map = new Map<string, ProcessingJob>();
    for (const j of processingJobs) {
      if (!projectId || j.projectId === projectId) map.set(j.id, j);
    }
    for (const j of backendJobs) {
      map.set(j.id, j);
    }
    return Array.from(map.values())
      .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
      .slice(0, 8);
  }, [processingJobs, backendJobs, projectId]);

  const handleSelectFile = (selected: File | null) => {
    setValidationError(null);
    setDuplicateWarning(null);
    if (!selected) {
      setFile(null);
      return;
    }
    const check = validateVideoFileMeta(
      selected.name,
      selected.type,
      selected.size,
      maxUploadMb
    );
    if (!check.valid) {
      setValidationError(check.error || 'Invalid video file.');
      setFile(null);
      return;
    }
    const duplicate = videos.find(
      (v) => v.fileName === selected.name && v.fileSizeBytes === selected.size
    );
    if (duplicate) {
      setDuplicateWarning(
        `A video with the same filename and size ("${duplicate.title}") is already recorded in this workspace.`
      );
    }
    setFile(selected);
    if (!title.trim()) {
      setTitle(selected.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' '));
    }
  };

  // Fetches a genuine playable H.264 MP4 sample clip generated by ffmpeg on the backend
  const handleGenerateTestClip = async () => {
    setValidationError(null);
    setSampleLoading(true);
    try {
      const sampleFile = await fetchDemoSampleVideoFile();
      handleSelectFile(sampleFile);
      if (!title.trim()) {
        setTitle('Anand Junction Sample Test Clip');
      }
      pushToast({
        type: 'info',
        title: 'Demo Sample MP4 Attached',
        description: 'Playable H.264 MP4 sample clip attached to verify upload validation, thumbnail extraction, and video preview.',
      });
    } catch (err) {
      setValidationError(err instanceof Error ? err.message : 'Unable to load sample MP4 clip.');
    } finally {
      setSampleLoading(false);
    }
  };

  const isPipelineActive = (status: ProcessingStatus) =>
    status === 'Uploading' ||
    status === 'Uploaded' ||
    status === 'Queued' ||
    status === 'Preparing Video' ||
    status === 'Fast Scan' ||
    status === 'Detailed Analysis' ||
    status === 'Analyzing' ||
    status === 'Processing' ||
    status === 'AI Analysis' ||
    status === 'Saving Results';

  const handleCancel = async () => {
    if (xhrRef.current) {
      xhrRef.current.abort();
      xhrRef.current = null;
    }
    if (activeJob && isPipelineActive(workflowStatus) && workflowStatus !== 'Uploading' && workflowStatus !== 'Uploaded') {
      await roadshadowFetch(`/api/processing/jobs/${activeJob.id}/cancel`, {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
      }).catch(() => {});
    }
    submittingRef.current = false;
    setWorkflowStatus('Cancelled');
    void loadBackendJobs();
    pushToast({ type: 'warning', title: 'Upload / Processing Cancelled' });
  };

  // Keep default engine synced with server health: prefer CV_SERVICE when Python worker is configured/reachable
  useEffect(() => {
    const cvReady = serverHealth.cvWorker?.workerReachable;
    const cvConfigured = serverHealth.cvWorker?.externalWorkerConfigured;
    if (cvReady || cvConfigured) {
      setSelectedEngine('CV_SERVICE');
    } else if (serverHealth.geminiConfigured) {
      setSelectedEngine('GEMINI_AI');
    }
  }, [serverHealth.cvWorker?.workerReachable, serverHealth.cvWorker?.externalWorkerConfigured, serverHealth.geminiConfigured]);

  const handleCalibrationFrameClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (calibrationMode !== 'calibrated') return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Number(Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)).toFixed(4));
    const ny = Number(Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)).toFixed(4));
    const defaults: Array<[number, number]> = [
      [0, 0],
      [7, 0],
      [7, 12],
      [0, 12],
    ];
    const idx = calibrationPoints.length;
    const wx = idx < defaults.length && calWorldX === '0' && calWorldY === '0' ? defaults[idx][0] : Number(calWorldX) || 0;
    const wy = idx < defaults.length && calWorldX === '0' && calWorldY === '0' ? defaults[idx][1] : Number(calWorldY) || 0;
    setCalibrationPoints((prev) => [
      ...prev.slice(0, 11),
      { image_xy: [nx, ny], world_xy_m: [wx, wy] },
    ]);
    setCalibrationValidation(null);
  };

  const handleValidateCalibration = async () => {
    setValidatingCal(true);
    try {
      const vid = previewVideoRef.current;
      const frameW = vid?.videoWidth || 1280;
      const frameH = vid?.videoHeight || 720;
      const payload: CameraCalibrationConfig = {
        mode: calibrationMode,
        normalized_image_coords: true,
        point_pairs: calibrationPoints,
      };
      const resp = await roadshadowFetch('/api/calibration/validate', {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          frame_width: frameW,
          frame_height: frameH,
          calibration: payload,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || 'Calibration validation failed.');
      }
      setCalibrationValidation(data as CalibrationValidationResult);
      pushToast({
        type: data.valid ? 'success' : 'warning',
        title: data.valid ? 'Ground-Plane Calibration Valid' : 'Calibration Incomplete / Fallback',
        description: data.message,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Calibration Validation Error',
        description: err instanceof Error ? err.message : 'Unable to reach CV worker.',
      });
    } finally {
      setValidatingCal(false);
    }
  };

  const startUploadAndProcess = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (submittingRef.current) return; // Prevent accidental double upload clicks
    setValidationError(null);
    setErrorDetail(null);

    if (!canUpload || !currentUser) {
      setValidationError('Your current role (VIEWER) cannot upload videos or launch processing jobs.');
      return;
    }
    if (!title.trim() || title.trim().length < 2) {
      setValidationError('Enter a descriptive video title (at least 2 characters).');
      return;
    }
    const effectiveProjectId = projectId || projects[0]?.id;
    const effectiveLocationId = locationId || filteredLocations[0]?.id || locations[0]?.id;
    const effectiveCameraId = cameraId || filteredCameras[0]?.id || cameras[0]?.id;

    if (!effectiveProjectId || !effectiveLocationId || !effectiveCameraId) {
      setValidationError('Create at least one Project, Location, and Camera before uploading footage.');
      return;
    }
    if (!isDemoMode && !projects.some((p) => p.id === effectiveProjectId)) {
      setValidationError('Select an existing Project owned by your account before uploading.');
      return;
    }
    if (!file) {
      setValidationError('Select a valid MP4, MOV, WebM, or AVI video file before uploading.');
      return;
    }
    if (latitude.trim() || longitude.trim()) {
      const coordCheck = validateCoordinates(Number(latitude), Number(longitude));
      if (!coordCheck.valid) {
        setValidationError(coordCheck.error || 'Invalid GPS coordinates.');
        return;
      }
    }

    submittingRef.current = true;
    setWorkflowStatus('Uploading');
    setUploadProgress(0);

    let videoId = sanitizeFirestoreId(`vid_${Date.now()}`);

    try {
      // 1. Local upload into ROADSHADOW_DATA/videos/temporary -> ffprobe check -> permanent ROADSHADOW_DATA/videos/originals/
      const uploadResponse = await uploadVideoWithProgress(file, {
        isDemoMode,
        demoRole: currentUser.role,
        onProgress: setUploadProgress,
        onXhr: (xhr) => {
          xhrRef.current = xhr;
        },
      });
      if (uploadResponse.suggestedVideoId) {
        videoId = sanitizeFirestoreId(uploadResponse.suggestedVideoId);
      }

      if (uploadResponse.duplicateOf) {
        setDuplicateWarning(
          `Identical SHA-256 content already saved as "${uploadResponse.duplicateOf.title}" (${uploadResponse.duplicateOf.fileName}). Saved under a unique ID without overwriting existing files.`
        );
      }

      setWorkflowStatus('Uploaded');
      setUploadProgress(100);

      // Persist initial Uploaded video record into local SQLite immediately so restarts retain it
      const preSavedNow = new Date().toISOString();
      const initialVideoRecord: VideoRecord = {
        id: videoId,
        projectId: effectiveProjectId,
        locationId: effectiveLocationId,
        cameraId: effectiveCameraId,
        ownerId: currentUser.uid,
        title: title.trim(),
        fileName: file.name,
        storedFileName: uploadResponse.storedFileName,
        sha256: uploadResponse.sha256,
        storagePath: uploadResponse.storagePath,
        mimeType: uploadResponse.mimeType,
        fileSizeBytes: uploadResponse.fileSizeBytes,
        fileUrl: uploadResponse.fileUrl,
        posterUrl: uploadResponse.posterUrl || undefined,
        recordingDate,
        recordingTime,
        ...(latitude.trim() ? { latitude: Number(latitude) } : {}),
        ...(longitude.trim() ? { longitude: Number(longitude) } : {}),
        roadType,
        description: description.trim(),
        durationSec: uploadResponse.durationSec || 0,
        width: uploadResponse.width ?? undefined,
        height: uploadResponse.height ?? undefined,
        fps: uploadResponse.fps ?? undefined,
        status: 'Queued',
        isDemonstration: false,
        createdAt: preSavedNow,
        updatedAt: preSavedNow,
      };
      await registerUploadedVideoAndResults({
        video: initialVideoRecord,
        job: {
          id: '',
          videoId,
          projectId: effectiveProjectId,
          ownerId: currentUser.uid,
          status: 'Queued',
          progress: 5,
          stageMessage: 'Saved permanently to local disk; queueing for analysis...',
          analysisQuality,
          engineMode: selectedEngine,
          modelVersion: selectedEngine === 'CV_SERVICE' ? 'YOLOv8 + ByteTrack' : 'Gemini',
          analyzedFrames: 0,
          processingTimeMs: 0,
          detectedObjectCount: 0,
          trackingCount: 0,
          conflictCount: 0,
          warnings: [],
          createdAt: preSavedNow,
          updatedAt: preSavedNow,
        },
        events: [],
      });

      // 2. Enqueue server-side sequential CV or Gemini processing job
      const occurredAtIso = new Date(`${recordingDate}T${recordingTime || '09:00'}:00`).toISOString();
      const calibrationPayload: CameraCalibrationConfig =
        calibrationMode === 'calibrated'
          ? {
              mode: 'calibrated',
              normalized_image_coords: true,
              point_pairs: calibrationPoints,
            }
          : { mode: 'uncalibrated', normalized_image_coords: true, point_pairs: [] };

      setWorkflowStatus('Queued');
      const jobResp = await roadshadowFetch('/api/processing/jobs', {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser.role,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoId,
          projectId: effectiveProjectId,
          locationId: effectiveLocationId,
          fileUrl: uploadResponse.fileUrl,
          durationSec: uploadResponse.durationSec || 10,
          occurredAtIso,
          analysisQuality,
          engineMode: selectedEngine,
          cvConfig:
            selectedEngine === 'CV_SERVICE'
              ? {
                  confThreshold,
                  iouThreshold,
                  minTrackLength,
                  sampleStride,
                  targetWidth,
                  drawTrajectories: true,
                }
              : undefined,
          calibration: selectedEngine === 'CV_SERVICE' ? calibrationPayload : undefined,
          includeGeminiSummary,
        }),
      });

      if (!jobResp.ok) {
        const errBody = await jobResp.json().catch(() => ({}));
        throw new Error(errBody.error || 'Failed to enqueue processing job.');
      }

      const { job: initialJob } = (await jobResp.json()) as { job: ProcessingJob };
      setActiveJob(initialJob);

      // 3. Poll real backend CV / Gemini job status until terminal state
      let currentJob: ProcessingJob & {
        resultPayload?: {
          annotatedVideoUrl?: string;
          calibration?: CalibrationValidationResult;
          cvConfig?: CvAnalysisOptions;
          videoMetadata?: CvVideoMetadata;
          geminiAnalysis?: GeminiVideoAnalysis;
          detectionsSummary?: CvDetectionsSummary;
          tracks?: CvTrackRecord[];
          conflicts?: CvConflictRecord[];
          unusualActivities?: UnusualActivityRecord[];
          trafficIntervals?: TrafficIntervalStat[];
          coverage?: VideoCoverageSummary;
          aiSummary?: RoadshadowAiVideoSummary;
          thresholds?: CvThresholds;
          detections: FrameDetection[];
          trajectories: TrackedTrajectory[];
          events: ConflictEvent[];
        };
      } = initialJob;

      while (
        currentJob.status === 'Queued' ||
        currentJob.status === 'Preparing Video' ||
        currentJob.status === 'Fast Scan' ||
        currentJob.status === 'Detailed Analysis' ||
        currentJob.status === 'Analyzing' ||
        currentJob.status === 'Processing' ||
        currentJob.status === 'AI Analysis' ||
        currentJob.status === 'Saving Results'
      ) {
        await new Promise((r) => setTimeout(r, 700));
        const pollResp = await roadshadowFetch(`/api/processing/jobs/${initialJob.id}`, {
          isDemoMode,
          demoRole: currentUser.role,
        });
        if (!pollResp.ok) throw new Error('Lost connection while polling processing job.');
        const pollJson = await pollResp.json();
        currentJob = pollJson.job;
        setActiveJob(currentJob);
        setWorkflowStatus(currentJob.status);
      }

      if (currentJob.status === 'Cancelled') {
        setWorkflowStatus('Cancelled');
        submittingRef.current = false;
        void loadBackendJobs();
        return;
      }

      const analysisSucceeded = currentJob.status === 'Completed';
      const nowIso = new Date().toISOString();
      const failureMsg =
        currentJob.errorMessage ||
        'Gemini AI video analysis could not complete. Uploaded video has been saved safely for playback and later retry.';
      const rp = currentJob.resultPayload;

      if (analysisSucceeded) {
        setWorkflowStatus('Saving Results');
      }

      // Always persist the uploaded video record to the project (even if AI analysis failed)
      const newVideo: VideoRecord = {
        id: videoId,
        projectId: effectiveProjectId,
        locationId: effectiveLocationId,
        cameraId: effectiveCameraId,
        ownerId: currentUser.uid,
        title: title.trim(),
        fileName: file.name,
        mimeType: uploadResponse.mimeType,
        fileSizeBytes: uploadResponse.fileSizeBytes,
        fileUrl: uploadResponse.fileUrl,
        storedFileName: uploadResponse.storedFileName,
        sha256: uploadResponse.sha256,
        storagePath: uploadResponse.storagePath,
        annotatedVideoUrl: analysisSucceeded ? rp?.annotatedVideoUrl : undefined,
        posterUrl: uploadResponse.posterUrl || undefined,
        recordingDate,
        recordingTime,
        ...(latitude.trim() ? { latitude: Number(latitude) } : {}),
        ...(longitude.trim() ? { longitude: Number(longitude) } : {}),
        roadType,
        description: description.trim(),
        durationSec: rp?.videoMetadata?.duration || uploadResponse.durationSec || 0,
        width: rp?.videoMetadata?.width ?? uploadResponse.width ?? undefined,
        height: rp?.videoMetadata?.height ?? uploadResponse.height ?? undefined,
        fps: rp?.videoMetadata?.fps ?? uploadResponse.fps ?? undefined,
        status: analysisSucceeded ? 'Completed' : 'Failed',
        errorMessage: analysisSucceeded ? undefined : failureMsg,
        isDemonstration: false,
        calibration: analysisSucceeded ? rp?.calibration : undefined,
        cvConfig: analysisSucceeded ? rp?.cvConfig : undefined,
        geminiAnalysis: analysisSucceeded ? rp?.geminiAnalysis : undefined,
        detectionsSummary: analysisSucceeded ? rp?.detectionsSummary : undefined,
        tracks: analysisSucceeded ? rp?.tracks || [] : [],
        conflicts: analysisSucceeded ? rp?.conflicts || [] : [],
        unusualActivities: analysisSucceeded ? rp?.unusualActivities || [] : [],
        trafficIntervals: analysisSucceeded ? rp?.trafficIntervals || [] : [],
        coverage: analysisSucceeded ? rp?.coverage : undefined,
        aiSummary: analysisSucceeded ? rp?.aiSummary : undefined,
        thresholds: analysisSucceeded ? rp?.thresholds : undefined,
        detections: analysisSucceeded ? rp?.detections || [] : [],
        trajectories: analysisSucceeded ? rp?.trajectories || [] : [],
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const detectedEvents = analysisSucceeded ? rp?.events || [] : [];

      await registerUploadedVideoAndResults({
        video: newVideo,
        job: currentJob,
        events: detectedEvents,
        mode: 'update',
      });

      setSelectedProjectId(effectiveProjectId);
      setCompletedVideoId(videoId);
      void loadBackendJobs();

      if (analysisSucceeded) {
        setWorkflowStatus('Completed');

        // Ensure 3D scene & automated safety report are hydrated in client state immediately
        if (isDemoMode) {
          try {
            const autoScene = buildAutoVideoSceneSpec({
              projectId: effectiveProjectId,
              ownerId: currentUser.uid,
              locationId: effectiveLocationId,
              video: newVideo,
            });
            await saveRoad3DScene(autoScene);
            const { reportRecord } = buildAutoSafetyReportPayload({
              reportId: `rep_auto_${videoId}`,
              projectId: effectiveProjectId,
              ownerId: currentUser.uid,
              video: newVideo,
              job: currentJob,
              events: detectedEvents,
              locations,
              tracks: rp?.tracks || [],
              detectionsSummary: rp?.detectionsSummary,
              calibration: rp?.calibration,
              aiSummary: rp?.aiSummary,
              sceneSpec: autoScene,
            });
            await createReport({
              projectId: reportRecord.projectId,
              title: reportRecord.title,
              reportType: reportRecord.reportType,
              dateRangeStart: reportRecord.dateRangeStart,
              dateRangeEnd: reportRecord.dateRangeEnd,
              summary: reportRecord.summary,
              aiExecutiveSummary: reportRecord.aiExecutiveSummary,
              includedLocationIds: reportRecord.includedLocationIds,
              metricsSnapshot: reportRecord.metricsSnapshot,
            });
          } catch {
            // Non-blocking fallback
          }
        } else {
          void refreshWorkspaceFromServer();
        }

        const trackCount = rp?.tracks?.length ?? 0;
        const timelineCount = rp?.geminiAnalysis?.events?.length ?? 0;
        pushToast({
          type: 'success',
          title:
            currentJob.engineMode === 'CV_SERVICE'
              ? 'ROADSHOW 3.0 Unified Analysis Complete'
              : 'Gemini AI Video Analysis Completed',
          description:
            currentJob.engineMode === 'CV_SERVICE'
              ? `${trackCount} tracked road user(s), ${detectedEvents.length} conflict(s), 3D scene & auto-report generated.`
              : `${timelineCount} timeline observation(s) and ${detectedEvents.length} safety event(s) saved.`,
        });
        window.setTimeout(() => {
          navigate(`/video-analysis/${videoId}`);
        }, 900);
      } else {
        setWorkflowStatus('Failed');
        setErrorDetail(failureMsg);
        pushToast({
          type: 'warning',
          title: 'Video Saved — AI Analysis Failed',
          description: failureMsg,
        });
      }
    } catch (err) {
      const mappedErr = mapFirebaseError(err);
      const msg = mappedErr.message || 'Upload or processing failed.';
      if (msg !== 'Upload cancelled by user.') {
        setWorkflowStatus('Failed');
        setErrorDetail(msg);
        void loadBackendJobs();
        pushToast({ type: 'error', title: 'Upload / Processing Failed', description: msg });
      }
    } finally {
      submittingRef.current = false;
    }
  };

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[#344B45]">Video Upload &amp; Processing Centre</h1>
          <p className="text-sm text-[#52645C] mt-1">
            Upload MP4, MOV, or WebM traffic footage to a selected project for trajectory tracking and near-miss extraction.
          </p>
        </div>
        <button
          type="button"
          onClick={() => navigate('/projects')}
          className="px-3.5 py-2 bg-[#FFFFFF] hover:bg-[#EDF4EC] border border-[#DCE5DC] rounded-md text-xs font-medium text-[#344B45] whitespace-nowrap shrink-0 transition-colors"
        >
          Manage Projects
        </button>
      </div>

      {/* Honest Live CV Worker & Gemini AI Engine Status Notice */}
      <div
        data-testid="cv-engine-status-banner"
        className={`p-4 rounded-lg bg-[#FFFFFF] border flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
          serverHealth.cvWorker?.workerReachable || serverHealth.cvAdapter.status === 'available'
            ? 'border-[#398B78]/40'
            : 'border-[#E9B94D]/40'
        }`}
      >
        <div className="flex items-start gap-3">
          <Info
            className={`w-5 h-5 mt-0.5 shrink-0 ${
              serverHealth.cvWorker?.workerReachable || serverHealth.cvAdapter.status === 'available'
                ? 'text-[#398B78]'
                : 'text-[#7A5810]'
            }`}
          />
          <div className="text-xs text-[#52645C] leading-relaxed space-y-1">
            <p className="text-sm font-medium text-[#344B45]">
              Computer Vision Engine (YOLOv8 + ByteTrack):{' '}
              {serverHealth.cvWorker?.workerReachable
                ? `Connected (${serverHealth.cvWorker.modelVersion || 'YOLOv8'} · ${serverHealth.cvWorker.device || 'cpu'}${
                    serverHealth.cvWorker.latencyMs !== null && serverHealth.cvWorker.latencyMs !== undefined
                      ? `, ${serverHealth.cvWorker.latencyMs} ms`
                      : ''
                  })`
                : serverHealth.cvWorker?.externalWorkerConfigured
                  ? 'Configured but Offline / Unreachable'
                  : 'Not Configured'}
            </p>
            <p>
              {serverHealth.cvWorker?.message || serverHealth.cvAdapter.message}{' '}
              Gemini Explanation Layer:{' '}
              <strong className="text-[#344B45]">
                {serverHealth.geminiConfigured ? 'Ready' : 'Not configured (CV works standalone)'}
              </strong>
              . Permitted formats: <strong className="text-[#344B45]">MP4, MOV, WebM</strong> · Max{' '}
              <strong className="text-[#344B45] font-mono tabular-nums">{maxUploadMb} MB</strong>.
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={refreshingHealth}
          onClick={async () => {
            setRefreshingHealth(true);
            try {
              await refreshServerHealth(true);
            } finally {
              setRefreshingHealth(false);
            }
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#EDF4EC] hover:bg-[#E5D4B9] border border-[#D6CBB8] rounded-md text-xs text-[#263B52] whitespace-nowrap shrink-0 self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshingHealth ? 'animate-spin' : ''}`} />
          Check Worker Status
        </button>
      </div>

      {!canUpload && (
        <div role="alert" className="p-4 rounded-lg bg-[#D97868]/10 border border-[#D97868]/40 text-sm text-[#344B45]">
          Your current role (<span className="font-mono">{currentUser?.role}</span>) is read-only. Switch to an Analyst or Administrator account to upload and process traffic footage.
        </div>
      )}

      <form
        onSubmit={startUploadAndProcess}
        className="w-full min-w-0 grid grid-cols-1 lg:grid-cols-[minmax(0,55fr)_minmax(0,45fr)] gap-6 items-start"
      >
        {/* Left Metadata Form (55% on desktop) */}
        <div className="w-full min-w-0 bg-[#FFFFFF] border border-[#D6CBB8] rounded-[22px] p-5 sm:p-6 space-y-4">
          <h2 className="text-base font-semibold text-[#344B45]">Footage Metadata</h2>

          <div>
            <label htmlFor="vid-title" className="block text-xs font-medium text-[#52645C] mb-1.5">
              Video Title *
            </label>
            <input
              id="vid-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Town Hall Junction — Morning Peak 09:00 AM"
              className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45] focus:outline-none focus:ring-2 focus:ring-[#344B45]/20"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="vid-project" className="block text-xs font-medium text-[#52645C] mb-1.5">
                Project *
              </label>
              <select
                id="vid-project"
                value={projectId}
                onChange={(e) => {
                  const nextProj = e.target.value;
                  setProjectId(nextProj);
                  setSelectedProjectId(nextProj);
                  const firstLoc = locations.find((l) => l.projectId === nextProj);
                  if (firstLoc) setLocationId(firstLoc.id);
                }}
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45] focus:outline-none focus:ring-2 focus:ring-[#344B45]/20"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="vid-location" className="block text-xs font-medium text-[#52645C] mb-1.5">
                Road Location *
              </label>
              <select
                id="vid-location"
                value={locationId}
                onChange={(e) => {
                  setLocationId(e.target.value);
                  const firstCam = cameras.find((c) => c.locationId === e.target.value);
                  if (firstCam) setCameraId(firstCam.id);
                }}
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45] focus:outline-none focus:ring-2 focus:ring-[#344B45]/20"
              >
                {(filteredLocations.length > 0 ? filteredLocations : locations).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="vid-camera" className="block text-xs font-medium text-[#52645C] mb-1.5">
                Camera *
              </label>
              <select
                id="vid-camera"
                value={cameraId}
                onChange={(e) => setCameraId(e.target.value)}
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45] focus:outline-none focus:ring-2 focus:ring-[#344B45]/20"
              >
                {(filteredCameras.length > 0 ? filteredCameras : cameras).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="vid-roadtype" className="block text-xs font-medium text-[#52645C] mb-1.5">
                Road Type
              </label>
              <select
                id="vid-roadtype"
                value={roadType}
                onChange={(e) => setRoadType(e.target.value)}
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45] focus:outline-none focus:ring-2 focus:ring-[#344B45]/20"
              >
                {[
                  'Intersection',
                  'Highway',
                  'School zone',
                  'Hospital zone',
                  'Commercial road',
                  'Residential road',
                  'Pedestrian crossing',
                  'Other',
                ].map((rt) => (
                  <option key={rt} value={rt}>
                    {rt}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="vid-date" className="block text-xs font-medium text-[#52645C] mb-1.5">
                Recording Date *
              </label>
              <input
                id="vid-date"
                type="date"
                value={recordingDate}
                onChange={(e) => setRecordingDate(e.target.value)}
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45] font-mono focus:outline-none focus:ring-2 focus:ring-[#344B45]/20"
              />
            </div>

            <div>
              <label htmlFor="vid-time" className="block text-xs font-medium text-[#52645C] mb-1.5">
                Recording Time *
              </label>
              <input
                id="vid-time"
                type="time"
                value={recordingTime}
                onChange={(e) => setRecordingTime(e.target.value)}
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45] font-mono focus:outline-none focus:ring-2 focus:ring-[#344B45]/20"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="vid-lat" className="block text-xs font-medium text-[#52645C] mb-1.5">
                Optional GPS Latitude
              </label>
              <input
                id="vid-lat"
                type="text"
                value={latitude}
                onChange={(e) => setLatitude(e.target.value)}
                placeholder="e.g. 22.5645"
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45] font-mono focus:outline-none focus:ring-2 focus:ring-[#344B45]/20"
              />
            </div>
            <div>
              <label htmlFor="vid-lng" className="block text-xs font-medium text-[#52645C] mb-1.5">
                Optional GPS Longitude
              </label>
              <input
                id="vid-lng"
                type="text"
                value={longitude}
                onChange={(e) => setLongitude(e.target.value)}
                placeholder="e.g. 72.9289"
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45] font-mono focus:outline-none focus:ring-2 focus:ring-[#344B45]/20"
              />
            </div>
          </div>

          <div>
            <label htmlFor="vid-desc" className="block text-xs font-medium text-[#52645C] mb-1.5">
              Field Notes &amp; Conditions
            </label>
            <textarea
              id="vid-desc"
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Weather, lighting, traffic police presence, or special road work conditions..."
              className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45] focus:outline-none focus:ring-2 focus:ring-[#344B45]/20"
            />
          </div>
        </div>

        {/* Right File Dropzone, Preview & Live Processing Status (45% on desktop) */}
        <div className="w-full min-w-0 space-y-4">
          <div className="w-full min-w-0 bg-[#FFFFFF] border border-[#D6CBB8] rounded-[22px] p-5 sm:p-6 space-y-4">
            <h2 className="text-base font-semibold text-[#344B45]">Video File &amp; Preview</h2>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                const dropped = e.dataTransfer.files?.[0] ?? null;
                handleSelectFile(dropped);
              }}
              className={`border-2 border-dashed rounded-lg p-6 text-center transition-colors ${
                dragActive
                  ? 'border-[#344B45] bg-[#F28C38]/10'
                  : 'border-[#DCE5DC] bg-[#EDF4EC]'
              }`}
            >
              <FileVideo className="w-8 h-8 text-[#398B78] mx-auto" />
              <p className="text-sm font-medium text-[#344B45] mt-3">
                Drag and drop traffic video here
              </p>
              <p className="text-xs text-[#52645C] mt-1">
                MP4, MOV, or WebM up to {maxUploadMb} MB
              </p>

              <input
                ref={fileInputRef}
                type="file"
                accept=".mp4,.mov,.webm,.avi,video/mp4,video/quicktime,video/webm,video/x-msvideo"
                onChange={(e) => handleSelectFile(e.target.files?.[0] ?? null)}
                className="sr-only"
                id="video-file-input"
              />
              <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3.5 py-1.5 bg-[#FFFFFF] hover:bg-[#EDF4EC] border border-[#DCE5DC] rounded-full text-xs font-medium text-[#344B45] transition-colors whitespace-nowrap"
                >
                  Browse Files
                </button>
                <button
                  type="button"
                  disabled={sampleLoading}
                  onClick={() => void handleGenerateTestClip()}
                  className="px-3.5 py-1.5 bg-[#F5F8F2] hover:bg-[#FFFFFF] disabled:opacity-50 border border-[#344B45]/40 rounded-md text-xs font-medium text-[#398B78] transition-colors whitespace-nowrap"
                >
                  {sampleLoading ? 'Loading Sample MP4...' : 'Attach Demo Sample Clip (.mp4)'}
                </button>
              </div>
            </div>

            {file && (
              <div className="space-y-3">
                <div className="p-3 rounded-md bg-[#EDF4EC] border border-[#DCE5DC] flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#344B45] truncate">{file.name}</p>
                    <p className="text-[11px] font-mono tabular-nums text-[#52645C]">
                      {(file.size / (1024 * 1024)).toFixed(2)} MB · {file.type}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFile(null);
                      setDuplicateWarning(null);
                    }}
                    className="text-xs text-[#52645C] hover:text-[#D97868] whitespace-nowrap"
                  >
                    Remove
                  </button>
                </div>

                {previewUrl && (
                  <div className="space-y-2">
                    <div
                      onClick={handleCalibrationFrameClick}
                      className={`relative rounded-md overflow-hidden border border-[#DCE5DC] bg-[#F5F8F2] ${
                        calibrationMode === 'calibrated' ? 'cursor-crosshair ring-1 ring-[#398B78]/60' : ''
                      }`}
                    >
                      <video
                        ref={previewVideoRef}
                        src={previewUrl}
                        controls={calibrationMode !== 'calibrated'}
                        muted
                        playsInline
                        className="w-full max-h-48 object-contain"
                        data-testid="upload-video-preview"
                      />
                      {calibrationMode === 'calibrated' &&
                        calibrationPoints.map((pt, idx) => (
                          <div
                            key={idx}
                            style={{
                              left: `${pt.image_xy[0] * 100}%`,
                              top: `${pt.image_xy[1] * 100}%`,
                            }}
                            className="absolute -translate-x-1/2 -translate-y-1/2 w-5 h-5 rounded-full bg-[#F28C38] border-2 border-white text-[10px] font-mono font-bold text-white flex items-center justify-center pointer-events-none shadow"
                          >
                            {idx + 1}
                          </div>
                        ))}
                    </div>
                    {calibrationMode === 'calibrated' && (
                      <p className="text-[11px] text-[#398B78]">
                        Click 4+ points on the road surface in the preview frame above to place calibration anchors ({calibrationPoints.length} placed).
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            {duplicateWarning && (
              <div role="status" className="p-3 rounded-md bg-[#E9B94D]/10 border border-[#E9B94D]/40 text-xs text-[#344B45]">
                {duplicateWarning}
              </div>
            )}

            {validationError && (
              <div role="alert" className="p-3 rounded-md bg-[#D97868]/10 border border-[#D97868]/40 flex items-start gap-2 text-xs text-[#344B45]">
                <AlertCircle className="w-4 h-4 text-[#D97868] shrink-0 mt-0.5" />
                <span>{validationError}</span>
              </div>
            )}

            {/* Analysis Engine Selector */}
            <div className="space-y-2 pt-1 border-t border-[#DCE5DC]" data-testid="analysis-engine-selector">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#52645C]">Analysis Engine</span>
                <span className="text-[11px] font-mono text-[#398B78]">
                  {selectedEngine === 'CV_SERVICE' ? 'YOLOv8 + ByteTrack + TTC/PET' : 'Gemini Multimodal'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={isPipelineActive(workflowStatus)}
                  onClick={() => setSelectedEngine('CV_SERVICE')}
                  className={`px-3 py-2 rounded-md border text-xs font-medium text-left transition-colors disabled:opacity-50 ${
                    selectedEngine === 'CV_SERVICE'
                      ? 'bg-[#F28C38]/20 border-[#344B45] text-[#344B45]'
                      : 'bg-[#EDF4EC] border-[#DCE5DC] text-[#52645C]'
                  }`}
                >
                  <div>CV Engine (YOLOv8 + ByteTrack)</div>
                  <div className="text-[10px] opacity-80 mt-0.5">
                    {serverHealth.cvWorker?.workerReachable ? 'Worker online' : 'Requires cv_worker'}
                  </div>
                </button>
                <button
                  type="button"
                  disabled={isPipelineActive(workflowStatus)}
                  onClick={() => setSelectedEngine('GEMINI_AI')}
                  className={`px-3 py-2 rounded-md border text-xs font-medium text-left transition-colors disabled:opacity-50 ${
                    selectedEngine === 'GEMINI_AI'
                      ? 'bg-[#F28C38]/20 border-[#344B45] text-[#344B45]'
                      : 'bg-[#EDF4EC] border-[#DCE5DC] text-[#52645C]'
                  }`}
                >
                  <div>Gemini Multimodal</div>
                  <div className="text-[10px] opacity-80 mt-0.5">
                    {serverHealth.geminiConfigured ? 'Key configured' : 'Requires GEMINI_API_KEY'}
                  </div>
                </button>
              </div>
            </div>

            {selectedEngine === 'CV_SERVICE' && (
              <div className="p-3 rounded-md bg-[#EDF4EC] border border-[#DCE5DC] space-y-3 text-xs">
                <p className="font-semibold text-[#344B45]">YOLOv8 &amp; ByteTrack Parameters</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label htmlFor="cv-conf" className="block text-[11px] text-[#52645C] mb-1">
                      Confidence ({confThreshold.toFixed(2)})
                    </label>
                    <input
                      id="cv-conf"
                      type="range"
                      min={0.15}
                      max={0.75}
                      step={0.05}
                      value={confThreshold}
                      onChange={(e) => setConfThreshold(Number(e.target.value))}
                      className="w-full accent-[#F28C38]"
                    />
                  </div>
                  <div>
                    <label htmlFor="cv-iou" className="block text-[11px] text-[#52645C] mb-1">
                      IoU ({iouThreshold.toFixed(2)})
                    </label>
                    <input
                      id="cv-iou"
                      type="range"
                      min={0.2}
                      max={0.75}
                      step={0.05}
                      value={iouThreshold}
                      onChange={(e) => setIouThreshold(Number(e.target.value))}
                      className="w-full accent-[#F28C38]"
                    />
                  </div>
                  <div>
                    <label htmlFor="cv-mintrack" className="block text-[11px] text-[#52645C] mb-1">
                      Min Track Frames
                    </label>
                    <input
                      id="cv-mintrack"
                      type="number"
                      min={2}
                      max={60}
                      value={minTrackLength}
                      onChange={(e) => setMinTrackLength(Math.max(2, Number(e.target.value) || 10))}
                      className="w-full bg-[#FFFFFF] border border-[#DCE5DC] rounded px-2 py-1 font-mono text-[#344B45]"
                    />
                  </div>
                  <div>
                    <label htmlFor="cv-stride" className="block text-[11px] text-[#52645C] mb-1">
                      Frame Stride &amp; Width
                    </label>
                    <div className="flex gap-1.5">
                      <select
                        value={sampleStride}
                        onChange={(e) => setSampleStride(Number(e.target.value))}
                        className="w-1/2 bg-[#FFFFFF] border border-[#DCE5DC] rounded px-1.5 py-1 font-mono text-[#344B45]"
                      >
                        <option value={1}>1x (All)</option>
                        <option value={2}>2x</option>
                        <option value={3}>3x</option>
                      </select>
                      <select
                        value={targetWidth}
                        onChange={(e) => setTargetWidth(Number(e.target.value))}
                        className="w-1/2 bg-[#FFFFFF] border border-[#DCE5DC] rounded px-1.5 py-1 font-mono text-[#344B45]"
                      >
                        <option value={640}>640px</option>
                        <option value={960}>960px</option>
                        <option value={1280}>1280px</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Camera Calibration Mode A / Mode B */}
                <div className="pt-2 border-t border-[#DCE5DC] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#344B45]">
                      Camera Calibration Mode
                    </span>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => setCalibrationMode('uncalibrated')}
                        className={`px-2 py-0.5 rounded text-[11px] border ${
                          calibrationMode === 'uncalibrated'
                            ? 'bg-[#F28C38]/20 border-[#344B45] text-[#344B45]'
                            : 'bg-[#FFFFFF] border-[#DCE5DC] text-[#52645C]'
                        }`}
                      >
                        Mode A: Uncalibrated (px)
                      </button>
                      <button
                        type="button"
                        onClick={() => setCalibrationMode('calibrated')}
                        className={`px-2 py-0.5 rounded text-[11px] border ${
                          calibrationMode === 'calibrated'
                            ? 'bg-[#F28C38]/20 border-[#344B45] text-[#344B45]'
                            : 'bg-[#FFFFFF] border-[#DCE5DC] text-[#52645C]'
                        }`}
                      >
                        Mode B: Calibrated (m)
                      </button>
                    </div>
                  </div>

                  {calibrationMode === 'calibrated' && (
                    <div className="p-2.5 rounded bg-[#F5F8F2] border border-[#DCE5DC] space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#52645C]">
                        <span>Next Point Ground Coords (m):</span>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            step="0.5"
                            value={calWorldX}
                            onChange={(e) => setCalWorldX(e.target.value)}
                            aria-label="Calibration world X meters"
                            className="w-16 bg-[#FFFFFF] border border-[#DCE5DC] rounded px-1.5 py-0.5 font-mono text-[#344B45]"
                            placeholder="X (m)"
                          />
                          <input
                            type="number"
                            step="0.5"
                            value={calWorldY}
                            onChange={(e) => setCalWorldY(e.target.value)}
                            aria-label="Calibration world Y meters"
                            className="w-16 bg-[#FFFFFF] border border-[#DCE5DC] rounded px-1.5 py-0.5 font-mono text-[#344B45]"
                            placeholder="Y (m)"
                          />
                        </div>
                      </div>
                      {calibrationPoints.length > 0 && (
                        <div className="space-y-1 max-h-24 overflow-y-auto text-[10px] font-mono">
                          {calibrationPoints.map((pt, idx) => (
                            <div key={idx} className="flex items-center justify-between gap-2 text-[#52645C]">
                              <span>
                                P{idx + 1}: img({pt.image_xy[0].toFixed(2)}, {pt.image_xy[1].toFixed(2)}) →
                              </span>
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  step="0.5"
                                  value={pt.world_xy_m[0]}
                                  onChange={(e) => {
                                    const v = Number(e.target.value) || 0;
                                    setCalibrationPoints((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, world_xy_m: [v, item.world_xy_m[1]] } : item
                                      )
                                    );
                                    setCalibrationValidation(null);
                                  }}
                                  className="w-14 bg-[#FFFFFF] border border-[#DCE5DC] rounded px-1 py-0.5 text-[#344B45]"
                                />
                                <input
                                  type="number"
                                  step="0.5"
                                  value={pt.world_xy_m[1]}
                                  onChange={(e) => {
                                    const v = Number(e.target.value) || 0;
                                    setCalibrationPoints((prev) =>
                                      prev.map((item, i) =>
                                        i === idx ? { ...item, world_xy_m: [item.world_xy_m[0], v] } : item
                                      )
                                    );
                                    setCalibrationValidation(null);
                                  }}
                                  className="w-14 bg-[#FFFFFF] border border-[#DCE5DC] rounded px-1 py-0.5 text-[#344B45]"
                                />
                                <span>m</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => {
                            setCalibrationPoints([]);
                            setCalibrationValidation(null);
                          }}
                          className="text-[11px] text-[#52645C] hover:text-[#D97868]"
                        >
                          Clear Points
                        </button>
                        <button
                          type="button"
                          disabled={validatingCal || calibrationPoints.length < 4}
                          onClick={() => void handleValidateCalibration()}
                          className="px-2.5 py-1 bg-[#FFFFFF] hover:bg-[#EDF4EC] disabled:opacity-40 border border-[#344B45]/50 rounded-full text-[11px] text-[#344B45] font-medium"
                        >
                          {validatingCal ? 'Validating...' : 'Validate Homography'}
                        </button>
                      </div>
                      {calibrationValidation && (
                        <p
                          className={`text-[11px] ${
                            calibrationValidation.valid ? 'text-[#398B78]' : 'text-[#7A5810]'
                          }`}
                        >
                          {calibrationValidation.message}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                <label className="flex items-center gap-2 text-[11px] text-[#52645C] cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={includeGeminiSummary}
                    onChange={(e) => setIncludeGeminiSummary(e.target.checked)}
                    className="accent-[#F28C38]"
                  />
                  Generate grounded Gemini AI explanation layer after CV tracking (when API key is configured)
                </label>
              </div>
            )}

            {/* Analysis Quality Mode Selector */}
            <div className="space-y-1.5 pt-1" data-testid="analysis-quality-selector">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#52645C]">Analysis Mode</span>
                <span className="text-[11px] text-[#52645C]">
                  {analysisQuality === 'fast'
                    ? 'Single-pass fast scan (lowest latency)'
                    : analysisQuality === 'detailed'
                      ? 'Higher frame density + deep risk review'
                      : 'Fast scan + selective deep review (default)'}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'fast', label: 'Fast' },
                    { id: 'balanced', label: 'Balanced' },
                    { id: 'detailed', label: 'Detailed' },
                  ] as const
                ).map((mode) => {
                  const selected = analysisQuality === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      data-testid={`quality-mode-${mode.id}`}
                      disabled={isPipelineActive(workflowStatus)}
                      onClick={() => setAnalysisQuality(mode.id)}
                      className={`px-2.5 py-1.5 rounded-md border text-xs font-medium transition-colors disabled:opacity-50 ${
                        selected
                          ? 'bg-[#F28C38]/20 border-[#344B45] text-[#344B45]'
                          : 'bg-[#EDF4EC] border-[#DCE5DC] text-[#52645C] hover:border-[#398B78]/50'
                      }`}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="submit"
                disabled={!canUpload || isPipelineActive(workflowStatus)}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#E9B94D] hover:bg-[#DBA738] disabled:opacity-50 text-[#344B45] border border-[#CFA032] text-sm font-semibold rounded-full transition-colors whitespace-nowrap"
              >
                <Upload className="w-4 h-4" />
                ANALYSE VIDEO
              </button>
              {isPipelineActive(workflowStatus) && (
                <button
                  type="button"
                  onClick={handleCancel}
                  className="px-3 py-2.5 bg-[#EDF4EC] border border-[#D97868]/50 text-[#D97868] text-xs font-medium rounded-full hover:bg-[#D97868]/10 whitespace-nowrap"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>

          {/* Pipeline Status Stepper & Job Progress Panel */}
          <div
            data-testid="upload-pipeline-stepper"
            className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#344B45]">Processing Pipeline Status</h3>
              <span
                data-testid="pipeline-current-status"
                className={`text-xs font-mono ${
                  workflowStatus === 'Completed'
                    ? 'text-[#398B78]'
                    : workflowStatus === 'Failed' || workflowStatus === 'Cancelled'
                      ? 'text-[#D97868]'
                      : workflowStatus === 'Draft'
                        ? 'text-[#52645C]'
                        : 'text-[#398B78]'
                }`}
              >
                {workflowStatus}
              </span>
            </div>

            {/* 7-Stage Fast Two-Stage Gemini Pipeline Indicator */}
            <div className="flex flex-wrap gap-1.5 text-[10px] font-mono">
              {(['Uploaded', 'Queued', 'Prep', 'Fast Scan', 'Detailed', 'Saving', 'Terminal'] as const).map(
                (step, idx) => {
                  const rank =
                    workflowStatus === 'Draft'
                      ? -1
                      : workflowStatus === 'Uploading' || workflowStatus === 'Uploaded'
                        ? 0
                        : workflowStatus === 'Queued'
                          ? 1
                          : workflowStatus === 'Preparing Video' || workflowStatus === 'Processing'
                            ? 2
                            : workflowStatus === 'Fast Scan' || workflowStatus === 'Analyzing'
                              ? 3
                              : workflowStatus === 'Detailed Analysis' || workflowStatus === 'AI Analysis'
                                ? 4
                                : workflowStatus === 'Saving Results'
                                  ? 5
                                  : 6;
                  const label =
                    step === 'Uploaded' && workflowStatus === 'Uploading'
                      ? 'Uploading'
                      : step === 'Terminal'
                        ? workflowStatus === 'Failed'
                          ? 'Failed'
                          : workflowStatus === 'Cancelled'
                            ? 'Cancelled'
                            : 'Completed'
                        : step;
                  const isDone = rank > idx || (idx === 6 && workflowStatus === 'Completed');
                  const isCurrent =
                    rank === idx &&
                    workflowStatus !== 'Completed' &&
                    workflowStatus !== 'Failed' &&
                    workflowStatus !== 'Cancelled';
                  const isFailedTerminal =
                    idx === 6 && (workflowStatus === 'Failed' || workflowStatus === 'Cancelled');

                  return (
                    <div
                      key={step}
                      className={`px-2 py-1 rounded border text-center whitespace-nowrap ${
                        isFailedTerminal
                          ? 'bg-[#D97868]/15 border-[#D97868]/50 text-[#D97868]'
                          : isDone
                            ? 'bg-[#398B78]/15 border-[#398B78]/40 text-[#398B78]'
                            : isCurrent
                              ? 'bg-[#F28C38]/20 border-[#344B45] text-[#398B78]'
                              : 'bg-[#EDF4EC] border-[#DCE5DC] text-[#52645C]'
                      }`}
                    >
                      {label}
                    </div>
                  );
                }
              )}
            </div>

            {workflowStatus !== 'Draft' && (
              <>
                <div className="w-full h-2 bg-[#F5F8F2] rounded overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      workflowStatus === 'Failed' || workflowStatus === 'Cancelled'
                        ? 'bg-[#D97868]'
                        : workflowStatus === 'Completed'
                          ? 'bg-[#398B78]'
                          : 'bg-[#F28C38]'
                    }`}
                    style={{
                      width: `${
                        workflowStatus === 'Uploading'
                          ? uploadProgress
                          : workflowStatus === 'Failed' || workflowStatus === 'Cancelled'
                            ? 100
                            : workflowStatus === 'Completed'
                              ? 100
                              : activeJob?.progress ?? 15
                      }%`,
                    }}
                  />
                </div>

                {isPipelineActive(workflowStatus) && (
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs text-[#52645C]">
                      <div className="flex items-center gap-2 min-w-0">
                        <Loader2 className="w-4 h-4 animate-spin text-[#398B78] shrink-0" />
                        <span className="truncate">
                          {workflowStatus === 'Uploading'
                            ? `Uploading footage to server (${uploadProgress}%)...`
                            : activeJob?.stageMessage ||
                              `Stage: ${workflowStatus}...`}
                        </span>
                      </div>
                      {workflowStatus !== 'Uploading' && (activeJob?.processingFps || activeJob?.etaSeconds !== undefined) && (
                        <span className="shrink-0 font-mono text-[11px] text-[#344B45] tabular-nums">
                          {activeJob?.processingFps ? `${activeJob.processingFps.toFixed(1)} FPS` : ''}
                          {activeJob?.processingFps && activeJob?.etaSeconds !== undefined ? ' · ' : ''}
                          {activeJob?.etaSeconds !== undefined
                            ? activeJob.etaSeconds >= 60
                              ? `ETA ~${Math.floor(activeJob.etaSeconds / 60)}m ${Math.round(activeJob.etaSeconds % 60)}s`
                              : `ETA ~${Math.max(0, Math.round(activeJob.etaSeconds))}s`
                            : ''}
                          {activeJob?.deviceUsed ? ` · ${activeJob.deviceUsed.toUpperCase()}` : ''}
                        </span>
                      )}
                    </div>
                  </div>
                )}

                {/* Per-segment live progress chips for segmented footage */}
                {activeJob?.segments && activeJob.segments.length > 1 && (
                  <div className="flex flex-wrap gap-1.5 pt-1" data-testid="pipeline-segment-chips">
                    {activeJob.segments.map((seg) => (
                      <span
                        key={seg.segmentIndex}
                        className={`px-2 py-0.5 rounded border text-[10px] font-mono ${
                          seg.status === 'completed'
                            ? 'bg-[#398B78]/15 border-[#398B78]/40 text-[#398B78]'
                            : seg.status === 'failed'
                              ? 'bg-[#D97868]/15 border-[#D97868]/40 text-[#D97868]'
                              : seg.status === 'processing'
                                ? 'bg-[#F28C38]/20 border-[#344B45] text-[#398B78]'
                                : 'bg-[#EDF4EC] border-[#DCE5DC] text-[#52645C]'
                        }`}
                      >
                        Seg {seg.segmentIndex + 1} ({seg.startSec.toFixed(0)}–{seg.endSec.toFixed(0)}s)
                        {seg.status === 'completed'
                          ? seg.modelMs
                            ? ` · ${(seg.modelMs / 1000).toFixed(1)}s`
                            : ' · done'
                          : seg.status === 'failed'
                            ? ' · failed'
                            : seg.status === 'processing'
                              ? ' · scanning'
                              : ''}
                      </span>
                    ))}
                  </div>
                )}

                {/* Progressive partial insight count while multi-segment scan runs */}
                {isPipelineActive(workflowStatus) &&
                  activeJob?.resultPayload?.geminiAnalysis &&
                  activeJob.resultPayload.geminiAnalysis.events.length > 0 && (
                    <p className="text-[11px] text-[#398B78] font-mono">
                      Progressive scan: {activeJob.resultPayload.geminiAnalysis.events.length} timeline observation(s) captured so far...
                    </p>
                  )}
              </>
            )}

            {workflowStatus === 'Draft' && (
              <p className="text-xs text-[#52645C]">
                One-click pipeline: uploads video, runs YOLOv8 + ByteTrack + trajectory conflict verification, builds 3D scene &amp; VRU insights, and generates a downloadable report.
              </p>
            )}

            {/* Honest 12-Module Automated Pipeline Ledger */}
            <div className="border border-[#DCE5DC] rounded-lg overflow-hidden bg-[#F5F8F2]">
              <table className="w-full text-left text-[11px]">
                <thead>
                  <tr className="border-b border-[#DCE5DC] text-[#52645C] bg-[#EDF4EC]">
                    <th className="py-1.5 px-2.5 font-semibold">Processing module</th>
                    <th className="py-1.5 px-2.5 font-semibold text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE5DC]">
                  {derivePipelineModuleStatuses({
                    workflowStatus,
                    job: activeJob,
                    calibrated: calibrationMode === 'calibrated',
                    hasAnnotatedVideo: Boolean(activeJob?.resultPayload?.annotatedVideoUrl),
                    has3DScene: Boolean(activeJob?.autoSceneId || workflowStatus === 'Completed'),
                    hasAutoReport: Boolean(activeJob?.autoReportId || workflowStatus === 'Completed'),
                  }).map((mod) => (
                    <tr key={mod.key}>
                      <td className="py-1.5 px-2.5 text-[#344B45]">
                        <span>{mod.label}</span>
                        {mod.note && (
                          <span className="block text-[10px] text-[#52645C]">{mod.note}</span>
                        )}
                      </td>
                      <td className="py-1.5 px-2.5 text-right font-mono whitespace-nowrap">
                        <span
                          className={
                            mod.status === 'Completed'
                              ? 'text-[#398B78] font-semibold'
                              : mod.status === 'Processing'
                                ? 'text-[#B87D20] font-semibold'
                                : mod.status === 'Completed with limitations' ||
                                    mod.status === 'Partially completed'
                                  ? 'text-[#7A5810] font-medium'
                                  : mod.status === 'Failed' || mod.status === 'Not available'
                                    ? 'text-[#C65346] font-medium'
                                    : 'text-[#52645C]'
                          }
                        >
                          {mod.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {workflowStatus === 'Completed' && completedVideoId && (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs text-[#398B78]">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    Analysis complete ({activeJob?.modelVersion || 'gemini-3.1-flash-lite'}) ·{' '}
                    {activeJob?.trackingCount ?? 0} timeline observations ·{' '}
                    {activeJob?.conflictCount ?? 0} safety conflicts
                  </span>
                </div>
                {activeJob?.timings && (
                  <div
                    data-testid="pipeline-timings-summary"
                    className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 text-[10px] font-mono text-[#52645C]"
                  >
                    <div className="px-2 py-1 rounded bg-[#EDF4EC] border border-[#DCE5DC]">
                      Prep: <span className="text-[#344B45]">{(activeJob.timings.preparationMs / 1000).toFixed(2)}s</span>
                    </div>
                    <div className="px-2 py-1 rounded bg-[#EDF4EC] border border-[#DCE5DC]">
                      Fast Scan: <span className="text-[#344B45]">{(activeJob.timings.fastScanMs / 1000).toFixed(2)}s</span>
                    </div>
                    <div className="px-2 py-1 rounded bg-[#EDF4EC] border border-[#DCE5DC]">
                      Detailed: <span className="text-[#344B45]">{(activeJob.timings.detailedAnalysisMs / 1000).toFixed(2)}s</span>
                    </div>
                    <div className="px-2 py-1 rounded bg-[#EDF4EC] border border-[#DCE5DC]">
                      Total: <span className="text-[#398B78]">{(activeJob.timings.totalMs / 1000).toFixed(2)}s</span>
                      {activeJob.timings.cacheHit ? ' (cache)' : ''}
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => navigate(`/video-analysis/${completedVideoId}`)}
                  className="w-full px-4 py-2 bg-[#E9B94D] hover:bg-[#DBA738] text-[#344B45] border border-[#CFA032] text-xs font-medium rounded-full transition-colors whitespace-nowrap"
                >
                  Open Video Analysis Results
                </button>
              </div>
            )}

            {workflowStatus === 'Failed' && (
              <div className="space-y-3">
                <div className="flex items-start gap-2 text-xs text-[#D97868]">
                  <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorDetail || 'Gemini AI video analysis did not complete.'}</span>
                </div>
                {completedVideoId && (
                  <p className="text-[11px] text-[#52645C]">
                    Your uploaded video file is safely stored in the project and can be played immediately or re-analysed (retrying failed segments only) without uploading again.
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  {completedVideoId ? (
                    <>
                      <button
                        type="button"
                        disabled={retryingVideoId === completedVideoId}
                        onClick={async () => {
                          setRetryingVideoId(completedVideoId);
                          setErrorDetail(null);
                          setWorkflowStatus('Queued');
                          try {
                            const res = await retryVideoAnalysis(
                              completedVideoId,
                              (liveJob) => {
                                setActiveJob(liveJob);
                                setWorkflowStatus(liveJob.status);
                              },
                              analysisQuality
                            );
                            if (res.ok) {
                              setWorkflowStatus('Completed');
                            } else {
                              setWorkflowStatus('Failed');
                              setErrorDetail(res.error || 'Gemini AI video analysis failed.');
                            }
                            void loadBackendJobs();
                          } finally {
                            setRetryingVideoId(null);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#EDF4EC] border border-[#344B45]/50 text-xs font-medium text-[#398B78] rounded-md hover:bg-[#D5E0D0] disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 ${retryingVideoId === completedVideoId ? 'animate-spin' : ''}`}
                        />
                        Retry AI Analysis
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate(`/video-analysis/${completedVideoId}`)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#E9B94D] hover:bg-[#DBA738] text-[#344B45] border border-[#CFA032] text-xs font-medium rounded-full whitespace-nowrap"
                      >
                        Open Stored Video
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void startUploadAndProcess()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#EDF4EC] border border-[#DCE5DC] text-xs font-medium text-[#344B45] rounded-md hover:border-[#B9D9CC] whitespace-nowrap"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Retry Upload
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </form>

      {/* Persistent Processing Jobs Queue & History */}
      <section className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] overflow-hidden">
        <div className="p-4 border-b border-[#DCE5DC] flex items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#344B45]">Recent Processing Jobs</h2>
            <p className="text-xs text-[#52645C]">
              Persisted upload and trajectory-processing history for the selected project
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadBackendJobs()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#EDF4EC] hover:bg-[#E5D4B9] border border-[#D6CBB8] rounded-md text-xs text-[#263B52] transition-colors whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingJobs ? 'animate-spin' : ''}`} />
            Refresh Jobs
          </button>
        </div>

        {mergedJobs.length === 0 ? (
          <div className="p-6 text-center text-xs text-[#52645C]">
            No processing jobs recorded for this project yet. Upload a clip above to enqueue analysis.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#DCE5DC] bg-[#EDF4EC] text-xs text-[#52645C]">
                  <th className="py-2.5 px-4 font-medium">Job ID</th>
                  <th className="py-2.5 px-4 font-medium">Video</th>
                  <th className="py-2.5 px-4 font-medium">Engine</th>
                  <th className="py-2.5 px-4 font-medium">Status</th>
                  <th className="py-2.5 px-4 font-medium text-right">Conflicts</th>
                  <th className="py-2.5 px-4 font-medium text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#DCE5DC] text-xs">
                {mergedJobs.map((job) => {
                  const matchedVideo = videos.find((v) => v.id === job.videoId);
                  return (
                    <tr key={job.id} className="hover:bg-[#EDF4EC]/60">
                      <td className="py-2.5 px-4 font-mono text-[#52645C] whitespace-nowrap">
                        {job.id}
                      </td>
                      <td className="py-2.5 px-4 text-[#344B45] font-medium">
                        {matchedVideo?.title || job.videoId}
                      </td>
                      <td className="py-2.5 px-4 text-[#52645C] whitespace-nowrap">
                        {job.engineMode === 'GEMINI_AI'
                          ? `Gemini AI (${job.modelVersion || 'gemini-3.1-flash-lite'}${job.analysisQuality ? ` · ${job.analysisQuality}` : ''})`
                          : job.engineMode === 'DEMONSTRATION'
                            ? 'Demo Precomputed'
                            : job.engineMode === 'CV_SERVICE'
                              ? 'YOLOv8 + ByteTrack'
                              : 'AI Unavailable'}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1.5 font-mono ${
                            job.status === 'Completed'
                              ? 'text-[#398B78]'
                              : job.status === 'Failed' || job.status === 'Cancelled'
                                ? 'text-[#D97868]'
                                : 'text-[#398B78]'
                          }`}
                        >
                          <Clock className="w-3.5 h-3.5" />
                          {job.status}
                          {job.status === 'Completed' || job.status === 'Failed' || job.status === 'Cancelled'
                            ? ''
                            : ` (${job.progress}%)`}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#344B45]">
                        {job.conflictCount}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2.5">
                          {(job.status === 'Failed' || job.status === 'Cancelled') &&
                            matchedVideo &&
                            !matchedVideo.isDemonstration &&
                            canUpload && (
                              <button
                                type="button"
                                disabled={retryingVideoId === matchedVideo.id}
                                onClick={async () => {
                                  setRetryingVideoId(matchedVideo.id);
                                  try {
                                    await retryVideoAnalysis(matchedVideo.id);
                                  void loadBackendJobs();
                                } finally {
                                  setRetryingVideoId(null);
                                }
                              }}
                              className="text-[#7A5810] hover:underline font-medium disabled:opacity-50"
                            >
                              Retry
                            </button>
                          )}
                          {matchedVideo ? (
                            <button
                              type="button"
                              onClick={() => navigate(`/video-analysis/${matchedVideo.id}`)}
                              className="text-[#398B78] hover:underline font-medium"
                            >
                              {job.status === 'Completed' ? 'Inspect' : 'Open Video'}
                            </button>
                          ) : (
                            <span className="text-[#52645C]">—</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

