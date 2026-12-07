import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import express from 'express';
import multer from 'multer';
import type { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { canPerformOrgAction, validateCoordinates } from '../engine/validation';
import type { OrgPermissionAction } from '../engine/validation';
import type { RouteAuthContext } from './workspaceRoutes';
import { SqliteDatabaseService } from './sqliteDb';
import { LocalFilesystemStorageProvider, sanitizeSafeSegment } from './localStorageManager';
import type {
  IncidentPriority,
  IncidentRecord,
  IncidentStatus,
  InspectionEvidenceStage,
  InspectionTaskStatus,
  OrgRole,
  OrganisationType,
  VideoSourceType,
} from '../types/roadshadow';

export interface Phase6RouterDeps {
  sqliteDb: SqliteDatabaseService;
  storageProvider: LocalFilesystemStorageProvider;
  requireAuth: (
    allowedRoles?: Array<'ADMINISTRATOR' | 'ANALYST' | 'VIEWER'>
  ) => (req: Request & { authContext?: RouteAuthContext }, res: Response, next: NextFunction) => void;
  getQueueSummary: () => {
    mode: 'local' | 'cloud';
    maxConcurrent: number;
    activeJobId: string | null;
    queuedJobIds: string[];
  };
  probeCvWorkerHealth: (force?: boolean) => Promise<Record<string, unknown>>;
  getRecentSystemErrors: () => Array<{ timestamp: string; message: string }>;
  isBlockedHost: (hostname: string) => boolean;
}

const ORG_ROLES: OrgRole[] = [
  'SUPER_ADMIN',
  'ORGANISATION_ADMIN',
  'INCIDENT_REVIEWER',
  'FIELD_INSPECTOR',
  'ANALYST',
  'VIEWER',
];

const ORG_TYPES: OrganisationType[] = [
  'Municipal authority',
  'Highway operator',
  'Traffic management organisation',
  'Road inspection agency',
  'Private infrastructure operator',
];

const SOURCE_TYPES: VideoSourceType[] = [
  'Uploaded video',
  'Uploaded image',
  'Authorised CCTV stream',
  'RTSP stream',
  'Dashcam / mobile survey',
  'Other configured source',
];

const createSourceSchema = z.object({
  id: z.string().max(120).optional(),
  projectId: z.string().min(1).max(120),
  locationId: z.string().max(120).optional(),
  cameraId: z.string().max(120).optional(),
  sourceName: z.string().trim().min(2).max(120),
  sourceType: z.enum(SOURCE_TYPES as [VideoSourceType, ...VideoSourceType[]]),
  permissionStatus: z.enum(['AUTHORISED', 'PENDING_AUTHORISATION', 'REVOKED']).optional(),
  config: z
    .object({
      protocol: z.enum(['rtsp', 'rtsps', 'file', 'http']).optional(),
      streamHost: z.string().max(180).optional(),
      streamPort: z.number().int().min(1).max(65535).optional(),
      streamPath: z.string().max(240).optional(),
      hasCredentials: z.boolean().optional(),
      inferenceFps: z.number().min(0.2).max(30).optional(),
      maxResolutionWidth: z.number().int().min(320).max(3840).optional(),
    })
    .optional(),
});

const createIncidentSchema = z.object({
  sourceEventId: z.string().min(1).max(160),
  sourceEventTable: z.enum(['conflict_events', 'road_defects', 'traffic_analytics', 'risk_assessments']),
  videoId: z.string().max(120).optional(),
  projectId: z.string().min(1).max(120),
  locationId: z.string().max(120).optional(),
  incidentType: z.string().trim().min(2).max(120),
  title: z.string().trim().min(3).max(180),
  description: z.string().trim().min(3).max(1500),
  aiConfidence: z.number().min(0).max(1).nullable().optional(),
  severity: z.enum(['low', 'medium', 'high', 'critical']),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  assignedDepartment: z.string().max(120).optional(),
  assignedToUid: z.string().max(120).nullable().optional(),
  assignedToName: z.string().max(120).nullable().optional(),
  timestampSec: z.number().nullable().optional(),
  evidenceUrls: z.array(z.string().max(400)).max(12).optional(),
  trackIds: z.array(z.string().max(80)).max(24).optional(),
  humanNotes: z.string().max(1500).optional(),
});

const updateIncidentSchema = z.object({
  status: z
    .enum([
      'NEW',
      'UNDER REVIEW',
      'VERIFIED',
      'ACTION REQUIRED',
      'ASSIGNED',
      'IN PROGRESS',
      'RESOLVED',
      'CLOSED',
      'REJECTED',
      'FALSE POSITIVE',
    ])
    .optional(),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']).optional(),
  assignedDepartment: z.string().max(120).optional(),
  assignedToUid: z.string().max(120).nullable().optional(),
  assignedToName: z.string().max(120).nullable().optional(),
  humanNotes: z.string().max(1500).optional(),
  resolutionNotes: z.string().max(1500).optional(),
});

const createInspectionSchema = z.object({
  defectIds: z.array(z.string().max(140)).max(30).optional(),
  riskAssessmentId: z.string().max(140).optional(),
  incidentId: z.string().max(140).optional(),
  videoId: z.string().max(140).optional(),
  locationId: z.string().max(140).optional(),
  title: z.string().trim().min(3).max(180),
  description: z.string().trim().min(3).max(1500),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
  assignedTeam: z.string().max(120).optional(),
  assignedToUid: z.string().max(120).nullable().optional(),
  assignedToName: z.string().max(120).nullable().optional(),
  dueDate: z.string().max(40).optional(),
});

const updateInspectionSchema = z.object({
  status: z
    .enum([
      'OPEN',
      'ASSIGNED',
      'ACCEPTED',
      'IN PROGRESS',
      'INSPECTION COMPLETED',
      'REPAIR REQUIRED',
      'REPAIR IN PROGRESS',
      'RESOLVED',
      'CLOSED',
      'REJECTED',
      'CANCELLED',
    ])
    .optional(),
  assignedTeam: z.string().max(120).optional(),
  assignedToUid: z.string().max(120).nullable().optional(),
  assignedToName: z.string().max(120).nullable().optional(),
  dueDate: z.string().max(40).nullable().optional(),
  resolutionNotes: z.string().max(1500).optional(),
  notes: z.string().max(1500).optional(),
});

const addMemberSchema = z.object({
  displayName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(180),
  password: z.string().min(8).max(128),
  orgRole: z.enum(ORG_ROLES as [OrgRole, ...OrgRole[]]),
  department: z.string().trim().max(100).optional(),
});

const uploadPhoto = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) {
      cb(new Error('Only JPG, PNG, or WebP evidence images are permitted.'));
      return;
    }
    cb(null, true);
  },
});

