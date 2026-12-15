import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  auth,
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  getRedirectResult,
  googleProvider,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
} from '../lib/firebase';
import type {
  ActiveCameraSource,
  AnalysisQualityMode,
  AppNotification,
  AuditLogEntry,
  Camera,
  ConflictEvent,
  ConflictFingerprint,
  ConflictType,
  MissedEventRecord,
  ProcessingJob,
  Project,
  RiskBandConfig,
  Road3DSceneSpec,
  RoadLocation,
  SafetyRecommendation,
  SafetyReport,
  UserProfile,
  UserRole,
  ValidationStatus,
  VideoAnalysisRecord,
  VideoRecord,
  WorkspaceSettings,
} from '../types/roadshadow';
import { DEFAULT_RISK_BANDS } from '../engine/riskScoring';
import { buildConflictFingerprints } from '../engine/conflictFingerprint';
import { sanitizeFirestoreId } from '../engine/validation';
import {
  DEMO_AUDIT_LOGS,
  DEMO_CAMERAS,
  DEMO_EVENTS,
  DEMO_JOBS,
  DEMO_LOCATIONS,
  DEMO_NOTIFICATIONS,
  DEMO_PROJECTS,
  DEMO_RECOMMENDATIONS,
  DEMO_REPORTS,
  DEMO_USERS,
  DEMO_VIDEOS,
} from '../data/demoDataset';

import {
  FIREBASE_AUTH_ENABLED,
  getLocalAuthToken,
  roadshadowFetch,
  setLocalAuthToken,
  setMediaToken,
} from '../lib/apiClient';

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  description?: string;
}

export interface ServerHealthStatus {
  maxUploadMb: number;
  cvAdapter: {
    status: 'available' | 'unavailable' | 'not_configured';
    mode: 'GEMINI_AI' | 'CV_SERVICE' | 'UNAVAILABLE' | 'DEVELOPMENT_FALLBACK';
    externalWorkerConfigured: boolean;
    workerReachable: boolean;
    rtspIngestionReady: boolean;
    modelVersion?: string | null;
    tracker?: string | null;
    device?: string | null;
    sampleFps?: number | null;
    classes?: string[] | null;
    asyncJobsSupported?: boolean;
    supportedFormats?: string[] | null;
    latencyMs?: number | null;
    message?: string;
    checkedAt?: string;
  };
  cvWorker?: ServerHealthStatus['cvAdapter'];
  sumoConfigured: boolean;
  geminiConfigured: boolean;
}

const STORAGE_KEYS = {
  demoMode: 'roadshadow_demo_mode',
  selectedProject: 'roadshadow_selected_project_id',
  demoState: 'roadshadow_demo_state_v2',
  cameraSources: 'roadshadow_camera_sources_v2',
};

interface RoadshadowContextValue {
  // Auth & Workspace Mode
  authLoading: boolean;
  firebaseUser: FirebaseUser | null;
  currentUser: UserProfile | null;
  isDemoMode: boolean;
  enterDemoMode: (role?: UserRole) => void;
  exitDemoMode: () => void;
  switchDemoRole: (role: UserRole) => void;
  resetDemoDataset: () => void;
  loginWithGoogle: () => Promise<void>;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerWithEmail: (displayName: string, email: string, password: string) => Promise<void>;
  loginWithLocalEmail: (email: string, password: string) => Promise<void>;
  registerWithLocalEmail: (displayName: string, email: string, password: string) => Promise<void>;
  refreshWorkspaceFromServer: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  refreshVerificationStatus: () => Promise<boolean>;
  logout: () => Promise<void>;
  updateCurrentUserProfile: (updates: {
    displayName?: string;
    photoURL?: string;
    notifyCriticalEvents?: boolean;
    notifyJobCompletion?: boolean;
    notifyWeeklySummary?: boolean;
  }) => Promise<void>;

  // Global navigation / filtering state
  selectedProjectId: string;
  setSelectedProjectId: (id: string) => void;
  selectedSourceByProject: Record<string, ActiveCameraSource>;
  selectSourceForProject: (projectId: string, source: ActiveCameraSource) => Promise<void>;
  clearSourceForProject: (projectId: string) => void;
  globalSearch: string;
  setGlobalSearch: (q: string) => void;
  serverHealth: ServerHealthStatus;
  refreshServerHealth: (force?: boolean) => Promise<ServerHealthStatus>;

  // Data collections (project-scoped & full)
  projects: Project[];
  locations: RoadLocation[];
  cameras: Camera[];
  videos: VideoRecord[];
  processingJobs: ProcessingJob[];
  conflictEvents: ConflictEvent[];
  conflictFingerprints: ConflictFingerprint[];
  recommendations: SafetyRecommendation[];
  reports: SafetyReport[];
  notifications: AppNotification[];
  users: UserProfile[];
  auditLogs: AuditLogEntry[];
  settings: WorkspaceSettings;
  road3dScenes: Road3DSceneSpec[];
  missedEvents: MissedEventRecord[];

