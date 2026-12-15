import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { LocalFilesystemStorageProvider, resolveConfinedPath } from './localStorageManager';
import { SqliteDatabaseService } from './sqliteDb';
import { BackupManager } from './backupManager';
import { TunnelManager } from './tunnelManager';
import type { PlatformRuntimeModes } from './providers';

export interface RouteAuthContext {
  authenticated: boolean;
  isDemoSession: boolean;
  uid: string;
  email: string | null;
  emailVerified: boolean;
  role: 'ADMINISTRATOR' | 'ANALYST' | 'VIEWER';
  isAdmin: boolean;
}

export interface WorkspaceRouterDeps {
  runtimeModes: PlatformRuntimeModes;
  storageProvider: LocalFilesystemStorageProvider;
  sqliteDb: SqliteDatabaseService;
  backupManager: BackupManager;
  tunnelManager: TunnelManager;
  requireAuth: (
    allowedRoles?: Array<'ADMINISTRATOR' | 'ANALYST' | 'VIEWER'>
  ) => (req: Request & { authContext?: RouteAuthContext }, res: Response, next: NextFunction) => void;
  requireAuthOrMediaToken: (
    req: Request & { authContext?: RouteAuthContext },
    res: Response,
    next: NextFunction
  ) => void;
  createMediaToken: (ctx: RouteAuthContext) => string;
  getQueueSummary: () => {
    mode: 'local' | 'cloud';
    maxConcurrent: number;
    activeJobId: string | null;
    queuedJobIds: string[];
  };
  probeCvWorkerHealth: (force?: boolean) => Promise<Record<string, unknown>>;
  getFfmpegExecutable?: () => string | null;
  recordSystemError: (msg: string) => void;
  getRecentSystemErrors: () => Array<{ timestamp: string; message: string }>;
}

const registerSchema = z.object({
  displayName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  password: z.string().min(8).max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email().max(180),
  password: z.string().min(1).max(128),
});