async function probeTcpReachability(host: string, port: number, timeoutMs = 2800): Promise<{ reachable: boolean; error?: string }> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (reachable: boolean, error?: string) => {
      if (settled) return;
      settled = true;
      try {
        socket.destroy();
      } catch {
        // ignore
      }
      resolve({ reachable, error });
    };
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false, `Connection timed out after ${timeoutMs}ms`));
    socket.once('error', (err) => finish(false, err?.message || 'TCP stream socket error'));
    try {
      socket.connect(port, host);
    } catch (err) {
      finish(false, err instanceof Error ? err.message : 'Unable to open socket');
    }
  });
}

export function createPhase6Router(deps: Phase6RouterDeps) {
  const router = express.Router();
  const { sqliteDb, storageProvider, requireAuth, getQueueSummary, probeCvWorkerHealth, getRecentSystemErrors, isBlockedHost } = deps;

  const resolveActor = (req: Request & { authContext?: RouteAuthContext }) => {
    const ctx = req.authContext!;
    if (ctx.isDemoSession) {
      return null;
    }
    const { org, membership } = sqliteDb.phase6.ensureUserOrganisation(ctx.uid);
    return {
      org,
      membership,
      actor: {
        uid: ctx.uid,
        name: membership.displayName || ctx.email || ctx.uid,
        orgRole: membership.orgRole,
        orgId: org.id,
        isSuperAdmin: membership.orgRole === 'SUPER_ADMIN',
      },
    };
  };

  const requireOrgPerm = (action: OrgPermissionAction) => {
    return (req: Request & { authContext?: RouteAuthContext }, res: Response, next: NextFunction) => {
      const resolved = resolveActor(req);
      if (!resolved) {
        res.status(403).json({ error: 'Real organisation authentication required (Demo Mode cannot mutate operational workflows).' });
        return;
      }
      if (resolved.membership.status === 'Suspended') {
        res.status(403).json({ error: 'Account membership is suspended by your organisation administrator.' });
        return;
      }
      if (!canPerformOrgAction(resolved.actor.orgRole, action)) {
        res.status(403).json({
          error: `Permission denied for action "${action}". Required organisational authority beyond role ${resolved.actor.orgRole}.`,
        });
        return;
      }
      (req as Request & { phase6Resolved?: ReturnType<typeof resolveActor> }).phase6Resolved = resolved;
      next();
    };
  };

  // -------------------------------------------------------------------------
  // 1. Command Centre Overview, Feed & Audit Activity
  // -------------------------------------------------------------------------
  router.get('/api/phase6/command-centre', requireAuth(), (req: Request & { authContext?: RouteAuthContext }, res) => {
    const resolved = resolveActor(req);
    if (!resolved) {
      res.json({
        demoMode: true,
        overview: {
          totalVideosAnalysed: 0,
          verifiedAccidents: 0,
          accidentCandidatesAwaitingReview: 0,
          nearMissCandidates: 0,
          roadDamageObservations: 0,
          highPriorityRoadDefects: 0,
          trafficCongestionEvents: 0,
          wrongWayCandidates: 0,
          openInspectionTasks: 0,
          resolvedInspectionTasks: 0,
          processingJobsRunning: 0,
          openIncidents: 0,
          overdueInspectionTasks: 0,
        },
        feed: [],
        recentActivity: [],
      });
      return;
    }

    const { org, actor } = resolved;
    sqliteDb.phase6.evaluateEscalations(org.id);
    const overview = sqliteDb.phase6.getCommandCentreOverview(org.id, actor.isSuperAdmin);
    const feed = sqliteDb.phase6.getCommandCentreFeed(org.id, actor.isSuperAdmin, {
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      priority: typeof req.query.priority === 'string' ? req.query.priority : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
    });
    const recentActivity = sqliteDb.phase6.listOrgAuditLogs(org.id, actor.isSuperAdmin).slice(0, 30);

    res.json({
      organisation: org,
      orgRole: actor.orgRole,
      overview,
      feed,
      recentActivity,
    });
  });

  // -------------------------------------------------------------------------
  // 2. Video Source Management & Honest Live Stream Probes
  // -------------------------------------------------------------------------
  router.get('/api/phase6/sources', requireAuth(), (req: Request & { authContext?: RouteAuthContext }, res) => {
    const resolved = resolveActor(req);
    if (!resolved) {
      res.json({ sources: [] });
      return;
    }
    const { org, actor } = resolved;
    const sources = sqliteDb.phase6.listVideoSources(org.id, actor.isSuperAdmin);
    res.json({ sources });
  });

  router.post(
    '/api/phase6/sources',
    requireAuth(),
    requireOrgPerm('manage_video_sources'),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const resolved = resolveActor(req)!;
      const parsed = createSourceSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid video source configuration payload.' });
        return;
      }
      const data = parsed.data;
      if (data.config?.streamHost && isBlockedHost(data.config.streamHost)) {
        res.status(400).json({
          error: 'Private, loopback, or cloud metadata hosts are blocked for remote stream URLs.',
        });
        return;
      }

      const isStream = data.sourceType === 'RTSP stream' || data.sourceType === 'Authorised CCTV stream';
      const created = sqliteDb.phase6.upsertVideoSource({
        id: data.id,
        orgId: resolved.org.id,
        projectId: data.projectId,
        locationId: data.locationId,
        cameraId: data.cameraId,
        ownerId: resolved.actor.uid,
        sourceName: data.sourceName,
        sourceType: data.sourceType,
        connectionStatus: isStream ? 'DISCONNECTED' : 'CONNECTED',
        processingStatus: isStream ? 'Stream relay required (not yet probed)' : 'Ready for uploaded analysis',
        permissionStatus: data.permissionStatus || 'AUTHORISED',
        config: data.config || {},
      });

      sqliteDb.phase6.appendAudit(
        resolved.org.id,
        resolved.actor,
        'VIDEO_SOURCE_CONFIGURED',
        'VideoSource',
        created.id,
        `Configured ${created.sourceType}: ${created.sourceName}`
      );
      res.status(201).json({ source: created });
    }
  );

  router.post(
    '/api/phase6/sources/:sourceId/probe',
    requireAuth(),
    requireOrgPerm('manage_video_sources'),
    async (req: Request & { authContext?: RouteAuthContext }, res) => {
      const resolved = resolveActor(req)!;
      const src = sqliteDb.phase6.getVideoSource(req.params.sourceId);
      if (!src) {
        res.status(404).json({ error: 'Video source not found.' });
        return;
      }
      if (!resolved.actor.isSuperAdmin && src.orgId !== resolved.org.id) {
        res.status(403).json({ error: 'Cross-organisation access to video source denied.' });
        return;
      }

      if (src.sourceType !== 'RTSP stream' && src.sourceType !== 'Authorised CCTV stream') {
        const updated = sqliteDb.phase6.updateVideoSourceConnectionState(src.id, {
          connectionStatus: 'CONNECTED',
          processingStatus: 'Uploaded/batch source available for pipeline processing',
          lastConnectedAt: new Date().toISOString(),
          lastError: null,
        });
        res.json({ source: updated });
        return;
      }

      const host = src.config?.streamHost?.trim();
      const port = Number(src.config?.streamPort || 554);
      if (!host) {
        const updated = sqliteDb.phase6.updateVideoSourceConnectionState(src.id, {
          connectionStatus: 'UNAVAILABLE',
          processingStatus: 'No external stream host configured',
          lastError: 'Stream host missing; configure an authorised public RTSP/RTSPS host.',
        });
        res.json({ source: updated });
        return;
      }
      if (isBlockedHost(host)) {
        const updated = sqliteDb.phase6.updateVideoSourceConnectionState(src.id, {
          connectionStatus: 'STREAM ERROR',
          processingStatus: 'Blocked by SSRF host policy',
          lastError: 'Private or loopback network targets are blocked.',
        });
        res.json({ source: updated });
        return;
      }

      const retryAttempts = Number(src.config?.retryAttempts || 0) + 1;
      const backoffSec = Math.min(300, Math.pow(2, Math.min(6, retryAttempts)) * 2);
      const probe = await probeTcpReachability(host, port, 2800);

      if (!probe.reachable) {
        const updated = sqliteDb.phase6.updateVideoSourceConnectionState(src.id, {
          connectionStatus: 'DISCONNECTED',
          processingStatus: `Stream unreachable (retry #${retryAttempts}, next backoff ${backoffSec}s)`,
          lastError: probe.error || 'RTSP host unreachable',
          config: { ...src.config, retryAttempts, backoffSec },
        });
        sqliteDb.phase6.createNotificationDedup({
          userId: resolved.actor.uid,
          orgId: resolved.org.id,
          category: 'stream',
          priority: 'HIGH',
          dedupKey: `src_down_${src.id}`,
          relatedType: 'video_source',
          relatedId: src.id,
          title: `Stream Disconnected: ${src.sourceName}`,
          message: `${host}:${port} probe failed (${probe.error || 'timeout'}). Never showing stale frames as live.`,
          severity: 'warning',
          linkPath: `/live-analysis`,
        });
        res.json({ source: updated });
        return;
      }

      const updated = sqliteDb.phase6.updateVideoSourceConnectionState(src.id, {
        connectionStatus: 'UNAVAILABLE',
        processingStatus: 'TCP port reachable, continuous RTSP frame decoder worker not provisioned',
        lastError: 'Continuous RTSP stream decoding requires dedicated media relay worker (cv_worker currently processes uploaded files).',
        lastConnectedAt: new Date().toISOString(),
        config: { ...src.config, retryAttempts: 0, backoffSec: 0 },
      });
      res.json({ source: updated });
    }
  );

  // -------------------------------------------------------------------------
  // 3. Incidents & Verified Operational Review Lifecycle
  // -------------------------------------------------------------------------
  router.get('/api/phase6/incidents', requireAuth(), (req: Request & { authContext?: RouteAuthContext }, res) => {
    const resolved = resolveActor(req);
    if (!resolved) {
      res.json({ incidents: [] });
      return;
    }
    const incidents = sqliteDb.phase6.listIncidents(resolved.org.id, resolved.actor.isSuperAdmin, {
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      priority: typeof req.query.priority === 'string' ? req.query.priority : undefined,
    });
    res.json({ incidents });
  });

  router.get('/api/phase6/incidents/:incidentId', requireAuth(), (req: Request & { authContext?: RouteAuthContext }, res) => {
    const resolved = resolveActor(req);
    if (!resolved) {
      res.status(404).json({ error: 'Incident not found in demo mode.' });
      return;
    }
    try {
      const detail = sqliteDb.phase6.getIncidentDetail(req.params.incidentId, resolved.org.id, resolved.actor.isSuperAdmin);
      if (!detail) {
        res.status(404).json({ error: 'Incident record not found.' });
        return;
      }
      res.json(detail);
    } catch (err) {
      if (err instanceof Error && err.message === 'FORBIDDEN_ORG') {
        res.status(403).json({ error: 'Cross-organisation access to incident denied.' });
        return;
      }
      res.status(500).json({ error: 'Failed to retrieve incident details.' });
    }
  });

  router.post(
    '/api/phase6/incidents',
    requireAuth(),
    requireOrgPerm('manage_incidents'),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const resolved = resolveActor(req)!;
      const parsed = createIncidentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid incident creation payload.' });
        return;
      }
      try {
        const incident = sqliteDb.phase6.createIncident(resolved.org.id, resolved.actor, parsed.data);
        res.status(201).json({ incident });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to create incident.';
        if (msg.startsWith('DUPLICATE_INCIDENT:')) {
          res.status(409).json({
            error: 'An open incident already exists for this source event.',
            existingIncidentId: msg.split(':')[1],
          });
          return;
        }
        res.status(400).json({ error: msg });
      }
    }
  );

  router.patch(
    '/api/phase6/incidents/:incidentId',
    requireAuth(),
    requireOrgPerm('manage_incidents'),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const resolved = resolveActor(req)!;
      const parsed = updateIncidentSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid incident update payload.' });
        return;
      }
      try {
        const detail = sqliteDb.phase6.transitionIncident(
          req.params.incidentId,
          resolved.org.id,
          resolved.actor.isSuperAdmin,
          resolved.actor,
          parsed.data as {
            status?: IncidentStatus;
            priority?: IncidentPriority;
            assignedDepartment?: string;
            assignedToUid?: string | null;
            assignedToName?: string | null;
            humanNotes?: string;
            resolutionNotes?: string;
          }
        );
        res.json(detail);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to update incident.';
        if (msg === 'NOT_FOUND') {
          res.status(404).json({ error: 'Incident record not found.' });
          return;
        }
        if (msg === 'FORBIDDEN_ORG') {
          res.status(403).json({ error: 'Cross-organisation modification denied.' });
          return;
        }
        if (msg.startsWith('INVALID_TRANSITION:')) {
          res.status(400).json({ error: `Disallowed incident workflow transition (${msg.slice(19)}).` });
          return;
        }
        if (msg === 'RESOLUTION_NOTES_REQUIRED') {
          res.status(400).json({ error: 'Resolution notes are mandatory before resolving or closing an incident.' });
          return;
        }
        res.status(400).json({ error: msg });
      }
    }
  );

  // -------------------------------------------------------------------------
  // 4. Inspection Tasks & Field Maintenance Evidence
  // -------------------------------------------------------------------------
  router.get('/api/phase6/inspections', requireAuth(), (req: Request & { authContext?: RouteAuthContext }, res) => {
    const resolved = resolveActor(req);
    if (!resolved) {
      res.json({ tasks: [] });
      return;
    }
    const mineOnly = req.query.mine === 'true' || resolved.actor.orgRole === 'FIELD_INSPECTOR';
    const tasks = sqliteDb.phase6.listInspectionTasks(resolved.org.id, resolved.actor.isSuperAdmin, {
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      assignedToUid: mineOnly && resolved.actor.orgRole === 'FIELD_INSPECTOR' ? resolved.actor.uid : undefined,
    });
    res.json({ tasks });
  });

  router.get('/api/phase6/inspections/:taskId', requireAuth(), (req: Request & { authContext?: RouteAuthContext }, res) => {
    const resolved = resolveActor(req);
    if (!resolved) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    try {
      const detail = sqliteDb.phase6.getInspectionTaskDetail(req.params.taskId, resolved.org.id, resolved.actor.isSuperAdmin);
      if (!detail) {
        res.status(404).json({ error: 'Inspection task not found.' });
        return;
      }
      res.json(detail);
    } catch (err) {
      if (err instanceof Error && err.message === 'FORBIDDEN_ORG') {
        res.status(403).json({ error: 'Cross-organisation access to inspection task denied.' });
        return;
      }
      res.status(500).json({ error: 'Unable to load inspection task details.' });
    }
  });

  router.post(
    '/api/phase6/inspections',
    requireAuth(),
    requireOrgPerm('assign_tasks'),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const resolved = resolveActor(req)!;
      const parsed = createInspectionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid inspection task payload.' });
        return;
      }
      const task = sqliteDb.phase6.createInspectionTask(resolved.org.id, resolved.actor, parsed.data);
      res.status(201).json({ task });
    }
  );

  router.patch(
    '/api/phase6/inspections/:taskId',
    requireAuth(),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const resolved = resolveActor(req);
      if (!resolved) {
        res.status(403).json({ error: 'Real authentication required.' });
        return;
      }
      const canAssign = canPerformOrgAction(resolved.actor.orgRole, 'assign_tasks');
      const canInspect = canPerformOrgAction(resolved.actor.orgRole, 'perform_field_inspection');
      if (!canAssign && !canInspect) {
        res.status(403).json({ error: `Role ${resolved.actor.orgRole} cannot modify inspection tasks.` });
        return;
      }
      const parsed = updateInspectionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid inspection task update payload.' });
        return;
      }

      if (!canAssign && (parsed.data.assignedToUid !== undefined || parsed.data.assignedTeam !== undefined)) {
        res.status(403).json({ error: 'Only administrators/authorised assigners can reassign inspection tasks.' });
        return;
      }

      try {
        const detail = sqliteDb.phase6.transitionInspectionTask(
          req.params.taskId,
          resolved.org.id,
          resolved.actor.isSuperAdmin,
          resolved.actor,
          parsed.data as { status?: InspectionTaskStatus; assignedTeam?: string; assignedToUid?: string | null; assignedToName?: string | null; dueDate?: string | null; resolutionNotes?: string; notes?: string }
        );
        res.json(detail);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to update inspection task.';
        if (msg === 'NOT_FOUND') {
          res.status(404).json({ error: 'Inspection task not found.' });
          return;
        }
        if (msg === 'FORBIDDEN_ORG' || msg === 'FORBIDDEN_CLOSE') {
          res.status(403).json({
            error:
              msg === 'FORBIDDEN_CLOSE'
                ? 'Closing an inspection/repair task requires an Incident Reviewer or Organisation Admin approval.'
                : 'Cross-organisation modification denied.',
          });
          return;
        }
        if (msg === 'RESOLUTION_NOTES_REQUIRED' || msg === 'CANCELLATION_REASON_REQUIRED' || msg.startsWith('INVALID_TRANSITION:')) {
          res.status(400).json({ error: msg });
          return;
        }
        res.status(400).json({ error: msg });
      }
    }
  );

  router.post(
    '/api/phase6/inspections/:taskId/findings',
    requireAuth(),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const resolved = resolveActor(req);
      if (!resolved) {
        res.status(403).json({ error: 'Real authentication required.' });
        return;
      }
      const allowed =
        canPerformOrgAction(resolved.actor.orgRole, 'perform_field_inspection') ||
        canPerformOrgAction(resolved.actor.orgRole, 'assign_tasks');
      if (!allowed) {
        res.status(403).json({ error: `Role ${resolved.actor.orgRole} cannot submit field inspection findings.` });
        return;
      }

      uploadPhoto.single('photo')(req, res, async (uploadErr) => {
        if (uploadErr) {
          res.status(400).json({ error: uploadErr instanceof Error ? uploadErr.message : 'Photo upload invalid.' });
          return;
        }
        try {
          const b = req.body || {};
          const notes = String(b.notes || '').trim();
          const observedCondition = String(b.observedCondition || '').trim();
          if (!notes || !observedCondition) {
            res.status(400).json({ error: 'Inspection notes and observed condition are required.' });
            return;
          }
          const repairRequired = b.repairRequired === true || b.repairRequired === 'true';
          const stageRaw = String(b.stage || 'field_inspection');
          const stage: InspectionEvidenceStage =
            stageRaw === 'repair_completion' || stageRaw === 'ai_detection' ? stageRaw : 'field_inspection';

          let gpsLat: number | null = null;
          let gpsLng: number | null = null;
          let gpsSource: 'browser_gps' | 'manual_entry' | 'location_record' | 'unavailable' = 'unavailable';
          if (b.gpsLat !== undefined && b.gpsLng !== undefined && b.gpsLat !== '' && b.gpsLng !== '') {
            const lat = Number(b.gpsLat);
            const lng = Number(b.gpsLng);
            const check = validateCoordinates(lat, lng);
            if (!check.valid) {
              res.status(400).json({ error: check.error });
              return;
            }
            gpsLat = lat;
            gpsLng = lng;
            gpsSource = b.gpsSource === 'browser_gps' ? 'browser_gps' : 'manual_entry';
          }

          const evidencePhotos: Array<{ url: string; stage: InspectionEvidenceStage; caption?: string }> = [];
          if (req.file) {
            const safeTask = sanitizeSafeSegment(req.params.taskId, 'task');
            const ext = path.extname(req.file.originalname || '.jpg').toLowerCase() || '.jpg';
            const fileName = `insp_${safeTask}_${Date.now()}${ext}`;
            const destPath = path.join(storageProvider.getDirs().evidenceScreenshots, fileName);
            await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
            await fs.promises.writeFile(destPath, req.file.buffer);
            evidencePhotos.push({
              url: `/api/evidence/screenshots/${fileName}`,
              stage,
              caption: b.caption ? String(b.caption).slice(0, 140) : undefined,
            });
          }

          const finding = sqliteDb.phase6.addInspectionFinding(
            req.params.taskId,
            resolved.org.id,
            resolved.actor.isSuperAdmin,
            resolved.actor,
            {
              notes,
              observedCondition,
              repairRequired,
              evidencePhotos,
              gpsLat,
              gpsLng,
              gpsSource,
            }
          );
          res.status(201).json({ finding });
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Unable to save inspection finding.';
          res.status(msg === 'FORBIDDEN_ORG' ? 403 : msg === 'NOT_FOUND' ? 404 : 400).json({ error: msg });
        }
      });
    }
  );

  // -------------------------------------------------------------------------
  // 5. Organisations, Members & Role-Based Access Management
  // -------------------------------------------------------------------------
  router.get('/api/phase6/orgs/me', requireAuth(), (req: Request & { authContext?: RouteAuthContext }, res) => {
    const resolved = resolveActor(req);
    if (!resolved) {
      res.json({ organisation: null, membership: null, members: [], auditLogs: [] });
      return;
    }
    const { org, membership, actor } = resolved;
    const members = sqliteDb.phase6.listOrgMembers(org.id);
    const auditLogs = canPerformOrgAction(actor.orgRole, 'view_audit_logs')
      ? sqliteDb.phase6.listOrgAuditLogs(org.id, actor.isSuperAdmin)
      : [];
    const allOrgs = actor.isSuperAdmin ? sqliteDb.phase6.listOrganisations(org.id, true) : [org];
    res.json({
      organisation: org,
      membership,
      members,
      auditLogs,
      allOrgs,
    });
  });

  router.post(
    '/api/phase6/orgs',
    requireAuth(),
    requireOrgPerm('manage_platform_orgs'),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const resolved = resolveActor(req)!;
      const name = String(req.body?.name || '').trim();
      const orgType = String(req.body?.orgType || 'Municipal authority') as OrganisationType;
      if (name.length < 2 || !ORG_TYPES.includes(orgType)) {
        res.status(400).json({ error: 'Provide a valid organisation name and recognised authority category.' });
        return;
      }
      const created = sqliteDb.phase6.createOrganisation({ name, orgType });
      sqliteDb.phase6.appendAudit(resolved.org.id, resolved.actor, 'ORGANISATION_CREATED', 'Organisation', created.id, `Created organisation ${created.name} (${created.orgType})`);
      res.status(201).json({ organisation: created });
    }
  );

  router.patch(
    '/api/phase6/orgs/me/settings',
    requireAuth(),
    requireOrgPerm('manage_org_members'),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const resolved = resolveActor(req)!;
      const b = req.body || {};
      const updated = sqliteDb.phase6.updateOrganisationSettings(resolved.org.id, {
        name: typeof b.name === 'string' ? b.name : undefined,
        orgType: ORG_TYPES.includes(b.orgType) ? b.orgType : undefined,
        escalationHours: typeof b.escalationHours === 'number' ? Math.max(1, Math.min(720, b.escalationHours)) : undefined,
        requireResolutionNotes: typeof b.requireResolutionNotes === 'boolean' ? b.requireResolutionNotes : undefined,
        notifyCategories: Array.isArray(b.notifyCategories) ? b.notifyCategories.map(String) : undefined,
        priorityFilter: ['ALL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'].includes(b.priorityFilter) ? b.priorityFilter : undefined,
        frequency: ['immediate', 'hourly_digest', 'daily_digest'].includes(b.frequency) ? b.frequency : undefined,
      });
      sqliteDb.phase6.appendAudit(resolved.org.id, resolved.actor, 'ORG_SETTINGS_UPDATED', 'Organisation', resolved.org.id, 'Updated organisation workflow & notification rules');
      res.json({ organisation: updated });
    }
  );

  router.post(
    '/api/phase6/org/members',
    requireAuth(),
    requireOrgPerm('manage_org_members'),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const resolved = resolveActor(req)!;
      const parsed = addMemberSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Provide display name, valid email, 8+ char password, and valid role.' });
        return;
      }
      if (parsed.data.orgRole === 'SUPER_ADMIN' && !resolved.actor.isSuperAdmin) {
        res.status(403).json({ error: 'Only an existing SUPER_ADMIN may assign SUPER_ADMIN authority.' });
        return;
      }
      const targetOrgId =
        resolved.actor.isSuperAdmin && typeof req.body?.orgId === 'string' && req.body.orgId.trim()
          ? req.body.orgId.trim()
          : resolved.org.id;
      try {
        const member = sqliteDb.phase6.addOrgMemberAccount(targetOrgId, parsed.data);
        sqliteDb.phase6.appendAudit(targetOrgId, resolved.actor, 'ORG_MEMBER_ADDED', 'User', member.uid, `Added ${member.email} as ${member.orgRole}`);
        res.status(201).json({ member });
      } catch (err) {
        res.status(409).json({ error: err instanceof Error ? err.message : 'Unable to add member.' });
      }
    }
  );

  router.patch(
    '/api/phase6/org/members/:uid',
    requireAuth(),
    requireOrgPerm('manage_org_members'),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const resolved = resolveActor(req)!;
      const orgRole = req.body?.orgRole ? String(req.body.orgRole) : undefined;
      if (orgRole && !ORG_ROLES.includes(orgRole as OrgRole)) {
        res.status(400).json({ error: 'Invalid organisation role.' });
        return;
      }
      if (orgRole === 'SUPER_ADMIN' && !resolved.actor.isSuperAdmin) {
        res.status(403).json({ error: 'Only SUPER_ADMIN may grant SUPER_ADMIN role.' });
        return;
      }
      const updated = sqliteDb.phase6.updateOrgMember(resolved.org.id, req.params.uid, {
        orgRole: orgRole as OrgRole | undefined,
        department: typeof req.body?.department === 'string' ? req.body.department : undefined,
        status: req.body?.status === 'Suspended' || req.body?.status === 'Active' ? req.body.status : undefined,
      });
      if (!updated) {
        res.status(404).json({ error: 'Member not found inside your organisation.' });
        return;
      }
      sqliteDb.phase6.appendAudit(resolved.org.id, resolved.actor, 'ORG_MEMBER_UPDATED', 'User', updated.uid, `Updated role=${updated.orgRole}, status=${updated.status}`);
      res.json({ member: updated });
    }
  );

  // -------------------------------------------------------------------------
  // 6. Operational Reports & Metrics
  // -------------------------------------------------------------------------
  router.get('/api/phase6/reports', requireAuth(), (req: Request & { authContext?: RouteAuthContext }, res) => {
    const resolved = resolveActor(req);
    if (!resolved) {
      res.json({ reports: [], metrics: null });
      return;
    }
    const filters = {
      dateFrom: typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined,
      dateTo: typeof req.query.dateTo === 'string' ? req.query.dateTo : undefined,
      locationId: typeof req.query.locationId === 'string' ? req.query.locationId : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
    };
    const metrics = sqliteDb.phase6.computeOperationalMetrics(resolved.org.id, resolved.actor.isSuperAdmin, filters);
    const reports = sqliteDb.phase6.listOperationalReports(resolved.org.id, resolved.actor.isSuperAdmin);
    res.json({ metrics, reports });
  });

  router.post(
    '/api/phase6/reports',
    requireAuth(),
    requireOrgPerm('create_reports'),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const resolved = resolveActor(req)!;
      const reportType = String(req.body?.reportType || 'Authority Operational Audit').trim();
      const title = String(req.body?.title || '').trim();
      if (title.length < 3) {
        res.status(400).json({ error: 'Report title (min 3 characters) is required.' });
        return;
      }
      const report = sqliteDb.phase6.createOperationalReport(resolved.org.id, resolved.actor.isSuperAdmin, resolved.actor, {
        reportType,
        title,
        filters: typeof req.body?.filters === 'object' && req.body.filters ? req.body.filters : {},
        summaryText: typeof req.body?.summaryText === 'string' ? req.body.summaryText : undefined,
      });
      res.status(201).json({ report });
    }
  );

  // -------------------------------------------------------------------------
  // 7. Admin Diagnostics & Notification Escalation Sweep
  // -------------------------------------------------------------------------
  router.post(
    '/api/phase6/notifications/escalate',
    requireAuth(),
    requireOrgPerm('manage_org_members'),
    (req: Request & { authContext?: RouteAuthContext }, res) => {
      const resolved = resolveActor(req)!;
      const count = sqliteDb.phase6.evaluateEscalations(resolved.org.id);
      res.json({ escalatedNotificationsCreated: count });
    }
  );

  router.get(
    '/api/phase6/system-health',
    requireAuth(),
    requireOrgPerm('view_system_health'),
    async (req: Request & { authContext?: RouteAuthContext }, res) => {
      const resolved = resolveActor(req)!;
      const [storage, cvWorker] = await Promise.all([
        storageProvider.getStorageTelemetry(),
        probeCvWorkerHealth(req.query.refresh === '1'),
      ]);
      const dbHealth = sqliteDb.getHealth();
      const sources = sqliteDb.phase6.listVideoSources(resolved.org.id, resolved.actor.isSuperAdmin);
      const sourceBreakdown: Record<string, number> = {};
      for (const s of sources) {
        sourceBreakdown[s.connectionStatus] = (sourceBreakdown[s.connectionStatus] || 0) + 1;
      }

      const rddWeightsPath = path.resolve(process.cwd(), 'cv_worker', 'models', 'rdd2022_yolov8n.pt');
      const yoloWeightsPath = path.resolve(process.cwd(), 'cv_worker', 'yolov8n.pt');

      const overview = sqliteDb.phase6.getCommandCentreOverview(resolved.org.id, resolved.actor.isSuperAdmin);
      res.json({
        checkedAt: new Date().toISOString(),
        backendStatus: 'ok',
        database: {
          mode: dbHealth.mode,
          status: dbHealth.status,
          walMode: dbHealth.walMode,
          integrityOk: dbHealth.integrityOk,
          sizeBytes: dbHealth.sizeBytes,
        },
        queue: getQueueSummary(),
        overview,
        sourceBreakdown,
        models: {
          cocoYolov8nAvailable: fs.existsSync(yoloWeightsPath),
          rdd2022DamageModelAvailable: fs.existsSync(rddWeightsPath),
          cvWorkerReachable: Boolean(cvWorker?.workerReachable),
          cvWorkerStatus: String(cvWorker?.status || 'unknown'),
        },
        storage: {
          diskUsagePercent: storage.diskUsagePercent,
          freePercent: storage.freePercent,
          roadshadowTotalBytes: storage.roadshadowTotalBytes,
          warningLevel: storage.warningLevel,
        },
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 10),
        recentErrors: getRecentSystemErrors().slice(0, 10),
      });
    }
  );

  return router;
}