  // Mutations
  createProject: (input: Omit<Project, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<Project>;
  updateProject: (
    id: string,
    updates: Partial<Pick<Project, 'name' | 'locationSummary' | 'selectedCameraId' | 'description' | 'startDate' | 'endDate' | 'status'>>
  ) => Promise<void>;
  deleteProject: (id: string) => Promise<void>;

  createLocation: (input: Omit<RoadLocation, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<RoadLocation>;
  updateLocation: (id: string, updates: Partial<RoadLocation>) => Promise<void>;
  deleteLocation: (id: string) => Promise<void>;

  createCamera: (input: Omit<Camera, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => Promise<Camera>;
  updateCamera: (id: string, updates: Partial<Camera>) => Promise<void>;
  deleteCamera: (id: string) => Promise<void>;

  registerUploadedVideoAndResults: (payload: {
    video: VideoRecord;
    job: ProcessingJob;
    events: ConflictEvent[];
    mode?: 'create' | 'update';
  }) => Promise<void>;
  deleteVideo: (
    videoId: string,
    opts?: { analysisOnly?: boolean; confirmOriginalDelete?: boolean }
  ) => Promise<void>;
  retryVideoAnalysis: (
    videoId: string,
    onProgress?: (job: ProcessingJob) => void,
    analysisQuality?: AnalysisQualityMode,
    engineMode?: 'CV_SERVICE' | 'GEMINI_AI'
  ) => Promise<{ ok: boolean; status: string; error?: string; job?: ProcessingJob }>;
  hydrateFullVideoAnalysis: (videoId: string) => Promise<void>;

  reviewConflictEvent: (
    eventId: string,
    updates: {
      validationStatus: ValidationStatus;
      conflictType: ConflictType;
      analystNotes?: string;
    }
  ) => Promise<void>;
  saveEventAiExplanation: (eventId: string, explanationText: string) => void;

  updateFingerprintStatus: (
    fingerprintId: string,
    status: ConflictFingerprint['investigationStatus']
  ) => Promise<void>;

  createRecommendation: (
    input: Omit<SafetyRecommendation, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<SafetyRecommendation>;
  updateRecommendationStatus: (
    id: string,
    status: SafetyRecommendation['status']
  ) => Promise<void>;

  createReport: (
    input: Omit<SafetyReport, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<SafetyReport>;

  markNotificationRead: (id: string) => Promise<void>;
  markAllNotificationsRead: () => Promise<void>;
  updateUserRole: (uid: string, role: UserRole) => Promise<void>;
  updateWorkspaceSettings: (next: { riskBands: RiskBandConfig; maxUploadMb: number }) => Promise<void>;

  // ROADSHOW 3.0: 3D Scenes & Validation Lab Missed Events
  saveRoad3DScene: (scene: Road3DSceneSpec) => Promise<Road3DSceneSpec>;
  deleteRoad3DScene: (sceneId: string) => Promise<void>;
  addMissedEvent: (
    input: Omit<MissedEventRecord, 'id' | 'loggedByUid' | 'loggedByName' | 'createdAt'>
  ) => Promise<MissedEventRecord>;
  deleteMissedEvent: (missedId: string) => Promise<void>;

  // Toasts
  toasts: ToastMessage[];
  pushToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
}

const RoadshadowContext = createContext<RoadshadowContextValue | null>(null);

function tsToIso(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (typeof val === 'object' && val !== null && 'toDate' in val && typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && val !== null && 'seconds' in val) {
    return new Date(Number((val as { seconds: number }).seconds) * 1000).toISOString();
  }
  return new Date().toISOString();
}

const BOOTSTRAPPED_ADMIN_EMAIL = 'akshitpatel2107@gmail.com';

export function RoadshadowProvider({ children }: { children: React.ReactNode }) {
  const [authLoading, setAuthLoading] = useState(true);
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);
  const [isDemoMode, setIsDemoMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1' || params.get('demo') === '1') {
      localStorage.setItem('roadshadow_demo_mode', 'true');
      return true;
    }
    return localStorage.getItem('roadshadow_demo_mode') === 'true';
  });

  const [selectedProjectId, setSelectedProjectIdState] = useState<string>(() => {
    if (typeof window === 'undefined') return 'ALL';
    return localStorage.getItem(STORAGE_KEYS.selectedProject) || 'ALL';
  });

  const setSelectedProjectId = useCallback((id: string) => {
    setSelectedProjectIdState(id);
    if (typeof window !== 'undefined') {
      localStorage.setItem(STORAGE_KEYS.selectedProject, id);
    }
  }, []);

  const [selectedSourceByProject, setSelectedSourceByProject] = useState<
    Record<string, ActiveCameraSource>
  >(() => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.cameraSources);
      return raw ? (JSON.parse(raw) as Record<string, ActiveCameraSource>) : {};
    } catch {
      return {};
    }
  });

  const [globalSearch, setGlobalSearch] = useState('');
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [serverHealth, setServerHealth] = useState<ServerHealthStatus>({
    maxUploadMb: 250,
    cvAdapter: {
      status: 'not_configured',
      mode: 'UNAVAILABLE',
      externalWorkerConfigured: false,
      workerReachable: false,
      rtspIngestionReady: false,
      modelVersion: null,
      latencyMs: null,
      message: 'Checking Gemini AI video analysis engine status...',
    },
    sumoConfigured: false,
    geminiConfigured: false,
  });
  const retryingVideoIdsRef = useRef<Set<string>>(new Set());

  // Domain states
  const [projects, setProjects] = useState<Project[]>([]);
  const [locations, setLocations] = useState<RoadLocation[]>([]);
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [videos, setVideos] = useState<VideoRecord[]>([]);
  const [videoAnalyses, setVideoAnalyses] = useState<VideoAnalysisRecord[]>([]);
  const [processingJobs, setProcessingJobs] = useState<ProcessingJob[]>([]);
  const [conflictEvents, setConflictEvents] = useState<ConflictEvent[]>([]);
  const [fingerprintStatuses, setFingerprintStatuses] = useState<
    Record<string, ConflictFingerprint['investigationStatus']>
  >(() => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = localStorage.getItem('roadshadow_fp_statuses_v2');
      return raw ? (JSON.parse(raw) as Record<string, ConflictFingerprint['investigationStatus']>) : {};
    } catch {
      return {};
    }
  });
  const [recommendations, setRecommendations] = useState<SafetyRecommendation[]>([]);
  const [reports, setReports] = useState<SafetyReport[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [settings, setSettings] = useState<WorkspaceSettings>({
    riskBands: DEFAULT_RISK_BANDS,
    maxUploadMb: 250,
  });
  const [road3dScenes, setRoad3dScenes] = useState<Road3DSceneSpec[]>([]);
  const [missedEvents, setMissedEvents] = useState<MissedEventRecord[]>([]);
  const [demoHydrated, setDemoHydrated] = useState(false);

  const pushToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `t_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const refreshServerHealth = useCallback(async (force = false): Promise<ServerHealthStatus> => {
    try {
      const res = await fetch(force ? '/api/health?refresh=1' : '/api/health');
      if (res.ok) {
        const data = await res.json();
        if (data?.cvAdapter) {
          const next: ServerHealthStatus = {
            maxUploadMb: data.maxUploadMb ?? 250,
            cvAdapter: {
              status: data.cvAdapter.status || (data.geminiConfigured ? 'available' : 'not_configured'),
              mode: data.cvAdapter.mode || 'UNAVAILABLE',
              externalWorkerConfigured: Boolean(data.cvAdapter.externalWorkerConfigured),
              workerReachable: Boolean(data.cvAdapter.workerReachable),
              rtspIngestionReady: Boolean(data.cvAdapter.rtspIngestionReady),
              modelVersion: data.cvAdapter.modelVersion ?? null,
              tracker: data.cvAdapter.tracker ?? null,
              device: data.cvAdapter.device ?? null,
              sampleFps: typeof data.cvAdapter.sampleFps === 'number' ? data.cvAdapter.sampleFps : null,
              classes: Array.isArray(data.cvAdapter.classes) ? data.cvAdapter.classes : null,
              asyncJobsSupported: Boolean(data.cvAdapter.asyncJobsSupported),
              supportedFormats: Array.isArray(data.cvAdapter.supportedFormats)
                ? data.cvAdapter.supportedFormats
                : null,
              latencyMs: data.cvAdapter.latencyMs ?? null,
              message: data.cvAdapter.message,
              checkedAt: data.cvAdapter.checkedAt,
            },
            cvWorker: data.cvWorker
              ? {
                  status: data.cvWorker.status || 'not_configured',
                  mode: data.cvWorker.mode || 'UNAVAILABLE',
                  externalWorkerConfigured: Boolean(data.cvWorker.externalWorkerConfigured),
                  workerReachable: Boolean(data.cvWorker.workerReachable),
                  rtspIngestionReady: Boolean(data.cvWorker.rtspIngestionReady),
                  modelVersion: data.cvWorker.modelVersion ?? null,
                  tracker: data.cvWorker.tracker ?? null,
                  device: data.cvWorker.device ?? null,
                  sampleFps: typeof data.cvWorker.sampleFps === 'number' ? data.cvWorker.sampleFps : null,
                  classes: Array.isArray(data.cvWorker.classes) ? data.cvWorker.classes : null,
                  asyncJobsSupported: Boolean(data.cvWorker.asyncJobsSupported),
                  supportedFormats: Array.isArray(data.cvWorker.supportedFormats)
                    ? data.cvWorker.supportedFormats
                    : null,
                  latencyMs: data.cvWorker.latencyMs ?? null,
                  message: data.cvWorker.message,
                  checkedAt: data.cvWorker.checkedAt,
                }
              : undefined,
            sumoConfigured: Boolean(data.sumoAdapter?.configured),
            geminiConfigured: Boolean(data.geminiConfigured),
          };
          setServerHealth(next);
          setSettings((prev) => ({ ...prev, maxUploadMb: next.maxUploadMb }));
          return next;
        }
      }
    } catch {
      // Keep current state if offline
    }
    return serverHealth;
  }, [serverHealth]);

  // Poll backend health once on boot
  useEffect(() => {
    void refreshServerHealth(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const loadDemoDataset = useCallback((role: UserRole = 'ADMINISTRATOR', forceReset = false) => {
    const baseUser = DEMO_USERS.find((u) => u.role === role) ?? DEMO_USERS[0];
    setCurrentUser(baseUser);
    setUsers(DEMO_USERS);

    if (!forceReset && typeof window !== 'undefined') {
      try {
        const cachedRaw = localStorage.getItem(STORAGE_KEYS.demoState);
        if (cachedRaw) {
          const cached = JSON.parse(cachedRaw) as {
            projects?: Project[];
            locations?: RoadLocation[];
            cameras?: Camera[];
            videos?: VideoRecord[];
            processingJobs?: ProcessingJob[];
            conflictEvents?: ConflictEvent[];
            recommendations?: SafetyRecommendation[];
            reports?: SafetyReport[];
            notifications?: AppNotification[];
            auditLogs?: AuditLogEntry[];
          };
          setProjects(cached.projects?.length ? cached.projects : DEMO_PROJECTS);
          setLocations(cached.locations?.length ? cached.locations : DEMO_LOCATIONS);
          setCameras(cached.cameras?.length ? cached.cameras : DEMO_CAMERAS);
          setVideos(cached.videos?.length ? cached.videos : DEMO_VIDEOS);
          setProcessingJobs(cached.processingJobs?.length ? cached.processingJobs : DEMO_JOBS);
          setConflictEvents(cached.conflictEvents?.length ? cached.conflictEvents : DEMO_EVENTS);
          setRecommendations(
            cached.recommendations?.length ? cached.recommendations : DEMO_RECOMMENDATIONS
          );
          setReports(cached.reports?.length ? cached.reports : DEMO_REPORTS);
          setNotifications(cached.notifications?.length ? cached.notifications : DEMO_NOTIFICATIONS);
          setAuditLogs(cached.auditLogs?.length ? cached.auditLogs : DEMO_AUDIT_LOGS);
          setDemoHydrated(true);
          return;
        }
      } catch {
        // Fall through to clean defaults
      }
    }

    setProjects(DEMO_PROJECTS);
    setLocations(DEMO_LOCATIONS);
    setCameras(DEMO_CAMERAS);
    setVideos(DEMO_VIDEOS);
    setProcessingJobs(DEMO_JOBS);
    setConflictEvents(DEMO_EVENTS);
    setRecommendations(DEMO_RECOMMENDATIONS);
    setReports(DEMO_REPORTS);
    setNotifications(DEMO_NOTIFICATIONS);
    setAuditLogs(DEMO_AUDIT_LOGS);
    if (forceReset) {
      setSelectedProjectId('ALL');
      if (typeof window !== 'undefined') {
        localStorage.removeItem(STORAGE_KEYS.demoState);
        localStorage.removeItem(STORAGE_KEYS.cameraSources);
      }
      setSelectedSourceByProject({});
    }
    setDemoHydrated(true);
  }, [setSelectedProjectId]);

  // Persist Demo Mode workspace changes across page reloads so created projects & uploaded videos remain selectable!
  useEffect(() => {
    if (!isDemoMode || !demoHydrated || typeof window === 'undefined') return;
    try {
      // Strip heavy detection arrays from localStorage cache for demo videos if quota is tight,
      // while preserving all uploaded video metadata & compact trajectories
      const compactVideos = videos.map((v) =>
        v.isDemonstration ? { ...v, detections: undefined, trajectories: undefined } : v
      );
      localStorage.setItem(
        STORAGE_KEYS.demoState,
        JSON.stringify({
          projects,
          locations,
          cameras,
          videos: compactVideos.map((v) => {
            if (v.isDemonstration) {
              const orig = DEMO_VIDEOS.find((dv) => dv.id === v.id);
              return orig ? { ...v, detections: undefined, trajectories: undefined } : v;
            }
            return v;
          }),
          processingJobs,
          conflictEvents,
          recommendations,
          reports,
          notifications,
          auditLogs: auditLogs.slice(0, 60),
        })
      );
    } catch {
      // Ignore storage quota overflow gracefully
    }
  }, [
    isDemoMode,
    demoHydrated,
    projects,
    locations,
    cameras,
    videos,
    processingJobs,
    conflictEvents,
    recommendations,
    reports,
    notifications,
    auditLogs,
  ]);

  // Re-attach precomputed detections for demo clips AND hydrate persisted Firestore videoAnalyses onto uploaded videos
  const hydratedVideos = useMemo(() => {
    const analysisByVideoId = new Map<string, VideoAnalysisRecord>();
    for (const analysis of videoAnalyses) {
      analysisByVideoId.set(analysis.videoId || analysis.id, analysis);
    }
    return videos.map((v) => {
      if (v.isDemonstration && (!v.detections || v.detections.length === 0)) {
        const orig = DEMO_VIDEOS.find((dv) => dv.id === v.id);
        if (orig) {
          return { ...v, detections: orig.detections, trajectories: orig.trajectories };
        }
      }
      const saved = analysisByVideoId.get(v.id);
      if (saved) {
        return {
          ...v,
          annotatedVideoUrl: v.annotatedVideoUrl ?? saved.annotatedVideoUrl,
          calibration: v.calibration ?? saved.calibration,
          cvConfig: v.cvConfig ?? saved.cvConfig,
          geminiAnalysis: v.geminiAnalysis ?? saved.geminiAnalysis,
          detectionsSummary: v.detectionsSummary ?? saved.detectionsSummary,
          tracks: v.tracks && v.tracks.length > 0 ? v.tracks : saved.tracks,
          detections: v.detections && v.detections.length > 0 ? v.detections : saved.detections,
          trajectories:
            v.trajectories && v.trajectories.length > 0 ? v.trajectories : saved.trajectories,
          conflicts: v.conflicts && v.conflicts.length > 0 ? v.conflicts : saved.conflicts,
          unusualActivities:
            v.unusualActivities && v.unusualActivities.length > 0
              ? v.unusualActivities
              : saved.unusualActivities,
          trafficIntervals:
            v.trafficIntervals && v.trafficIntervals.length > 0
              ? v.trafficIntervals
              : saved.trafficIntervals,
          coverage: v.coverage ?? saved.coverage,
          aiSummary: v.aiSummary ?? saved.aiSummary,
          thresholds: v.thresholds ?? saved.thresholds,
        };
      }
      return v;
    });
  }, [videos, videoAnalyses]);

  // Keep selectedProjectId valid if the selected project was deleted
  useEffect(() => {
    if (selectedProjectId !== 'ALL' && projects.length > 0) {
      const exists = projects.some((p) => p.id === selectedProjectId);
      if (!exists) {
        setSelectedProjectId('ALL');
      }
    }
  }, [projects, selectedProjectId, setSelectedProjectId]);

  const enterDemoMode = useCallback(
    (role: UserRole = 'ADMINISTRATOR') => {
      localStorage.setItem(STORAGE_KEYS.demoMode, 'true');
      setIsDemoMode(true);
      loadDemoDataset(role, false);
      pushToast({
        type: 'info',
        title: 'Demonstration Mode Active',
        description: 'Loaded Anand Road Safety Pilot sample dataset. All demo data is clearly labelled.',
      });
    },
    [loadDemoDataset, pushToast]
  );

  const clearDemoCollections = useCallback(() => {
    localStorage.removeItem(STORAGE_KEYS.demoMode);
    setIsDemoMode(false);
    setDemoHydrated(false);
    setProjects([]);
    setLocations([]);
    setCameras([]);
    setVideos([]);
    setVideoAnalyses([]);
    setProcessingJobs([]);
    setConflictEvents([]);
    setRecommendations([]);
    setReports([]);
    setNotifications([]);
    setUsers([]);
    setAuditLogs([]);
    setSelectedProjectIdState((prev) => {
      if (prev.startsWith('proj_anand')) {
        if (typeof window !== 'undefined') {
          localStorage.setItem(STORAGE_KEYS.selectedProject, 'ALL');
        }
        return 'ALL';
      }
      return prev;
    });
  }, []);

  const exitDemoMode = useCallback(() => {
    localStorage.removeItem(STORAGE_KEYS.demoMode);
    setIsDemoMode(false);
    setDemoHydrated(false);
    if (!firebaseUser) {
      setCurrentUser(null);
      clearDemoCollections();
    }
  }, [firebaseUser, clearDemoCollections]);

  const switchDemoRole = useCallback(
    (role: UserRole) => {
      if (!isDemoMode) return;
      const found = DEMO_USERS.find((u) => u.role === role);
      if (found) {
        setCurrentUser(found);
        pushToast({
          type: 'info',
          title: `Switched Demo Role to ${role}`,
          description: `Active permissions now mirror ${found.displayName} (${role}).`,
        });
      }
    },
    [isDemoMode, pushToast]
  );

  const resetDemoDataset = useCallback(() => {
    if (!isDemoMode) return;
    loadDemoDataset(currentUser?.role ?? 'ADMINISTRATOR', true);
    pushToast({
      type: 'success',
      title: 'Demonstration Dataset Reset',
      description: 'Restored original pilot records.',
    });
  }, [isDemoMode, currentUser?.role, loadDemoDataset, pushToast]);

  // Handle Google redirect completion (when browser popup was blocked and redirected)
  useEffect(() => {
    void getRedirectResult(auth).catch((err) => {
      const code = (err as { code?: string })?.code || '';
      if (code && code !== 'auth/no-current-user') {
        console.warn('Google redirect sign-in notice:', code);
      }
    });
  }, []);

  const hydrateWorkspaceFromServer = useCallback(async () => {
    try {
      const resp = await roadshadowFetch('/api/workspace/bootstrap', { isDemoMode: false });
      if (!resp.ok) return false;
      const data = (await resp.json()) as {
        mediaToken?: string;
        projects?: Project[];
        locations?: RoadLocation[];
        cameras?: Camera[];
        videos?: VideoRecord[];
        processingJobs?: ProcessingJob[];
        conflictEvents?: ConflictEvent[];
        reports?: SafetyReport[];
        recommendations?: SafetyRecommendation[];
        notifications?: AppNotification[];
        users?: UserProfile[];
        auditLogs?: AuditLogEntry[];
        road3dScenes?: Road3DSceneSpec[];
        missedEvents?: MissedEventRecord[];
        settings?: WorkspaceSettings | null;
      };
      if (data.mediaToken) setMediaToken(data.mediaToken);
      if (Array.isArray(data.projects)) setProjects(data.projects);
      if (Array.isArray(data.locations)) setLocations(data.locations);
      if (Array.isArray(data.cameras)) setCameras(data.cameras);
      if (Array.isArray(data.videos)) setVideos(data.videos);
      if (Array.isArray(data.processingJobs)) setProcessingJobs(data.processingJobs);
      if (Array.isArray(data.conflictEvents)) setConflictEvents(data.conflictEvents);
      if (Array.isArray(data.reports)) setReports(data.reports);
      if (Array.isArray(data.recommendations)) setRecommendations(data.recommendations);
      if (Array.isArray(data.notifications)) setNotifications(data.notifications);
      if (Array.isArray(data.users)) setUsers(data.users);
      if (Array.isArray(data.auditLogs)) setAuditLogs(data.auditLogs);
      if (Array.isArray(data.road3dScenes)) setRoad3dScenes(data.road3dScenes);
      if (Array.isArray(data.missedEvents)) setMissedEvents(data.missedEvents);
      if (data.settings) setSettings(data.settings);
      return true;
    } catch {
      return false;
    }
  }, []);

  const refreshWorkspaceFromServer = useCallback(async () => {
    if (isDemoMode) return;
    await hydrateWorkspaceFromServer();
  }, [isDemoMode, hydrateWorkspaceFromServer]);

  // Boot session restoration: Demo Mode -> Local SQLite session -> Firebase Auth (optional when online)
  useEffect(() => {
    let settled = false;
    let unsub: (() => void) | undefined;

    if (isDemoMode) {
      loadDemoDataset('ADMINISTRATOR');
      settled = true;
      setAuthLoading(false);
      void roadshadowFetch('/api/auth/session', { isDemoMode: true, demoRole: 'ADMINISTRATOR' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.mediaToken) setMediaToken(d.mediaToken);
        })
        .catch(() => {});
      return;
    }

    const restoreLocalFirst = async () => {
      const localToken = getLocalAuthToken();
      if (localToken) {
        try {
          const resp = await roadshadowFetch('/api/auth/session', { isDemoMode: false });
          if (resp.ok) {
            const sessionData = await resp.json();
            if (sessionData.mediaToken) setMediaToken(sessionData.mediaToken);
            if (sessionData.user) {
              setCurrentUser(sessionData.user);
              await hydrateWorkspaceFromServer();
              settled = true;
              setAuthLoading(false);
              return;
            }
          } else {
            setLocalAuthToken(null);
          }
        } catch {
          // Fallback to Firebase Auth check below if local API unreachable
        }
      }

      if (!FIREBASE_AUTH_ENABLED) {
        if (!settled) {
          settled = true;
          setAuthLoading(false);
        }
        return;
      }

      const fallbackTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          setAuthLoading(false);
        }
      }, 2500);

      unsub = onAuthStateChanged(auth, async (fbUser) => {
        setFirebaseUser(fbUser);
        if (fbUser && !isDemoMode) {
          setLocalAuthToken(null);
          try {
            let sessResp = await roadshadowFetch('/api/auth/session', { isDemoMode: false });
            if (!sessResp.ok) {
              await fbUser.getIdToken(true).catch(() => null);
              sessResp = await roadshadowFetch('/api/auth/session', { isDemoMode: false });
            }
            if (sessResp.ok) {
              const sessJson = await sessResp.json();
              if (sessJson.mediaToken) setMediaToken(sessJson.mediaToken);
              if (sessJson.user) {
                setCurrentUser(sessJson.user);
              }
              await hydrateWorkspaceFromServer();
            } else {
              const errJson = await sessResp.json().catch(() => ({}));
              console.error('Backend rejected Firebase session:', sessResp.status, errJson);
              setCurrentUser(null);
              pushToast({
                type: 'error',
                title: 'Session Verification Required',
                description:
                  (typeof errJson.error === 'string' && errJson.error) ||
                  'Could not verify session with the ROADSHADOW backend. Please sign in again.',
              });
            }
          } catch (err) {
            console.error('Failed to sync authenticated user with SQLite workspace:', err);
          }
        } else if (!fbUser && !getLocalAuthToken() && !isDemoMode) {
          setCurrentUser(null);
        }
        settled = true;
        clearTimeout(fallbackTimer);
        setAuthLoading(false);
      });
    };

    void restoreLocalFirst();
    return () => {
      unsub?.();
    };
  }, [isDemoMode, loadDemoDataset, hydrateWorkspaceFromServer]);

  // Derived Conflict Fingerprints calculated dynamically from actual stored conflict events
  const conflictFingerprints = useMemo(
    () => buildConflictFingerprints(conflictEvents, locations, fingerprintStatuses),
    [conflictEvents, locations, fingerprintStatuses]
  );

  // Append an audit entry
  const recordAudit = useCallback(
    async (action: string, targetType: string, targetId: string, details: string) => {
      if (!currentUser) return;
      const nowIso = new Date().toISOString();
      const id = sanitizeFirestoreId(`aud_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const entry: AuditLogEntry = {
        id,
        actorId: currentUser.uid,
        actorName: currentUser.displayName,
        actorRole: currentUser.role,
        action,
        targetType,
        targetId,
        details: details.slice(0, 500),
        createdAt: nowIso,
      };
      if (isDemoMode) {
        setAuditLogs((prev) => [entry, ...prev]);
        return;
      }
      setAuditLogs((prev) => [entry, ...prev]);
      try {
        await roadshadowFetch('/api/workspace/audit', {
          method: 'POST',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(entry),
        });
      } catch {
        // Non-blocking audit log write
      }
    },
    [currentUser, isDemoMode]
  );

  const loginWithLocalEmail = useCallback(
    async (email: string, password: string) => {
      clearDemoCollections();
      const resp = await fetch('/api/auth/local/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
      });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(body.error || 'Invalid local email or password.');
      }
      setLocalAuthToken(body.token);
      if (body.mediaToken) setMediaToken(body.mediaToken);
      setCurrentUser(body.user);
      await hydrateWorkspaceFromServer();
      pushToast({ type: 'success', title: 'Signed in locally (Offline-Ready)' });
    },
    [clearDemoCollections, hydrateWorkspaceFromServer, pushToast]
  );

  const registerWithLocalEmail = useCallback(
    async (displayName: string, email: string, password: string) => {
      clearDemoCollections();
      const resp = await fetch('/api/auth/local/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: displayName.trim(),
          email: email.trim().toLowerCase(),
          password,
        }),
      });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) {
        throw new Error(body.error || 'Unable to register local account.');
      }
      setLocalAuthToken(body.token);
      if (body.mediaToken) setMediaToken(body.mediaToken);
      setCurrentUser(body.user);
      await hydrateWorkspaceFromServer();
      pushToast({
        type: 'success',
        title: 'Local Workspace Account Created',
        description: `Role assigned: ${body.user?.role || 'ANALYST'}`,
      });
    },
    [clearDemoCollections, hydrateWorkspaceFromServer, pushToast]
  );

  // --- Auth Workflows ---
  const loginWithGoogle = useCallback(async () => {
    setLocalAuthToken(null);
    clearDemoCollections();
    await setPersistence(auth, browserLocalPersistence);
    try {
      await signInWithPopup(auth, googleProvider);
      pushToast({ type: 'success', title: 'Signed in with Google' });
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-blocked') {
        await signInWithRedirect(auth, googleProvider);
        return;
      }
      throw err;
    }
  }, [clearDemoCollections, pushToast]);

  const loginWithEmail = useCallback(
    async (email: string, password: string) => {
      const normalizedEmail = email.trim().toLowerCase();
      setLocalAuthToken(null);
      clearDemoCollections();
      await setPersistence(auth, browserLocalPersistence);
      const cred = await signInWithEmailAndPassword(auth, normalizedEmail, password);
      if (!cred.user.emailVerified) {
        pushToast({
          type: 'warning',
          title: 'Email Verification Required',
          description: 'Please verify your email address before modifying Firestore project data.',
        });
      } else {
        pushToast({ type: 'success', title: 'Signed in successfully' });
      }
    },
    [clearDemoCollections, pushToast]
  );

  const registerWithEmail = useCallback(
    async (displayName: string, email: string, password: string) => {
      const trimmedName = displayName.trim();
      const normalizedEmail = email.trim().toLowerCase();
      setLocalAuthToken(null);
      clearDemoCollections();
      await setPersistence(auth, browserLocalPersistence);
      const cred = await createUserWithEmailAndPassword(auth, normalizedEmail, password);
      await updateProfile(cred.user, { displayName: trimmedName });
      await reload(cred.user);
      setFirebaseUser(auth.currentUser);
      setCurrentUser((prev) =>
        prev
          ? { ...prev, displayName: trimmedName, email: normalizedEmail }
          : {
              uid: cred.user.uid,
              displayName: trimmedName,
              email: normalizedEmail,
              photoURL: cred.user.photoURL || undefined,
              role: 'ANALYST',
              notifyCriticalEvents: true,
              notifyJobCompletion: true,
              notifyWeeklySummary: false,
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }
      );
      try {
        await sendEmailVerification(cred.user);
      } catch (verifyErr) {
        console.warn('Verification email dispatch notice:', verifyErr);
      }
      pushToast({
        type: 'info',
        title: 'Account Created — Verify Email',
        description: `A verification link has been sent to ${normalizedEmail}.`,
      });
    },
    [pushToast]
  );

  const requestPasswordReset = useCallback(
    async (email: string) => {
      const normalizedEmail = email.trim().toLowerCase();
      await sendPasswordResetEmail(auth, normalizedEmail);
      pushToast({
        type: 'success',
        title: 'Password Reset Email Sent',
        description: `Check ${normalizedEmail} for secure password reset instructions.`,
      });
    },
    [pushToast]
  );

  const refreshVerificationStatus = useCallback(async () => {
    const active = auth.currentUser;
    if (!active) return false;
    await reload(active);
    if (active.emailVerified) {
      await active.getIdToken(true);
      setFirebaseUser(auth.currentUser);
      pushToast({
        type: 'success',
        title: 'Email Verified',
        description: 'Cloud Firestore workspace access is now enabled.',
      });
      return true;
    }
    pushToast({
      type: 'warning',
      title: 'Still Unverified',
      description: 'Click the link in your inbox first, then press Refresh Verification.',
    });
    return false;
  }, [pushToast]);

  const logout = useCallback(async () => {
    if (isDemoMode) {
      exitDemoMode();
      setMediaToken(null);
      pushToast({ type: 'info', title: 'Exited Demonstration Mode' });
      return;
    }
    const localToken = getLocalAuthToken();
    if (localToken) {
      await fetch('/api/auth/local/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${localToken}` },
      }).catch(() => {});
      setLocalAuthToken(null);
    }
    setMediaToken(null);
    if (auth.currentUser) {
      await signOut(auth).catch(() => {});
    }
    clearDemoCollections();
    setCurrentUser(null);
    setFirebaseUser(null);
    pushToast({ type: 'info', title: 'Signed out of ROADSHADOW' });
  }, [isDemoMode, exitDemoMode, clearDemoCollections, pushToast]);

  const updateCurrentUserProfile = useCallback(
    async (updates: {
      displayName?: string;
      photoURL?: string;
      notifyCriticalEvents?: boolean;
      notifyJobCompletion?: boolean;
      notifyWeeklySummary?: boolean;
    }) => {
      if (!currentUser) return;
      const updatedUser: UserProfile = {
        ...currentUser,
        ...updates,
        updatedAt: new Date().toISOString(),
      };
      setCurrentUser(updatedUser);
      setUsers((prev) => prev.map((u) => (u.uid === currentUser.uid ? updatedUser : u)));

      if (!isDemoMode) {
        const resp = await roadshadowFetch('/api/workspace/profile', {
          method: 'PATCH',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updates),
        });
        if (!resp.ok) {
          throw new Error('Unable to persist profile preferences to SQLite.');
        }
      }
      pushToast({ type: 'success', title: 'Profile & Preferences Saved' });
    },
    [currentUser, isDemoMode, pushToast]
  );

  // --- Project CRUD (SQLite-backed) ---
  const createProject = useCallback(
    async (input: Omit<Project, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => {
      if (!currentUser) throw new Error('Authentication required.');
      const id = sanitizeFirestoreId(`proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
      const nowIso = new Date().toISOString();
      const record: Project = {
        ...input,
        id,
        ownerId: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      if (isDemoMode) {
        setProjects((prev) => [record, ...prev]);
      } else {
        const resp = await roadshadowFetch('/api/workspace/projects', {
          method: 'POST',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(record),
        });
        if (!resp.ok) throw new Error('Failed to save project to SQLite database.');
        setProjects((prev) => [record, ...prev.filter((p) => p.id !== id)]);
      }
      setSelectedProjectId(record.id);
      await recordAudit('PROJECT_CREATED', 'Project', id, `Created project "${input.name}".`);
      pushToast({ type: 'success', title: 'Project Created & Selected', description: input.name });
      return record;
    },
    [currentUser, isDemoMode, setSelectedProjectId, recordAudit, pushToast]
  );

  const updateProject = useCallback(
    async (
      id: string,
      updates: Partial<
        Pick<
          Project,
          'name' | 'locationSummary' | 'selectedCameraId' | 'description' | 'startDate' | 'endDate' | 'status'
        >
      >
    ) => {
      const existing = projects.find((p) => p.id === id);
      const updated = existing ? { ...existing, ...updates, updatedAt: new Date().toISOString() } : null;
      if (updated) {
        setProjects((prev) => prev.map((p) => (p.id === id ? updated : p)));
      }
      if (!isDemoMode && updated) {
        const resp = await roadshadowFetch('/api/workspace/projects', {
          method: 'POST',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updated),
        });
        if (!resp.ok) throw new Error('Failed to update project in SQLite database.');
      }
      await recordAudit('PROJECT_UPDATED', 'Project', id, `Updated project fields: ${Object.keys(updates).join(', ')}.`);
      pushToast({ type: 'success', title: 'Project Updated' });
    },
    [projects, isDemoMode, recordAudit, pushToast]
  );

  // --- Per-Project Road Camera / Footage Source Selection (BUG 2 Fix) ---
  const selectSourceForProject = useCallback(
    async (projectId: string, source: ActiveCameraSource) => {
      const key = projectId || 'ALL';
      setSelectedSourceByProject((prev) => {
        const next = { ...prev, [key]: source };
        if (typeof window !== 'undefined') {
          localStorage.setItem(STORAGE_KEYS.cameraSources, JSON.stringify(next));
        }
        return next;
      });

      if (key !== 'ALL' && source.cameraId) {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === key
              ? { ...p, selectedCameraId: source.cameraId, updatedAt: new Date().toISOString() }
              : p
          )
        );
        if (!isDemoMode) {
          const targetProj = projects.find((p) => p.id === key);
          if (targetProj) {
            void roadshadowFetch('/api/workspace/projects', {
              method: 'POST',
              isDemoMode: false,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ ...targetProj, selectedCameraId: source.cameraId }),
            }).catch(() => {});
          }
        }
      }
    },
    [isDemoMode, projects]
  );

  const clearSourceForProject = useCallback((projectId: string) => {
    const key = projectId || 'ALL';
    setSelectedSourceByProject((prev) => {
      const next = { ...prev };
      delete next[key];
      if (typeof window !== 'undefined') {
        localStorage.setItem(STORAGE_KEYS.cameraSources, JSON.stringify(next));
      }
      return next;
    });
  }, []);

  const deleteProject = useCallback(
    async (id: string) => {
      if (!isDemoMode) {
        const resp = await roadshadowFetch(`/api/workspace/projects/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          isDemoMode: false,
        });
        if (!resp.ok) throw new Error('Failed to delete project from SQLite.');
      }
      setProjects((prev) => prev.filter((p) => p.id !== id));
      setLocations((prev) => prev.filter((l) => l.projectId !== id));
      setCameras((prev) => prev.filter((c) => c.projectId !== id));
      setVideos((prev) => prev.filter((v) => v.projectId !== id));
      setVideoAnalyses((prev) => prev.filter((a) => a.projectId !== id));
      setProcessingJobs((prev) => prev.filter((j) => j.projectId !== id));
      setConflictEvents((prev) => prev.filter((e) => e.projectId !== id));
      setRecommendations((prev) => prev.filter((r) => r.projectId !== id));
      setReports((prev) => prev.filter((r) => r.projectId !== id));
      if (selectedProjectId === id) setSelectedProjectId('ALL');
      await recordAudit('PROJECT_DELETED', 'Project', id, 'Deleted project and strictly scoped child entities.');
      pushToast({ type: 'info', title: 'Project Deleted' });
    },
    [isDemoMode, selectedProjectId, setSelectedProjectId, recordAudit, pushToast]
  );

  // --- Locations CRUD ---
  const createLocation = useCallback(
    async (input: Omit<RoadLocation, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => {
      if (!currentUser) throw new Error('Authentication required.');
      const id = sanitizeFirestoreId(`loc_${Date.now()}`);
      const nowIso = new Date().toISOString();
      const record: RoadLocation = {
        ...input,
        id,
        ownerId: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      if (!isDemoMode) {
        const resp = await roadshadowFetch('/api/workspace/locations', {
          method: 'POST',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(record),
        });
        if (!resp.ok) throw new Error('Failed to save location to SQLite.');
      }
      setLocations((prev) => [record, ...prev]);
      await recordAudit('LOCATION_CREATED', 'Location', id, `Registered location "${input.name}".`);
      pushToast({ type: 'success', title: 'Location Added', description: input.name });
      return record;
    },
    [currentUser, isDemoMode, recordAudit, pushToast]
  );

  const updateLocation = useCallback(
    async (id: string, updates: Partial<RoadLocation>) => {
      const existing = locations.find((l) => l.id === id);
      const updated = existing ? { ...existing, ...updates, updatedAt: new Date().toISOString() } : null;
      if (updated) {
        setLocations((prev) => prev.map((l) => (l.id === id ? updated : l)));
      }
      if (!isDemoMode && updated) {
        const resp = await roadshadowFetch('/api/workspace/locations', {
          method: 'POST',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updated),
        });
        if (!resp.ok) throw new Error('Failed to update location in SQLite.');
      }
      pushToast({ type: 'success', title: 'Location Updated' });
    },
    [locations, isDemoMode, pushToast]
  );

  const deleteLocation = useCallback(
    async (id: string) => {
      if (!isDemoMode) {
        const resp = await roadshadowFetch(`/api/workspace/locations/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          isDemoMode: false,
        });
        if (!resp.ok) throw new Error('Failed to delete location from SQLite.');
      }
      setLocations((prev) => prev.filter((l) => l.id !== id));
      await recordAudit('LOCATION_DELETED', 'Location', id, 'Removed location record.');
      pushToast({ type: 'info', title: 'Location Removed' });
    },
    [isDemoMode, recordAudit, pushToast]
  );

  // --- Cameras CRUD ---
  const createCamera = useCallback(
    async (input: Omit<Camera, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => {
      if (!currentUser) throw new Error('Authentication required.');
      const id = sanitizeFirestoreId(`cam_${Date.now()}`);
      const nowIso = new Date().toISOString();
      const record: Camera = {
        ...input,
        id,
        ownerId: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      if (!isDemoMode) {
        const resp = await roadshadowFetch('/api/workspace/cameras', {
          method: 'POST',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(record),
        });
        if (!resp.ok) throw new Error('Failed to save camera to SQLite.');
      }
      setCameras((prev) => [record, ...prev]);
      await recordAudit('CAMERA_CREATED', 'Camera', id, `Added camera "${input.name}".`);
      pushToast({ type: 'success', title: 'Camera Registered', description: input.name });
      return record;
    },
    [currentUser, isDemoMode, recordAudit, pushToast]
  );

  const updateCamera = useCallback(
    async (id: string, updates: Partial<Camera>) => {
      const existing = cameras.find((c) => c.id === id);
      const updated = existing ? { ...existing, ...updates, updatedAt: new Date().toISOString() } : null;
      if (updated) {
        setCameras((prev) => prev.map((c) => (c.id === id ? updated : c)));
      }
      if (!isDemoMode && updated) {
        const resp = await roadshadowFetch('/api/workspace/cameras', {
          method: 'POST',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updated),
        });
        if (!resp.ok) throw new Error('Failed to update camera in SQLite.');
      }
      pushToast({ type: 'success', title: 'Camera Updated' });
    },
    [cameras, isDemoMode, pushToast]
  );

  const deleteCamera = useCallback(
    async (id: string) => {
      if (!isDemoMode) {
        const resp = await roadshadowFetch(`/api/workspace/cameras/${encodeURIComponent(id)}`, {
          method: 'DELETE',
          isDemoMode: false,
        });
        if (!resp.ok) throw new Error('Failed to delete camera from SQLite.');
      }
      setCameras((prev) => prev.filter((c) => c.id !== id));
      await recordAudit('CAMERA_DELETED', 'Camera', id, 'Removed camera record.');
      pushToast({ type: 'info', title: 'Camera Removed' });
    },
    [isDemoMode, recordAudit, pushToast]
  );

  // --- Video Upload + Processing Job + Detected Events Registration ---
  const registerUploadedVideoAndResults = useCallback(
    async (payload: {
      video: VideoRecord;
      job: ProcessingJob;
      events: ConflictEvent[];
      mode?: 'create' | 'update';
    }) => {
      const { video, job, events } = payload;
      setVideos((prev) => [video, ...prev.filter((v) => v.id !== video.id)]);
      if (job.id) {
        setProcessingJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
      }
      if (events.length > 0) {
        setConflictEvents((prev) => {
          const newIds = new Set(events.map((e) => e.id));
          return [...events, ...prev.filter((e) => !newIds.has(e.id))];
        });
      }

      const notifSeverity: AppNotification['severity'] =
        job.status === 'Failed'
          ? 'warning'
          : job.status === 'Cancelled'
            ? 'info'
            : events.some((e) => e.riskCategory === 'Critical')
              ? 'critical'
              : 'success';

      const notifMessage =
        job.status === 'Failed'
          ? job.errorMessage || 'AI video analysis could not complete. The uploaded video remains safely stored in your project.'
          : job.status === 'Cancelled'
            ? 'Analysis job was cancelled. The uploaded video remains saved in your project.'
            : video.geminiAnalysis
              ? `${video.geminiAnalysis.events.length} timeline observation(s) and ${events.length} safety conflict(s) identified via ${job.modelVersion}.`
              : `${events.length} potential conflict event(s) identified via ${job.modelVersion}.`;

      const notif: AppNotification = {
        id: sanitizeFirestoreId(`notif_${Date.now()}`),
        userId: video.ownerId,
        title: `Analysis ${job.status}: ${video.title}`,
        message: notifMessage.slice(0, 500),
        severity: notifSeverity,
        read: false,
        linkPath: `/video-analysis/${video.id}`,
        createdAt: new Date().toISOString(),
      };
      if (job.id) {
        setNotifications((prev) => [notif, ...prev]);
      }

      if (!isDemoMode) {
        const resp = await roadshadowFetch('/api/workspace/videos', {
          method: 'POST',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ video, job: job.id ? job : undefined, events }),
        });
        if (!resp.ok) {
          const errBody = await resp.json().catch(() => ({}));
          throw new Error(errBody.error || 'Failed to save video analysis to SQLite.');
        }
        if (job.id) {
          await roadshadowFetch('/api/workspace/notifications', {
            method: 'POST',
            isDemoMode: false,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(notif),
          }).catch(() => {});
        }
        await hydrateWorkspaceFromServer();
      }

      if (job.id) {
        await recordAudit(
          'VIDEO_PROCESSED',
          'Video',
          video.id,
          `Job ${job.id} finished with status ${job.status} (${job.engineMode}, ${events.length} conflict events).`
        );
      }
    },
    [isDemoMode, hydrateWorkspaceFromServer, recordAudit]
  );

  // --- Remove Analysis Only (preserves original!) OR Explicitly Confirmed Original Video Delete ---
  const deleteVideo = useCallback(
    async (
      videoId: string,
      opts: { analysisOnly?: boolean; confirmOriginalDelete?: boolean } = {}
    ) => {
      const target = videos.find((v) => v.id === videoId);
      if (!target) return;

      if (opts.analysisOnly) {
        if (!isDemoMode) {
          const resp = await roadshadowFetch(
            `/api/workspace/videos/${encodeURIComponent(videoId)}/analysis`,
            { method: 'DELETE', isDemoMode: false }
          );
          if (!resp.ok) throw new Error('Failed to remove analysis data from SQLite.');
        }
        setVideos((prev) =>
          prev.map((v) =>
            v.id === videoId
              ? {
                  ...v,
                  status: 'Uploaded',
                  annotatedVideoUrl: undefined,
                  tracks: [],
                  detections: [],
                  trajectories: [],
                }
              : v
          )
        );
        setVideoAnalyses((prev) => prev.filter((a) => a.videoId !== videoId && a.id !== videoId));
        setConflictEvents((prev) => prev.filter((e) => e.videoId !== videoId));
        await recordAudit(
          'ANALYSIS_DELETED',
          'Video',
          videoId,
          `Removed analysis/annotated output for "${target.title}"; original video preserved.`
        );
        pushToast({
          type: 'info',
          title: 'Analysis Cleared (Original Preserved)',
          description: `${target.fileName} remains stored in ROADSHADOW_DATA/videos/originals/.`,
        });
        return;
      }

      if (!isDemoMode) {
        if (!opts.confirmOriginalDelete) {
          throw new Error('Explicit user confirmation is required to delete an original video.');
        }
        const resp = await roadshadowFetch(
          `/api/workspace/videos/${encodeURIComponent(videoId)}?confirmOriginalDelete=true`,
          { method: 'DELETE', isDemoMode: false }
        );
        if (!resp.ok) throw new Error('Failed to delete original video from local storage and SQLite.');
      } else if (target.fileUrl.startsWith('/api/uploads/files/')) {
        const encodedName = target.fileUrl.slice('/api/uploads/files/'.length).split('?')[0];
        await roadshadowFetch(`/api/uploads/files/${encodedName}`, {
          method: 'DELETE',
          isDemoMode,
          demoRole: currentUser?.role,
        }).catch(() => {});
      }

      setVideos((prev) => prev.filter((v) => v.id !== videoId));
      setVideoAnalyses((prev) => prev.filter((a) => a.videoId !== videoId && a.id !== videoId));
      setProcessingJobs((prev) => prev.filter((j) => j.videoId !== videoId));
      setConflictEvents((prev) => prev.filter((e) => e.videoId !== videoId));

      await recordAudit('VIDEO_DELETED', 'Video', videoId, `Removed video "${target.title}" and scoped jobs/events.`);
      pushToast({ type: 'info', title: 'Video Removed', description: target.title });
    },
    [videos, isDemoMode, currentUser?.role, recordAudit, pushToast]
  );

  const hydrateFullVideoAnalysis = useCallback(
    async (videoId: string) => {
      if (!videoId || isDemoMode) return;
      try {
        const resp = await roadshadowFetch(`/api/analyses/${encodeURIComponent(videoId)}`, {
          isDemoMode,
          demoRole: currentUser?.role,
        });
        if (!resp.ok) return;
        const data = (await resp.json()) as {
          annotatedVideoUrl?: string;
          calibration?: VideoRecord['calibration'];
          cvConfig?: VideoRecord['cvConfig'];
          geminiAnalysis?: VideoRecord['geminiAnalysis'];
          detectionsSummary?: VideoRecord['detectionsSummary'];
          tracks?: VideoRecord['tracks'];
          detections?: VideoRecord['detections'];
          trajectories?: VideoRecord['trajectories'];
          conflicts?: VideoRecord['conflicts'];
          unusualActivities?: VideoRecord['unusualActivities'];
          trafficIntervals?: VideoRecord['trafficIntervals'];
          coverage?: VideoRecord['coverage'];
          aiSummary?: VideoRecord['aiSummary'];
          thresholds?: VideoRecord['thresholds'];
        };
        setVideos((prev) =>
          prev.map((v) =>
            v.id === videoId
              ? {
                  ...v,
                  annotatedVideoUrl: data.annotatedVideoUrl ?? v.annotatedVideoUrl,
                  calibration: data.calibration ?? v.calibration,
                  cvConfig: data.cvConfig ?? v.cvConfig,
                  geminiAnalysis: data.geminiAnalysis ?? v.geminiAnalysis,
                  detectionsSummary: data.detectionsSummary ?? v.detectionsSummary,
                  tracks: data.tracks && data.tracks.length > 0 ? data.tracks : v.tracks,
                  detections:
                    data.detections && data.detections.length > 0 ? data.detections : v.detections,
                  trajectories:
                    data.trajectories && data.trajectories.length > 0
                      ? data.trajectories
                      : v.trajectories,
                  conflicts:
                    data.conflicts && data.conflicts.length > 0 ? data.conflicts : v.conflicts,
                  unusualActivities:
                    data.unusualActivities && data.unusualActivities.length > 0
                      ? data.unusualActivities
                      : v.unusualActivities,
                  trafficIntervals:
                    data.trafficIntervals && data.trafficIntervals.length > 0
                      ? data.trafficIntervals
                      : v.trafficIntervals,
                  coverage: data.coverage ?? v.coverage,
                  aiSummary: data.aiSummary ?? v.aiSummary,
                  thresholds: data.thresholds ?? v.thresholds,
                }
              : v
          )
        );
      } catch {
        // Ignore if full analysis JSON is not stored locally
      }
    },
    [isDemoMode, currentUser?.role]
  );

  // --- Retry CV / Gemini Analysis on an Existing Uploaded Video Without Re-Uploading ---
  const retryVideoAnalysis = useCallback(
    async (
      videoId: string,
      onProgress?: (job: ProcessingJob) => void,
      analysisQuality?: AnalysisQualityMode,
      engineMode?: 'CV_SERVICE' | 'GEMINI_AI'
    ): Promise<{ ok: boolean; status: string; error?: string; job?: ProcessingJob }> => {
      if (retryingVideoIdsRef.current.has(videoId)) {
        return {
          ok: false,
          status: 'Processing',
          error: 'An AI analysis job is already running for this video.',
        };
      }
      const target = videos.find((v) => v.id === videoId);
      if (!target || !currentUser) {
        return { ok: false, status: 'Failed', error: 'Video record not found.' };
      }
      if (!target.fileUrl.startsWith('/api/uploads/files/')) {
        return {
          ok: false,
          status: 'Failed',
          error: 'Retry is only available for videos uploaded to server storage.',
        };
      }

      retryingVideoIdsRef.current.add(videoId);
      try {
        const existingJob = processingJobs
          .filter((j) => j.videoId === videoId)
          .sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || ''))[0];
        const requestedQuality: AnalysisQualityMode =
          analysisQuality || existingJob?.analysisQuality || 'balanced';
        const requestedEngine: 'CV_SERVICE' | 'GEMINI_AI' =
          engineMode ||
          (existingJob?.engineMode === 'CV_SERVICE' || existingJob?.engineMode === 'GEMINI_AI'
            ? existingJob.engineMode
            : serverHealth.cvWorker?.workerReachable
              ? 'CV_SERVICE'
              : 'GEMINI_AI');

        // Prefer targeted server /retry endpoint so completed segments are preserved and only failed segments re-run
        let res: Response | null = null;
        if (existingJob?.id) {
          const retryResp = await roadshadowFetch(`/api/processing/jobs/${existingJob.id}/retry`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            isDemoMode,
            demoRole: currentUser.role,
            body: JSON.stringify({
              analysisQuality: requestedQuality,
              engineMode: requestedEngine,
            }),
          });
          if (retryResp.status !== 404) {
            res = retryResp;
          }
        }

        if (!res) {
          res = await roadshadowFetch('/api/processing/jobs', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            isDemoMode,
            demoRole: currentUser.role,
            body: JSON.stringify({
              videoId: target.id,
              projectId: target.projectId,
              locationId: target.locationId,
              fileUrl: target.fileUrl,
              durationSec: target.durationSec || 0,
              occurredAtIso: `${target.recordingDate}T${target.recordingTime}:00.000Z`,
              analysisQuality: requestedQuality,
              engineMode: requestedEngine,
              forceRefresh: target.status === 'Completed',
            }),
          });
        }

        const data = await res.json();
        if (!res.ok) {
          const msg = data.error || 'Could not start AI analysis job.';
          pushToast({ type: 'error', title: 'Retry Failed', description: msg });
          return { ok: false, status: 'Failed', error: msg };
        }

        const jobId = data.job.id as string;
        let finalJob = data.job;
        onProgress?.(finalJob);
        for (let attempt = 0; attempt < 240; attempt += 1) {
          await new Promise((r) => setTimeout(r, 800));
          const poll = await roadshadowFetch(`/api/processing/jobs/${jobId}`, {
            isDemoMode,
            demoRole: currentUser.role,
          });
          if (!poll.ok) continue;
          const polled = await poll.json();
          finalJob = polled.job;
          onProgress?.(finalJob);
          if (
            finalJob.status === 'Completed' ||
            finalJob.status === 'Failed' ||
            finalJob.status === 'Cancelled'
          ) {
            break;
          }
        }

        const nowIso = new Date().toISOString();
        const rp = finalJob.resultPayload;
        const updatedVideo: VideoRecord = {
          ...target,
          status: finalJob.status,
          errorMessage: finalJob.status === 'Completed' ? undefined : finalJob.errorMessage,
          ...(rp?.videoMetadata?.width ? { width: rp.videoMetadata.width } : {}),
          ...(rp?.videoMetadata?.height ? { height: rp.videoMetadata.height } : {}),
          ...(rp?.videoMetadata?.fps ? { fps: rp.videoMetadata.fps } : {}),
          ...(rp?.videoMetadata?.duration ? { durationSec: rp.videoMetadata.duration } : {}),
          annotatedVideoUrl: rp?.annotatedVideoUrl ?? target.annotatedVideoUrl,
          calibration: rp?.calibration ?? target.calibration,
          cvConfig: rp?.cvConfig ?? target.cvConfig,
          geminiAnalysis: rp?.geminiAnalysis ?? target.geminiAnalysis,
          detectionsSummary: rp?.detectionsSummary ?? target.detectionsSummary,
          tracks: rp?.tracks ?? target.tracks,
          conflicts: rp?.conflicts ?? target.conflicts,
          unusualActivities: rp?.unusualActivities ?? target.unusualActivities,
          trafficIntervals: rp?.trafficIntervals ?? target.trafficIntervals,
          coverage: rp?.coverage ?? target.coverage,
          aiSummary: rp?.aiSummary ?? target.aiSummary,
          thresholds: rp?.thresholds ?? target.thresholds,
          detections: rp?.detections ?? target.detections,
          trajectories: rp?.trajectories ?? target.trajectories,
          updatedAt: nowIso,
        };
        const jobRecord: ProcessingJob = {
          id: finalJob.id,
          videoId: target.id,
          projectId: target.projectId,
          ownerId: currentUser.uid,
          status: finalJob.status,
          progress: finalJob.progress ?? 0,
          stageMessage: finalJob.stageMessage,
          analysisQuality: finalJob.analysisQuality || requestedQuality,
          engineMode: finalJob.engineMode || 'GEMINI_AI',
          modelVersion: finalJob.modelVersion || 'gemini-3.1-flash-lite',
          analyzedFrames: finalJob.analyzedFrames || 0,
          processingTimeMs: finalJob.processingTimeMs || 0,
          detectedObjectCount: finalJob.detectedObjectCount || 0,
          trackingCount: finalJob.trackingCount || 0,
          conflictCount: finalJob.conflictCount || 0,
          warnings: finalJob.warnings || [],
          errorMessage: finalJob.errorMessage,
          segments: finalJob.segments,
          timings: finalJob.timings,
          createdAt: finalJob.createdAt || nowIso,
          updatedAt: nowIso,
        };

        await registerUploadedVideoAndResults({
          video: updatedVideo,
          job: jobRecord,
          events: finalJob.resultPayload?.events || [],
          mode: 'update',
        });

        if (finalJob.status === 'Completed') {
          pushToast({
            type: 'success',
            title: 'AI Video Analysis Completed',
            description: `${rp?.geminiAnalysis?.events?.length ?? 0} timeline observation(s) and ${finalJob.conflictCount || 0} safety event(s) saved.`,
          });
          return { ok: true, status: 'Completed', job: jobRecord };
        }
        pushToast({
          type: 'warning',
          title: 'AI Analysis Failed',
          description: finalJob.errorMessage || 'Gemini AI video analysis could not complete.',
        });
        return { ok: false, status: finalJob.status, error: finalJob.errorMessage, job: jobRecord };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Retry request failed.';
        pushToast({ type: 'error', title: 'Retry Error', description: msg });
        return { ok: false, status: 'Failed', error: msg };
      } finally {
        retryingVideoIdsRef.current.delete(videoId);
      }
    },
    [videos, processingJobs, currentUser, isDemoMode, registerUploadedVideoAndResults, pushToast]
  );

  // --- Human Validation of Conflict Events (Never overwrites originalConflictType!) ---
  const reviewConflictEvent = useCallback(
    async (
      eventId: string,
      updates: {
        validationStatus: ValidationStatus;
        conflictType: ConflictType;
        analystNotes?: string;
      }
    ) => {
      if (!currentUser) return;
      const nowIso = new Date().toISOString();
      setConflictEvents((prev) =>
        prev.map((ev) =>
          ev.id === eventId
            ? {
                ...ev,
                validationStatus: updates.validationStatus,
                conflictType: updates.conflictType,
                analystNotes: updates.analystNotes,
                reviewedBy: currentUser.displayName,
                updatedAt: nowIso,
              }
            : ev
        )
      );

      if (!isDemoMode) {
        await roadshadowFetch(`/api/workspace/events/${encodeURIComponent(eventId)}`, {
          method: 'PATCH',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            validationStatus: updates.validationStatus,
            conflictType: updates.conflictType,
            analystNotes: updates.analystNotes,
            reviewedBy: currentUser.displayName,
          }),
        });
      }

      await recordAudit(
        'EVENT_REVIEWED',
        'ConflictEvent',
        eventId,
        `Updated validation status to "${updates.validationStatus}" and classification to "${updates.conflictType}".`
      );
      pushToast({
        type: 'success',
        title: 'Event Validation Saved',
        description: `Status set to ${updates.validationStatus}. Original AI output preserved.`,
      });
    },
    [currentUser, isDemoMode, recordAudit, pushToast]
  );

  const saveEventAiExplanation = useCallback(
    (eventId: string, explanationText: string) => {
      setConflictEvents((prev) =>
        prev.map((ev) => (ev.id === eventId ? { ...ev, aiExplanation: explanationText } : ev))
      );
    },
    []
  );

  // --- Conflict Fingerprint Investigation Status ---
  const updateFingerprintStatus = useCallback(
    async (
      fingerprintId: string,
      status: ConflictFingerprint['investigationStatus']
    ) => {
      setFingerprintStatuses((prev) => {
        const next = { ...prev, [fingerprintId]: status };
        if (typeof window !== 'undefined') {
          localStorage.setItem('roadshadow_fp_statuses_v2', JSON.stringify(next));
        }
        return next;
      });
      await recordAudit(
        'FINGERPRINT_STATUS_UPDATED',
        'ConflictFingerprint',
        fingerprintId,
        `Changed investigation status to "${status}".`
      );
      pushToast({
        type: 'success',
        title: 'Fingerprint Status Updated',
        description: `Pattern marked as ${status}.`,
      });
    },
    [recordAudit, pushToast]
  );

  // --- Recommendations ---
  const createRecommendation = useCallback(
    async (input: Omit<SafetyRecommendation, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => {
      if (!currentUser) throw new Error('Authentication required.');
      const id = sanitizeFirestoreId(`rec_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`);
      const nowIso = new Date().toISOString();
      const record: SafetyRecommendation = {
        ...input,
        id,
        ownerId: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      if (!isDemoMode) {
        const resp = await roadshadowFetch('/api/workspace/recommendations', {
          method: 'POST',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(record),
        });
        if (!resp.ok) throw new Error('Failed to save recommendation to SQLite.');
      }
      setRecommendations((prev) => [record, ...prev]);
      await recordAudit('RECOMMENDATION_CREATED', 'SafetyRecommendation', id, input.title);
      pushToast({ type: 'success', title: 'Recommendation Saved', description: input.title });
      return record;
    },
    [currentUser, isDemoMode, recordAudit, pushToast]
  );

  const updateRecommendationStatus = useCallback(
    async (id: string, status: SafetyRecommendation['status']) => {
      const existing = recommendations.find((r) => r.id === id);
      const updated = existing ? { ...existing, status, updatedAt: new Date().toISOString() } : null;
      if (updated) {
        setRecommendations((prev) => prev.map((r) => (r.id === id ? updated : r)));
      }
      if (!isDemoMode && updated) {
        await roadshadowFetch('/api/workspace/recommendations', {
          method: 'POST',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(updated),
        });
      }
      await recordAudit('RECOMMENDATION_UPDATED', 'SafetyRecommendation', id, `Status -> ${status}`);
      pushToast({ type: 'success', title: 'Recommendation Updated', description: `Status: ${status}` });
    },
    [recommendations, isDemoMode, recordAudit, pushToast]
  );

  // --- Reports ---
  const createReport = useCallback(
    async (input: Omit<SafetyReport, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>) => {
      if (!currentUser) throw new Error('Authentication required.');
      const id = sanitizeFirestoreId(`rep_${Date.now()}`);
      const nowIso = new Date().toISOString();
      const record: SafetyReport = {
        ...input,
        id,
        ownerId: currentUser.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      if (!isDemoMode) {
        const resp = await roadshadowFetch('/api/workspace/reports', {
          method: 'POST',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...record, createdByName: currentUser.displayName }),
        });
        if (!resp.ok) throw new Error('Failed to save report to SQLite.');
      }
      setReports((prev) => [record, ...prev]);
      await recordAudit('REPORT_CREATED', 'SafetyReport', id, input.title);
      pushToast({ type: 'success', title: 'Report Generated', description: input.title });
      return record;
    },
    [currentUser, isDemoMode, recordAudit, pushToast]
  );

  // --- Notifications ---
  const markNotificationRead = useCallback(
    async (id: string) => {
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
      if (!isDemoMode) {
        await roadshadowFetch(`/api/workspace/notifications/${encodeURIComponent(id)}/read`, {
          method: 'POST',
          isDemoMode: false,
        }).catch(() => {});
      }
    },
    [isDemoMode]
  );

  const markAllNotificationsRead = useCallback(async () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    if (!isDemoMode) {
      for (const n of notifications.filter((item) => !item.read)) {
        await roadshadowFetch(`/api/workspace/notifications/${encodeURIComponent(n.id)}/read`, {
          method: 'POST',
          isDemoMode: false,
        }).catch(() => {});
      }
    }
    pushToast({ type: 'info', title: 'All Notifications Marked Read' });
  }, [isDemoMode, notifications, pushToast]);

  // --- User Management (RBAC) ---
  const updateUserRole = useCallback(
    async (uid: string, role: UserRole) => {
      if (currentUser?.role !== 'ADMINISTRATOR') {
        pushToast({ type: 'error', title: 'Permission Denied', description: 'Only administrators can change user roles.' });
        return;
      }
      setUsers((prev) => prev.map((u) => (u.uid === uid ? { ...u, role } : u)));
      if (!isDemoMode) {
        await roadshadowFetch(`/api/workspace/users/${encodeURIComponent(uid)}/role`, {
          method: 'PATCH',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role }),
        });
      }
      await recordAudit('USER_ROLE_CHANGED', 'User', uid, `Updated role to ${role}.`);
      pushToast({ type: 'success', title: 'User Role Updated', description: `Role changed to ${role}.` });
    },
    [currentUser?.role, isDemoMode, recordAudit, pushToast]
  );

  // --- Workspace Settings ---
  const updateWorkspaceSettings = useCallback(
    async (next: { riskBands: RiskBandConfig; maxUploadMb: number }) => {
      setSettings(next);
      if (!isDemoMode && currentUser) {
        await roadshadowFetch('/api/workspace/settings', {
          method: 'PUT',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(next),
        });
      }
      await recordAudit('SETTINGS_UPDATED', 'WorkspaceSetting', 'workspace', 'Updated provisional risk bands and upload limits.');
      pushToast({ type: 'success', title: 'Workspace Settings Saved' });
    },
    [isDemoMode, currentUser, recordAudit, pushToast]
  );

  // --- ROADSHOW 3.0: 3D Scenes & Validation Lab Missed Events ---
  const saveRoad3DScene = useCallback(
    async (scene: Road3DSceneSpec): Promise<Road3DSceneSpec> => {
      const now = new Date().toISOString();
      const record: Road3DSceneSpec = {
        ...scene,
        ownerId: scene.ownerId || currentUser?.uid || 'local-user',
        createdAt: scene.createdAt || now,
        updatedAt: now,
      };
      setRoad3dScenes((prev) => {
        const exists = prev.some((s) => s.id === record.id);
        return exists ? prev.map((s) => (s.id === record.id ? record : s)) : [record, ...prev];
      });
      if (!isDemoMode && currentUser) {
        await roadshadowFetch('/api/workspace/3d-scenes', {
          method: 'POST',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(record),
        });
      }
      await recordAudit('3D_SCENE_SAVED', 'Road3DScene', record.id, `Saved 3D reconstruction "${record.title}".`);
      pushToast({ type: 'success', title: '3D Scene Saved', description: record.title });
      return record;
    },
    [currentUser, isDemoMode, recordAudit, pushToast]
  );

  const deleteRoad3DScene = useCallback(
    async (sceneId: string) => {
      setRoad3dScenes((prev) => prev.filter((s) => s.id !== sceneId));
      if (!isDemoMode && currentUser) {
        await roadshadowFetch(`/api/workspace/3d-scenes/${encodeURIComponent(sceneId)}`, {
          method: 'DELETE',
          isDemoMode: false,
        });
      }
      pushToast({ type: 'info', title: '3D Scene Removed' });
    },
    [currentUser, isDemoMode, pushToast]
  );

  const addMissedEvent = useCallback(
    async (
      input: Omit<MissedEventRecord, 'id' | 'loggedByUid' | 'loggedByName' | 'createdAt'>
    ): Promise<MissedEventRecord> => {
      const record: MissedEventRecord = {
        ...input,
        id: `missed_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        loggedByUid: currentUser?.uid || 'local-user',
        loggedByName: currentUser?.displayName || currentUser?.email || 'Analyst',
        createdAt: new Date().toISOString(),
      };
      setMissedEvents((prev) => [record, ...prev]);
      if (!isDemoMode && currentUser) {
        await roadshadowFetch('/api/workspace/missed-events', {
          method: 'POST',
          isDemoMode: false,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(record),
        });
      }
      pushToast({
        type: 'info',
        title: 'Missed Event Logged',
        description: `${record.conflictType} at ${record.timestampSec.toFixed(1)}s added to Validation Lab.`,
      });
      return record;
    },
    [currentUser, isDemoMode, pushToast]
  );

  const deleteMissedEvent = useCallback(
    async (missedId: string) => {
      setMissedEvents((prev) => prev.filter((m) => m.id !== missedId));
      if (!isDemoMode && currentUser) {
        await roadshadowFetch(`/api/workspace/missed-events/${encodeURIComponent(missedId)}`, {
          method: 'DELETE',
          isDemoMode: false,
        });
      }
      pushToast({ type: 'info', title: 'Missed Event Removed' });
    },
    [currentUser, isDemoMode, pushToast]
  );

  const value: RoadshadowContextValue = {
    authLoading,
    firebaseUser,
    currentUser,
    isDemoMode,
    enterDemoMode,
    exitDemoMode,
    switchDemoRole,
    resetDemoDataset,
    loginWithGoogle,
    loginWithEmail,
    registerWithEmail,
    loginWithLocalEmail,
    registerWithLocalEmail,
    refreshWorkspaceFromServer,
    requestPasswordReset,
    refreshVerificationStatus,
    logout,
    updateCurrentUserProfile,
    selectedProjectId,
    setSelectedProjectId,
    selectedSourceByProject,
    selectSourceForProject,
    clearSourceForProject,
    globalSearch,
    setGlobalSearch,
    serverHealth,
    refreshServerHealth,
    projects,
    locations,
    cameras,
    videos: hydratedVideos,
    processingJobs,
    conflictEvents,
    conflictFingerprints,
    recommendations,
    reports,
    notifications,
    users,
    auditLogs,
    settings,
    road3dScenes,
    missedEvents,
    createProject,
    updateProject,
    deleteProject,
    createLocation,
    updateLocation,
    deleteLocation,
    createCamera,
    updateCamera,
    deleteCamera,
    registerUploadedVideoAndResults,
    deleteVideo,
    retryVideoAnalysis,
    hydrateFullVideoAnalysis,
    reviewConflictEvent,
    saveEventAiExplanation,
    updateFingerprintStatus,
    createRecommendation,
    updateRecommendationStatus,
    createReport,
    markNotificationRead,
    markAllNotificationsRead,
    updateUserRole,
    updateWorkspaceSettings,
    saveRoad3DScene,
    deleteRoad3DScene,
    addMissedEvent,
    deleteMissedEvent,
    toasts,
    pushToast,
    dismissToast,
  };

  return (
    <RoadshadowContext.Provider value={value}>
      {children}
    </RoadshadowContext.Provider>
  );
}

export function useRoadshadow(): RoadshadowContextValue {
  const ctx = useContext(RoadshadowContext);
  if (!ctx) {
    throw new Error('useRoadshadow must be used within RoadshadowProvider');
  }
  return ctx;
}