export function createWorkspaceRouter(deps: WorkspaceRouterDeps) {
  const router = express.Router();
  const {
    runtimeModes,
    storageProvider,
    sqliteDb,
    backupManager,
    tunnelManager,
    requireAuth,
    requireAuthOrMediaToken,
    createMediaToken,
    getQueueSummary,
    probeCvWorkerHealth,
    recordSystemError,
    getRecentSystemErrors,
  } = deps;

  // Simple in-memory rate limiter for local auth endpoints (anti-brute force)
  const authAttempts = new Map<string, { count: number; resetAt: number }>();
  const checkAuthRate = (ip: string): boolean => {
    const now = Date.now();
    const cur = authAttempts.get(ip);
    if (!cur || now > cur.resetAt) {
      authAttempts.set(ip, { count: 1, resetAt: now + 60_000 });
      return true;
    }
    if (cur.count >= 25) return false;
    cur.count += 1;
    return true;
  };

  // --- Local Authentication (SQLite scrypt + cryptographic bearer tokens, 100% offline capable) ---
  router.post('/api/auth/local/register', (req, res) => {
    if (!checkAuthRate(req.ip || 'local')) {
      res.status(429).json({ error: 'Too many registration attempts. Please wait a minute.' });
      return;
    }
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide valid display name, email, and password (8+ chars).' });
      return;
    }
    try {
      const { user, token, expiresAt } = sqliteDb.registerLocalUser(parsed.data);
      sqliteDb.ensureStarterWorkspaceForUser(user.uid);
      const { org, membership } = sqliteDb.phase6.ensureUserOrganisation(user.uid);
      const authCtx: RouteAuthContext = {
        authenticated: true,
        isDemoSession: false,
        uid: user.uid,
        email: user.email,
        emailVerified: true,
        role: user.role,
        isAdmin: user.role === 'ADMINISTRATOR',
      };
      res.status(201).json({
        token,
        expiresAt,
        mediaToken: createMediaToken(authCtx),
        user: {
          uid: user.uid,
          email: user.email,
          displayName: user.display_name,
          role: user.role,
          orgId: org.id,
          orgRole: membership.orgRole,
          orgName: org.name,
          authProvider: user.auth_provider,
          notifyCriticalEvents: Boolean(user.notify_critical_events),
          notifyJobCompletion: Boolean(user.notify_job_completion),
          notifyWeeklySummary: Boolean(user.notify_weekly_summary),
          createdAt: user.created_at,
          updatedAt: user.updated_at,
        },
      });
    } catch (err) {
      res.status(409).json({
        error: err instanceof Error ? err.message : 'Unable to register local account.',
      });
    }
  });

  router.post('/api/auth/local/login', (req, res) => {
    if (!checkAuthRate(req.ip || 'local')) {
      res.status(429).json({ error: 'Too many login attempts. Please wait a minute.' });
      return;
    }
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Provide a valid email and password.' });
      return;
    }
    try {
      const { user, token, expiresAt } = sqliteDb.loginLocalUser(
        parsed.data.email,
        parsed.data.password
      );
      sqliteDb.ensureStarterWorkspaceForUser(user.uid);
      const { org, membership } = sqliteDb.phase6.ensureUserOrganisation(user.uid);
      const authCtx: RouteAuthContext = {
        authenticated: true,
        isDemoSession: false,
        uid: user.uid,
        email: user.email,
        emailVerified: true,
        role: user.role,
        isAdmin: user.role === 'ADMINISTRATOR',
      };
      res.json({
        token,
        expiresAt,
        mediaToken: createMediaToken(authCtx),
        user: {
          uid: user.uid,
          email: user.email,
          displayName: user.display_name,
          role: user.role,
          orgId: org.id,
          orgRole: membership.orgRole,
          orgName: org.name,
          authProvider: user.auth_provider,
          notifyCriticalEvents: Boolean(user.notify_critical_events),
          notifyJobCompletion: Boolean(user.notify_job_completion),
          notifyWeeklySummary: Boolean(user.notify_weekly_summary),
          createdAt: user.created_at,
          updatedAt: user.updated_at,
        },
      });
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid credentials.' });
    }
  });

  router.post('/api/auth/local/logout', (req, res) => {
    const authHeader = req.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      sqliteDb.revokeLocalSession(authHeader.slice(7).trim());
    }
    res.json({ loggedOut: true });
  });

  router.get('/api/auth/session', requireAuth(), (req: Request & { authContext?: RouteAuthContext }, res) => {
    const ctx = req.authContext!;
    let userRow = ctx.isDemoSession ? null : sqliteDb.getUserByUid(ctx.uid);
    if (!ctx.isDemoSession && !userRow) {
      userRow = sqliteDb.ensureUserRecord({
        uid: ctx.uid,
        email: ctx.email || `${ctx.uid}@roadshadow.local`,
        displayName: ctx.email?.split('@')[0] || 'Road Safety Analyst',
        role: ctx.role,
        authProvider: 'firebase',
        emailVerified: ctx.emailVerified,
      });
    }
    if (!ctx.isDemoSession) {
      sqliteDb.ensureStarterWorkspaceForUser(ctx.uid);
    }
    const orgInfo = !ctx.isDemoSession ? sqliteDb.phase6.ensureUserOrganisation(ctx.uid) : null;
    res.json({
      authenticated: true,
      isDemoSession: ctx.isDemoSession,
      mediaToken: createMediaToken(ctx),
      user: userRow
        ? {
            uid: userRow.uid,
            email: userRow.email,
            displayName: userRow.display_name,
            photoURL: userRow.photo_url || undefined,
            role: userRow.role,
            orgId: orgInfo?.org.id,
            orgRole: orgInfo?.membership.orgRole,
            orgName: orgInfo?.org.name,
            notifyCriticalEvents: Boolean(userRow.notify_critical_events),
            notifyJobCompletion: Boolean(userRow.notify_job_completion),
            notifyWeeklySummary: Boolean(userRow.notify_weekly_summary),
            createdAt: userRow.created_at,
            updatedAt: userRow.updated_at,
          }
        : null,
    });
  });

  // --- SQLite Workspace Hydration & CRUD ---
  router.get(
    '/api/workspace/bootstrap',
    requireAuth(),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      if (ctx.isDemoSession) {
        res.json({ mode: 'demo', mediaToken: createMediaToken(ctx) });
        return;
      }
      sqliteDb.ensureStarterWorkspaceForUser(ctx.uid);
      const snapshot = sqliteDb.getWorkspaceSnapshot(ctx.uid, ctx.isAdmin);
      res.json({
        mode: 'sqlite',
        databaseMode: runtimeModes.databaseMode,
        storageMode: runtimeModes.storageMode,
        mediaToken: createMediaToken(ctx),
        ...snapshot,
      });
    }
  );

  router.patch(
    '/api/workspace/profile',
    requireAuth(),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      if (ctx.isDemoSession) {
        res.json({ ok: true });
        return;
      }
      const b = req.body || {};
      const updated = sqliteDb.updateUserProfile(ctx.uid, {
        displayName: typeof b.displayName === 'string' ? b.displayName.slice(0, 120) : undefined,
        photoURL: typeof b.photoURL === 'string' ? b.photoURL.slice(0, 512) : undefined,
        notifyCriticalEvents:
          typeof b.notifyCriticalEvents === 'boolean' ? b.notifyCriticalEvents : undefined,
        notifyJobCompletion:
          typeof b.notifyJobCompletion === 'boolean' ? b.notifyJobCompletion : undefined,
        notifyWeeklySummary:
          typeof b.notifyWeeklySummary === 'boolean' ? b.notifyWeeklySummary : undefined,
      });
      res.json({ user: updated });
    }
  );

  router.patch(
    '/api/workspace/users/:uid/role',
    requireAuth(['ADMINISTRATOR']),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const role = String(req.body?.role || '');
      if (!['ADMINISTRATOR', 'ANALYST', 'VIEWER'].includes(role)) {
        res.status(400).json({ error: 'Invalid role specified.' });
        return;
      }
      sqliteDb.updateUserRole(
        req.params.uid,
        role as 'ADMINISTRATOR' | 'ANALYST' | 'VIEWER'
      );
      res.json({ updated: true });
    }
  );

  router.post(
    '/api/workspace/projects',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      const b = req.body || {};
      if (!b.id || !b.name) {
        res.status(400).json({ error: 'Project id and name are required.' });
        return;
      }
      sqliteDb.upsertProject({
        id: String(b.id),
        ownerId: ctx.uid,
        name: String(b.name).slice(0, 120),
        locationSummary: b.locationSummary ? String(b.locationSummary).slice(0, 200) : undefined,
        selectedCameraId: b.selectedCameraId ? String(b.selectedCameraId).slice(0, 128) : undefined,
        description: String(b.description || '').slice(0, 1000),
        startDate: String(b.startDate || new Date().toISOString().slice(0, 10)),
        endDate: b.endDate ? String(b.endDate) : undefined,
        status: String(b.status || 'Active'),
        createdAt: b.createdAt ? String(b.createdAt) : undefined,
      });
      res.status(201).json({ saved: true });
    }
  );

  router.delete(
    '/api/workspace/projects/:id',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      try {
        const deleted = sqliteDb.deleteProject(req.params.id, ctx.uid, ctx.isAdmin);
        res.json({ deleted });
      } catch {
        res.status(403).json({ error: 'Forbidden' });
      }
    }
  );

  router.post(
    '/api/workspace/locations',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      const b = req.body || {};
      if (!b.id || !b.projectId || !b.name) {
        res.status(400).json({ error: 'Location id, projectId, and name are required.' });
        return;
      }
      sqliteDb.upsertLocation({
        id: String(b.id),
        projectId: String(b.projectId),
        ownerId: ctx.uid,
        name: String(b.name).slice(0, 140),
        address: String(b.address || '').slice(0, 260),
        city: String(b.city || '').slice(0, 100),
        state: String(b.state || '').slice(0, 100),
        country: String(b.country || 'India').slice(0, 100),
        latitude: typeof b.latitude === 'number' ? b.latitude : 0,
        longitude: typeof b.longitude === 'number' ? b.longitude : 0,
        locationType: String(b.locationType || 'Intersection').slice(0, 80),
        description: String(b.description || '').slice(0, 1000),
      });
      res.status(201).json({ saved: true });
    }
  );

  router.delete(
    '/api/workspace/locations/:id',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      try {
        res.json({ deleted: sqliteDb.deleteLocation(req.params.id, ctx.uid, ctx.isAdmin) });
      } catch {
        res.status(403).json({ error: 'Forbidden' });
      }
    }
  );

  router.post(
    '/api/workspace/cameras',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      const b = req.body || {};
      if (!b.id || !b.projectId || !b.locationId || !b.name) {
        res.status(400).json({ error: 'Camera id, projectId, locationId, and name are required.' });
        return;
      }
      sqliteDb.upsertCamera({
        id: String(b.id),
        projectId: String(b.projectId),
        locationId: String(b.locationId),
        ownerId: ctx.uid,
        name: String(b.name).slice(0, 120),
        cameraType: String(b.cameraType || 'Fixed CCTV').slice(0, 80),
        direction: String(b.direction || 'All Approaches').slice(0, 80),
        resolution: String(b.resolution || '1920x1080').slice(0, 40),
        frameRate: typeof b.frameRate === 'number' ? b.frameRate : undefined,
        installationDate: b.installationDate ? String(b.installationDate) : undefined,
        status: String(b.status || 'Active'),
        description: String(b.description || '').slice(0, 800),
        rtspAdapterEnabled: Boolean(b.rtspAdapterEnabled),
      });
      res.status(201).json({ saved: true });
    }
  );

  router.delete(
    '/api/workspace/cameras/:id',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      try {
        res.json({ deleted: sqliteDb.deleteCamera(req.params.id, ctx.uid, ctx.isAdmin) });
      } catch {
        res.status(403).json({ error: 'Forbidden' });
      }
    }
  );

  router.post(
    '/api/workspace/videos',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      const b = req.body || {};
      const video = b.video;
      const job = b.job;
      const events = Array.isArray(b.events) ? b.events : [];
      if (!video?.id || !video?.projectId || !video?.locationId || !video?.cameraId) {
        res.status(400).json({ error: 'Incomplete video metadata payload.' });
        return;
      }
      try {
        const storedName = video.storedFileName || (video.fileUrl ? decodeURIComponent(path.basename(String(video.fileUrl))) : undefined);
        const resolvedOriginal = storedName ? storageProvider.resolveOriginalVideo(storedName) : null;
        sqliteDb.upsertVideoRecord({
          ...video,
          ownerId: ctx.uid,
          storedFilename: storedName,
          storagePath: resolvedOriginal || video.storagePath,
          posterPath: video.posterUrl
            ? storageProvider.resolveScreenshotOrThumbnail(
                decodeURIComponent(path.basename(String(video.posterUrl)))
              ) || undefined
            : undefined,
          annotatedVideoPath: video.annotatedVideoUrl
            ? storageProvider.resolveProcessedVideo(
                decodeURIComponent(path.basename(String(video.annotatedVideoUrl)))
              ) || undefined
            : undefined,
        });

        if (job?.id) {
          sqliteDb.upsertProcessingJob({
            id: String(job.id),
            videoId: String(video.id),
            projectId: String(video.projectId),
            locationId: String(video.locationId),
            ownerId: ctx.uid,
            fileUrl: String(video.fileUrl),
            durationSec: Number(video.durationSec || 0),
            status: String(job.status || video.status),
            progress: Number(job.progress || 100),
            stageMessage: job.stageMessage,
            engineMode: String(job.engineMode || 'CV_SERVICE'),
            analysisQuality: job.analysisQuality || 'balanced',
            modelVersion: String(job.modelVersion || 'YOLOv8 + ByteTrack'),
            analyzedFrames: Number(job.analyzedFrames || 0),
            processingTimeMs: Number(job.processingTimeMs || 0),
            detectedObjectCount: Number(job.detectedObjectCount || 0),
            trackingCount: Number(job.trackingCount || 0),
            conflictCount: Number(job.conflictCount || events.length || 0),
            warnings: Array.isArray(job.warnings) ? job.warnings : [],
            timingsJson: job.timings,
            errorMessage: job.errorMessage,
          });
        }

        if (String(video.status) === 'Completed') {
          sqliteDb.saveVideoAnalysisAndConflicts({
            videoId: String(video.id),
            jobId: String(job?.id || `job_${video.id}`),
            projectId: String(video.projectId),
            ownerId: ctx.uid,
            modelVersion: String(job?.modelVersion || 'YOLOv8 + ByteTrack'),
            engineMode: String(job?.engineMode || 'CV_SERVICE'),
            calibration: video.calibration,
            cvConfig: video.cvConfig,
            thresholds: video.thresholds,
            detectionsSummary: video.detectionsSummary,
            tracks: video.tracks || [],
            detections: video.detections || [],
            trajectories: video.trajectories || [],
            unusualActivities: video.unusualActivities || [],
            trafficIntervals: video.trafficIntervals || [],
            coverage: video.coverage,
            aiSummary: video.aiSummary,
            geminiAnalysis: video.geminiAnalysis,
            events,
          });
        }

        res.status(201).json({ saved: true, videoId: video.id });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to save video workspace record.';
        recordSystemError(msg);
        res.status(500).json({ error: msg });
      }
    }
  );

  // Delete ONLY the analysis & annotated file — NEVER deletes user's original video!
  router.delete(
    '/api/workspace/videos/:videoId/analysis',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    async (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      try {
        const { annotatedPath } = sqliteDb.deleteAnalysisOnly(req.params.videoId, ctx.uid, ctx.isAdmin);
        if (annotatedPath && fs.existsSync(annotatedPath)) {
          await fs.promises.unlink(annotatedPath).catch(() => {});
        }
        res.json({ deletedAnalysisOnly: true, originalVideoPreserved: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error';
        res.status(msg === 'FORBIDDEN' ? 403 : msg === 'NOT_FOUND' ? 404 : 500).json({ error: msg });
      }
    }
  );

  // Delete original video + associated metadata ONLY when explicitly confirmed by caller
  router.delete(
    '/api/workspace/videos/:videoId',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    async (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      if (req.query.confirmOriginalDelete !== 'true') {
        res.status(400).json({
          error: 'Explicit confirmation (?confirmOriginalDelete=true) is required to delete an original video.',
        });
        return;
      }
      try {
        const paths = sqliteDb.deleteVideoAndMetadata(req.params.videoId, ctx.uid, ctx.isAdmin);
        for (const p of [paths.storagePath, paths.annotatedPath, paths.posterPath]) {
          if (p && fs.existsSync(p)) {
            await fs.promises.unlink(p).catch(() => {});
          }
        }
        res.json({ deleted: true });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error';
        res.status(msg === 'FORBIDDEN' ? 403 : msg === 'NOT_FOUND' ? 404 : 500).json({ error: msg });
      }
    }
  );

  router.patch(
    '/api/workspace/events/:eventId',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      const b = req.body || {};
      try {
        const updated = sqliteDb.reviewConflictEvent(req.params.eventId, ctx.uid, ctx.isAdmin, {
          validationStatus: String(b.validationStatus || 'Verified'),
          conflictType: String(b.conflictType || 'Other potential conflict'),
          analystNotes: b.analystNotes ? String(b.analystNotes).slice(0, 1000) : undefined,
          reviewedBy: String(b.reviewedBy || ctx.email || ctx.uid),
        });
        res.json({ updated });
      } catch {
        res.status(403).json({ error: 'Forbidden' });
      }
    }
  );

  router.post(
    '/api/workspace/reports',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    async (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      const b = req.body || {};
      if (!b.id || !b.projectId || !b.title) {
        res.status(400).json({ error: 'Report id, projectId, and title are required.' });
        return;
      }
      const jsonSaved = await storageProvider.saveReportArtifact(
        String(b.id),
        'json',
        JSON.stringify(b, null, 2)
      );
      sqliteDb.upsertReport({
        id: String(b.id),
        projectId: String(b.projectId),
        ownerId: ctx.uid,
        videoId: b.videoId ? String(b.videoId) : undefined,
        title: String(b.title),
        reportType: String(b.reportType || 'Safety Audit'),
        dateRangeStart: String(b.dateRangeStart || ''),
        dateRangeEnd: String(b.dateRangeEnd || ''),
        summary: String(b.summary || ''),
        aiExecutiveSummary: b.aiExecutiveSummary ? String(b.aiExecutiveSummary) : undefined,
        metricsSnapshot: b.metricsSnapshot || {},
        includedLocationIds: Array.isArray(b.includedLocationIds) ? b.includedLocationIds : [],
        jsonPath: jsonSaved.fullPath,
        createdByName: String(b.createdByName || ctx.email || ctx.uid),
        createdAt: b.createdAt ? String(b.createdAt) : undefined,
      });
      res.status(201).json({ saved: true });
    }
  );

  // Persist generated PDF / CSV / JSON artifact into ROADSHADOW_DATA/reports/{pdf,csv,json}/
  router.post(
    '/api/workspace/reports/:reportId/artifacts/:format',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    async (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      const fmt = req.params.format;
      if (fmt !== 'pdf' && fmt !== 'csv' && fmt !== 'json') {
        res.status(400).json({ error: 'Invalid report format.' });
        return;
      }
      const report = sqliteDb.getReportRow(req.params.reportId);
      if (report && !ctx.isAdmin && String(report.owner_id) !== ctx.uid) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      const rawContent = req.body?.contentBase64
        ? Buffer.from(String(req.body.contentBase64), 'base64')
        : String(req.body?.contentText || '');
      if (!rawContent || rawContent.length === 0) {
        res.status(400).json({ error: 'Empty report artifact content.' });
        return;
      }
      const saved = await storageProvider.saveReportArtifact(req.params.reportId, fmt, rawContent);
      if (report) {
        sqliteDb.updateReportArtifactPath(req.params.reportId, fmt, saved.fullPath);
      }
      res.status(201).json({ saved: true, fileName: saved.fileName, sizeBytes: saved.sizeBytes });
    }
  );

  router.get(
    '/api/reports/:reportId/download/:format',
    requireAuthOrMediaToken,
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      const fmt = req.params.format;
      if (fmt !== 'pdf' && fmt !== 'csv' && fmt !== 'json') {
        res.status(400).json({ error: 'Unsupported report format.' });
        return;
      }
      const row = sqliteDb.getReportRow(req.params.reportId);
      if (row && !ctx.isAdmin && String(row.owner_id) !== ctx.uid) {
        res.status(403).json({ error: 'Access denied to this report.' });
        return;
      }
      const filePath = storageProvider.resolveReportArtifact(req.params.reportId, fmt);
      if (!filePath) {
        res.status(404).json({ error: 'Report artifact not found on local storage.' });
        return;
      }
      res.download(filePath);
    }
  );

  router.delete(
    '/api/workspace/reports/:reportId',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    async (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      try {
        const deleted = sqliteDb.deleteReport(req.params.reportId, ctx.uid, ctx.isAdmin);
        await storageProvider.cleanupSelectiveArtifacts({ reportIds: [req.params.reportId] });
        res.json({ deleted });
      } catch {
        res.status(403).json({ error: 'Forbidden' });
      }
    }
  );

  router.post(
    '/api/workspace/recommendations',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      const b = req.body || {};
      if (!b.id || !b.projectId || !b.title) {
        res.status(400).json({ error: 'Recommendation id, projectId, and title required.' });
        return;
      }
      sqliteDb.upsertRecommendation({
        ...b,
        ownerId: ctx.uid,
      });
      res.status(201).json({ saved: true });
    }
  );

  // --- ROADSHOW 3.0: Unified Pipeline Summary by Video ID ---
  router.get(
    '/api/workspace/pipeline-summary/:videoId',
    requireAuth(),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      const vidId = req.params.videoId;
      if (ctx.isDemoSession) {
        res.json({ mode: 'demo', videoId: vidId });
        return;
      }
      const videoRow = sqliteDb.getVideoById(vidId);
      if (!videoRow) {
        res.status(404).json({ error: 'Video record not found.' });
        return;
      }
      if (!ctx.isAdmin && String(videoRow.owner_id) !== ctx.uid) {
        res.status(403).json({ error: 'Access denied to this video.' });
        return;
      }
      const snapshot = sqliteDb.getWorkspaceSnapshot(ctx.uid, ctx.isAdmin);
      const events = (snapshot.conflictEvents as Array<{ videoId?: string }>).filter(
        (e) => e.videoId === vidId
      );
      const scenes = sqliteDb
        .listRoad3DScenesForUser(ctx.uid, ctx.isAdmin)
        .filter((s) => s.videoId === vidId);
      const roadDefects = sqliteDb.listRoadDefectsForUser(ctx.uid, ctx.isAdmin, vidId);
      const trafficAnalytics = sqliteDb.listTrafficAnalyticsForUser(ctx.uid, ctx.isAdmin, vidId);
      const riskAssessments = sqliteDb
        .listRiskAssessmentsForUser(ctx.uid, ctx.isAdmin)
        .filter((r) => r.videoId === vidId);
      const reports = (snapshot.reports as Array<{ videoId?: string; id?: string }>).filter(
        (r) => r.videoId === vidId || String(r.id || '').includes(vidId)
      );

      res.json({
        mode: 'sqlite',
        videoId: vidId,
        eventCount: events.length,
        scene3d: scenes[0] ?? null,
        roadDefectsCount: roadDefects.length,
        trafficAnalytics: trafficAnalytics[0] ?? null,
        riskAssessment: riskAssessments[0] ?? null,
        reports,
      });
    }
  );

  // --- ROADSHOW 3.0: 3D Conflict Scenes & Validation Lab Missed Events ---
  router.get(
    '/api/workspace/3d-scenes',
    requireAuth(),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      if (ctx.isDemoSession) {
        res.json({ scenes: [] });
        return;
      }
      res.json({ scenes: sqliteDb.listRoad3DScenesForUser(ctx.uid, ctx.isAdmin) });
    }
  );

  router.post(
    '/api/workspace/3d-scenes',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      if (ctx.isDemoSession) {
        res.status(201).json({ saved: true, scene: req.body });
        return;
      }
      const b = req.body || {};
      if (!b.id || !b.projectId || !b.title) {
        res.status(400).json({ error: '3D scene id, projectId, and title are required.' });
        return;
      }
      const scene = sqliteDb.upsertRoad3DScene({
        ...b,
        ownerId: ctx.uid,
      });
      res.status(201).json({ saved: true, scene });
    }
  );

  router.delete(
    '/api/workspace/3d-scenes/:sceneId',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      if (ctx.isDemoSession) {
        res.json({ deleted: true });
        return;
      }
      try {
        const deleted = sqliteDb.deleteRoad3DScene(req.params.sceneId, ctx.uid, ctx.isAdmin);
        res.json({ deleted });
      } catch {
        res.status(403).json({ error: 'Forbidden' });
      }
    }
  );

  router.get(
    '/api/workspace/missed-events',
    requireAuth(),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      if (ctx.isDemoSession) {
        res.json({ missedEvents: [] });
        return;
      }
      res.json({ missedEvents: sqliteDb.listMissedEventsForUser(ctx.uid, ctx.isAdmin) });
    }
  );

  router.post(
    '/api/workspace/missed-events',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      const b = req.body || {};
      if (!b.id || !b.projectId || !b.videoId) {
        res.status(400).json({ error: 'Missed event id, projectId, and videoId are required.' });
        return;
      }
      if (ctx.isDemoSession) {
        res.status(201).json({ saved: true, missedEvent: b });
        return;
      }
      const saved = sqliteDb.upsertMissedEvent({
        id: String(b.id),
        projectId: String(b.projectId),
        videoId: String(b.videoId),
        locationId: String(b.locationId || ''),
        ownerId: ctx.uid,
        timestampSec: Number(b.timestampSec || 0),
        roadUsers: Array.isArray(b.roadUsers) ? b.roadUsers.map(String) : ['person'],
        conflictType: String(b.conflictType || 'Other potential conflict'),
        lightingCondition: String(b.lightingCondition || 'unspecified'),
        description: String(b.description || ''),
        loggedByUid: ctx.uid,
        loggedByName: String(b.loggedByName || ctx.email || 'Analyst'),
        createdAt: b.createdAt ? String(b.createdAt) : undefined,
      });
      sqliteDb.appendAuditLog({
        id: `aud_missed_${Date.now()}`,
        actorId: ctx.uid,
        actorName: String(ctx.email || ctx.uid),
        actorRole: ctx.role,
        action: 'Missed event logged (Validation Lab)',
        targetType: 'video',
        targetId: String(b.videoId),
        details: `${saved.conflictType} at ${saved.timestampSec.toFixed(1)}s`,
      });
      res.status(201).json({ saved: true, missedEvent: saved });
    }
  );

  router.delete(
    '/api/workspace/missed-events/:missedId',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      if (ctx.isDemoSession) {
        res.json({ deleted: true });
        return;
      }
      try {
        const deleted = sqliteDb.deleteMissedEvent(req.params.missedId, ctx.uid, ctx.isAdmin);
        res.json({ deleted });
      } catch {
        res.status(403).json({ error: 'Forbidden' });
      }
    }
  );

  router.post(
    '/api/workspace/notifications',
    requireAuth(),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      const b = req.body || {};
      if (!b.id || !b.title) {
        res.status(400).json({ error: 'Notification id and title required.' });
        return;
      }
      sqliteDb.saveNotification({
        id: String(b.id),
        userId: ctx.uid,
        title: String(b.title),
        message: String(b.message || ''),
        severity: String(b.severity || 'info'),
        read: Boolean(b.read),
        linkPath: b.linkPath ? String(b.linkPath) : undefined,
        createdAt: b.createdAt ? String(b.createdAt) : undefined,
      });
      res.status(201).json({ saved: true });
    }
  );

  router.post(
    '/api/workspace/notifications/:id/read',
    requireAuth(),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      sqliteDb.markNotificationRead(req.params.id, req.authContext!.uid);
      res.json({ ok: true });
    }
  );

  router.put(
    '/api/workspace/settings',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      const b = req.body || {};
      sqliteDb.saveSettings(ctx.uid, {
        lowMax: Number(b.riskBands?.lowMax ?? 25),
        mediumMax: Number(b.riskBands?.mediumMax ?? 50),
        highMax: Number(b.riskBands?.highMax ?? 75),
        maxUploadMb: Number(b.maxUploadMb ?? 250),
        processingDevice: String(b.processingDevice || 'auto'),
        autoBackupEnabled: b.autoBackupEnabled !== false,
        storageRoot: storageProvider.getRootDir(),
      });
      res.json({ saved: true });
    }
  );

  router.post(
    '/api/workspace/audit',
    requireAuth(),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      const b = req.body || {};
      sqliteDb.appendAuditLog({
        id: String(b.id || `aud_${Date.now()}`),
        actorId: ctx.uid,
        actorName: String(b.actorName || ctx.email || ctx.uid),
        actorRole: ctx.role,
        action: String(b.action || 'EVENT'),
        targetType: String(b.targetType || 'System'),
        targetId: String(b.targetId || '-'),
        details: String(b.details || '').slice(0, 500),
      });
      res.status(201).json({ logged: true });
    }
  );

  // --- Protected Evidence Screenshots Endpoint (ownership verified) ---
  router.get(
    '/api/evidence/screenshots/:fileName',
    requireAuthOrMediaToken,
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const safeName = path.basename(req.params.fileName);
      if (!/^[a-zA-Z0-9_.\-]+\.(jpg|jpeg|png)$/i.test(safeName)) {
        res.status(400).json({ error: 'Invalid screenshot identifier.' });
        return;
      }
      const ctx = req.authContext!;
      const evMatch = safeName.match(/^(?:ev|ua)_(.+?)_\d+\.(?:jpg|jpeg|png)$/i);
      if (evMatch?.[1]) {
        const dbVid = sqliteDb.getVideoById(evMatch[1]);
        if (dbVid && String(dbVid.owner_id) !== ctx.uid && !ctx.isAdmin) {
          res.status(403).json({ error: 'Access denied to this evidence frame.' });
          return;
        }
      }
      const inspMatch = safeName.match(/^insp_(.+?)_\d+\.(?:jpg|jpeg|png|webp)$/i);
      if (inspMatch?.[1] && !ctx.isDemoSession) {
        try {
          const { org, membership } = sqliteDb.phase6.ensureUserOrganisation(ctx.uid);
          sqliteDb.phase6.getInspectionTaskDetail(inspMatch[1], org.id, membership.orgRole === 'SUPER_ADMIN');
        } catch {
          res.status(403).json({ error: 'Access denied to this inspection photograph.' });
          return;
        }
      }
      const resolved = storageProvider.resolveScreenshotOrThumbnail(safeName);
      if (!resolved) {
        res.status(404).json({ error: 'Evidence screenshot not found.' });
        return;
      }
      res.sendFile(resolved);
    }
  );

  // --- Storage Management, DB Health, Queue, Backups & Optional Remote Access ---
  router.get(
    '/api/system/health',
    requireAuth(),
    async (req: Request & { authContext?: RouteAuthContext }, res) => {
      const ctx = req.authContext!;
      const [storageTelemetry, dbHealth, cvWorker, tunnel, reconciliation] = await Promise.all([
        storageProvider.getStorageTelemetry(),
        Promise.resolve(sqliteDb.getHealth()),
        probeCvWorkerHealth(req.query.refresh === '1'),
        tunnelManager.getStatus(),
        backupManager.reconcileLibraryWithDisk(null),
      ]);

      const backups = sqliteDb.listBackupsHistory();
      const appCfg = sqliteDb.getAppSettings(ctx.uid);
      const userSnap = sqliteDb.getWorkspaceSnapshot(ctx.uid, ctx.isAdmin);
      const dirs = storageProvider.getDirs();
      const processedFiles = (await fs.promises.readdir(dirs.videosProcessed).catch(() => [])).filter(
        (f) => f.endsWith('.mp4')
      );
      const tempFiles = await fs.promises.readdir(dirs.videosTemporary).catch(() => []);
      const screenshotFiles = (await fs.promises.readdir(dirs.evidenceScreenshots).catch(() => [])).filter(
        (f) => /\.(jpg|jpeg|png)$/i.test(f)
      );

      res.json({
        modes: runtimeModes,
        storage: storageTelemetry,
        database: dbHealth,
        queue: getQueueSummary(),
        cvWorker,
        hardware: {
          platform: process.platform,
          arch: process.arch,
          cpuCount: os.cpus().length,
          totalMemoryMb: Math.round(os.totalmem() / (1024 * 1024)),
          freeMemoryMb: Math.round(os.freemem() / (1024 * 1024)),
          processingDevicePreference: appCfg.processingDevice,
        },
        tunnel,
        backups: {
          history: backups,
          lastBackup: backups[0] || null,
          autoBackupEnabled: appCfg.autoBackupEnabled,
          progress: backupManager.getProgress(),
        },
        cloudBackup: backupManager.getCloudStatus(),
        reconciliation,
        userVideoCount: userSnap.videos.length,
        artifacts: {
          processedFiles,
          tempFilesCount: tempFiles.length,
          screenshotFilesCount: screenshotFiles.length,
        },
        recentErrors: getRecentSystemErrors(),
      });
    }
  );

  router.post(
    '/api/system/storage-root',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    async (req: Request & { authContext?: RouteAuthContext }, res) => {
      const newPath = String(req.body?.rootDir || '').trim();
      if (!newPath) {
        res.status(400).json({ error: 'Provide a valid directory path (e.g. D:\\ROADSHADOW_DATA).' });
        return;
      }
      try {
        const telemetry = await storageProvider.setRootDir(newPath);
        sqliteDb.setStorageMetadata('storage_root', {
          rootDir: telemetry.rootDir,
          changedBy: req.authContext!.uid,
          updatedAt: new Date().toISOString(),
        });
        res.json({ updated: true, storage: telemetry });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to switch storage directory.';
        recordSystemError(msg);
        res.status(400).json({ error: msg });
      }
    }
  );

  router.post(
    '/api/system/cleanup',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    async (req, res) => {
      const b = req.body || {};
      const result = await storageProvider.cleanupSelectiveArtifacts({
        temporary: Boolean(b.temporary),
        processedFilenames: Array.isArray(b.processedFilenames) ? b.processedFilenames : [],
        screenshotFilenames: Array.isArray(b.screenshotFilenames) ? b.screenshotFilenames : [],
        reportIds: Array.isArray(b.reportIds) ? b.reportIds : [],
        archiveOriginalFilename:
          typeof b.archiveOriginalFilename === 'string' ? b.archiveOriginalFilename : undefined,
      });
      const storage = await storageProvider.getStorageTelemetry();
      res.json({ ...result, storage });
    }
  );

  router.get('/api/system/backups', requireAuth(), (_req, res) => {
    res.json({ backups: sqliteDb.listBackupsHistory() });
  });

  router.post(
    '/api/system/backups',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    async (req: Request & { authContext?: RouteAuthContext }, res) => {
      const b = req.body || {};
      try {
        const created = await backupManager.createBackup({
          ownerId: req.authContext!.uid,
          backupType: 'manual',
          includeReports: b.includeReports !== false,
          includeEvidence: Boolean(b.includeEvidence),
          includeOriginals: Boolean(b.includeOriginals),
          selectedEvidenceFiles: Array.isArray(b.selectedEvidenceFiles)
            ? b.selectedEvidenceFiles
            : undefined,
          notes: typeof b.notes === 'string' ? b.notes.slice(0, 300) : undefined,
          customTargetDir:
            typeof b.customTargetDir === 'string' && b.customTargetDir.trim()
              ? b.customTargetDir.trim()
              : undefined,
        });
        res.status(201).json({ backup: created });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Backup creation failed.';
        recordSystemError(msg);
        res.status(500).json({ error: msg });
      }
    }
  );

  router.post(
    '/api/system/reconcile',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    async (_req, res) => {
      try {
        const result = await backupManager.reconcileLibraryWithDisk(
          deps.getFfmpegExecutable?.() ?? null
        );
        res.json({ reconciliation: result });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Library reconciliation failed.';
        recordSystemError(msg);
        res.status(500).json({ error: msg });
      }
    }
  );

  router.post(
    '/api/system/backups/:backupId/verify',
    requireAuth(),
    async (req, res) => {
      const verification = await backupManager.verifyBackup(req.params.backupId);
      res.json(verification);
    }
  );

  router.post(
    '/api/system/backups/:backupId/restore',
    requireAuth(['ADMINISTRATOR']),
    async (req: Request & { authContext?: RouteAuthContext }, res) => {
      try {
        const restored = await backupManager.restoreBackup(
          req.params.backupId,
          req.authContext!.uid,
          deps.getFfmpegExecutable?.() ?? null
        );
        res.json(restored);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Restore failed.';
        recordSystemError(msg);
        res.status(400).json({ error: msg });
      }
    }
  );

  router.post(
    '/api/system/tunnel/start',
    requireAuth(['ADMINISTRATOR']),
    async (_req, res) => {
      const status = await tunnelManager.start();
      res.json({ tunnel: status });
    }
  );

  router.post(
    '/api/system/tunnel/stop',
    requireAuth(['ADMINISTRATOR']),
    async (_req, res) => {
      tunnelManager.stop();
      res.json({ tunnel: await tunnelManager.getStatus() });
    }
  );

  return router;
}
