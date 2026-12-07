import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { BackupManager } from './backupManager';
import { LocalFilesystemStorageProvider } from './localStorageManager';
import { resolveRuntimeModes } from './providers';
import { SqliteDatabaseService } from './sqliteDb';
import { TunnelManager } from './tunnelManager';
import { createWorkspaceRouter, type RouteAuthContext } from './workspaceRoutes';
import { createPhase6Router } from './phase6Routes';

async function createTestServer() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'roadshadow_phase6_test_'));
  process.env.ROADSHADOW_DATA_DIR = path.join(tmpRoot, 'ROADSHADOW_DATA');
  const storage = new LocalFilesystemStorageProvider(tmpRoot);
  const db = new SqliteDatabaseService(path.join(storage.getDirs().database, 'roadshadow.db'));
  const backupManager = new BackupManager(tmpRoot, storage, db);
  const tunnelManager = new TunnelManager(3000);

  const app = express();
  app.use(express.json());

  const resolveCtx = (req: express.Request): RouteAuthContext | null => {
    const auth = String(req.headers.authorization || '');
    if (!auth.startsWith('Bearer ')) return null;
    const tok = auth.slice(7).trim();
    const user = db.verifyLocalSession(tok);
    if (!user) return null;
    return {
      authenticated: true,
      isDemoSession: false,
      uid: user.uid,
      email: user.email,
      emailVerified: true,
      role: user.role,
      isAdmin: user.role === 'ADMINISTRATOR',
    };
  };

  const requireAuth = (allowedRoles?: Array<'ADMINISTRATOR' | 'ANALYST' | 'VIEWER'>) => {
    return (
      req: express.Request & { authContext?: RouteAuthContext },
      res: express.Response,
      next: express.NextFunction
    ) => {
      const ctx = resolveCtx(req);
      if (!ctx) {
        res.status(401).json({ error: 'Authentication required' });
        return;
      }
      if (allowedRoles && !allowedRoles.includes(ctx.role)) {
        res.status(403).json({ error: 'Forbidden role' });
        return;
      }
      req.authContext = ctx;
      next();
    };
  };

  const isBlockedHost = (hostname: string) => {
    const lower = hostname.toLowerCase();
    return (
      lower === 'localhost' ||
      lower === '127.0.0.1' ||
      lower === '169.254.169.254' ||
      lower.startsWith('192.168.') ||
      lower.startsWith('10.')
    );
  };

  app.use(
    createWorkspaceRouter({
      runtimeModes: resolveRuntimeModes(),
      storageProvider: storage,
      sqliteDb: db,
      backupManager,
      tunnelManager,
      requireAuth,
      requireAuthOrMediaToken: requireAuth(),
      createMediaToken: () => 'tok',
      getQueueSummary: () => ({ mode: 'local', maxConcurrent: 1, activeJobId: null, queuedJobIds: [] }),
      probeCvWorkerHealth: async () => ({ status: 'available', workerReachable: true }),
      recordSystemError: () => {},
      getRecentSystemErrors: () => [],
    })
  );

  app.use(
    createPhase6Router({
      sqliteDb: db,
      storageProvider: storage,
      requireAuth,
      getQueueSummary: () => ({ mode: 'local', maxConcurrent: 1, activeJobId: null, queuedJobIds: [] }),
      probeCvWorkerHealth: async () => ({ status: 'available', workerReachable: true }),
      getRecentSystemErrors: () => [],
      isBlockedHost,
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  return {
    baseUrl,
    db,
    storage,
    cleanup: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
      delete process.env.ROADSHADOW_DATA_DIR;
      await fs.promises.rm(tmpRoot, { recursive: true, force: true });
    },
  };
}

async function jsonReq(baseUrl: string, method: string, p: string, token?: string, body?: unknown) {
  const res = await fetch(`${baseUrl}${p}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

test('Phase 6 Tests 1-7: Incident workflow, Inspection maintenance closure, Multi-org RBAC isolation, Notifications & Honest Streams', async () => {
  const env = await createTestServer();
  try {
    // 1. Register Org A (SUPER_ADMIN) and Org B (separate organisation admin)
    const regA = await jsonReq(env.baseUrl, 'POST', '/api/auth/local/register', undefined, {
      displayName: 'Org A Chief',
      email: 'chief@orga.local',
      password: 'PasswordA123!',
    });
    assert.equal(regA.status, 201);
    const tokenA = regA.data.token as string;
    const uidA = regA.data.user.uid as string;

    const regB = await jsonReq(env.baseUrl, 'POST', '/api/auth/local/register', undefined, {
      displayName: 'Org B Admin',
      email: 'admin@orgb.local',
      password: 'PasswordB123!',
    });
    assert.equal(regB.status, 201);
    const tokenB = regB.data.token as string;

    assert.notEqual(regA.data.user.orgId, regB.data.user.orgId, 'Distinct orgs must be isolated');

    // Provision a FIELD_INSPECTOR and a VIEWER inside Org A
    const addInsp = await jsonReq(env.baseUrl, 'POST', '/api/phase6/org/members', tokenA, {
      displayName: 'Field Inspector Raj',
      email: 'raj.insp@orga.local',
      password: 'InspectorPassword1!',
      orgRole: 'FIELD_INSPECTOR',
      department: 'Civil Repair',
    });
    assert.equal(addInsp.status, 201);
    const inspectorUid = addInsp.data.member.uid as string;

    const addViewer = await jsonReq(env.baseUrl, 'POST', '/api/phase6/org/members', tokenA, {
      displayName: 'Dept Viewer',
      email: 'viewer@orga.local',
      password: 'ViewerPassword1!',
      orgRole: 'VIEWER',
    });
    assert.equal(addViewer.status, 201);

    const loginInsp = await jsonReq(env.baseUrl, 'POST', '/api/auth/local/login', undefined, {
      email: 'raj.insp@orga.local',
      password: 'InspectorPassword1!',
    });
    const tokenInsp = loginInsp.data.token as string;

    const loginViewer = await jsonReq(env.baseUrl, 'POST', '/api/auth/local/login', undefined, {
      email: 'viewer@orga.local',
      password: 'ViewerPassword1!',
    });
    const tokenViewer = loginViewer.data.token as string;

    // Seed video + AI collision candidate + RDD2022 pothole defect for Org A
    const wsSnap = env.db.getWorkspaceSnapshot(uidA, true);
    const projA = wsSnap.projects[0];
    const locA = wsSnap.locations[0];
    const camA = wsSnap.cameras[0];

    env.db.upsertVideoRecord({
      id: 'vid_p6_1',
      projectId: projA.id,
      locationId: locA.id,
      cameraId: camA.id,
      ownerId: uidA,
      title: 'Corridor Survey MP4',
      fileName: 'corridor.mp4',
      mimeType: 'video/mp4',
      fileSizeBytes: 2048,
      fileUrl: '/api/uploads/files/corridor.mp4',
      recordingDate: '2026-12-07',
      recordingTime: '14:00',
      roadType: 'Intersection',
      description: 'Test footage',
      durationSec: 12,
      status: 'Completed',
    });

    env.db.saveVideoAnalysisAndConflicts({
      videoId: 'vid_p6_1',
      jobId: 'job_p6_1',
      projectId: projA.id,
      ownerId: uidA,
      modelVersion: 'YOLOv8 + RDD2022',
      engineMode: 'CV_SERVICE',
      tracks: [],
      detections: [],
      trajectories: [],
      roadDamage: {
        summary: { inspectionStatus: 'COMPLETED', uniqueDefects: 1 },
        defects: [
          {
            id: 'def_p6_1',
            defectId: 'DEF-0001',
            videoId: 'vid_p6_1',
            projectId: projA.id,
            locationId: locA.id,
            ownerId: uidA,
            category: 'pothole',
            rddCode: 'D40',
            displayLabel: 'Pothole',
            firstTimestampSec: 2,
            lastTimestampSec: 3,
            bestTimestampSec: 2.5,
            bestFrameNumber: 62,
            observationCount: 3,
            peakConfidence: 0.84,
            meanConfidence: 0.78,
            bbox: { x: 0.4, y: 0.65, w: 0.14, h: 0.1 },
            areaRatio: 0.025,
            inDrivingPath: true,
            severity: 'HIGH',
            severityReason: 'Driving path pothole',
            verificationStatus: 'DETECTED',
            qualityFlags: [],
            evidenceFrameNumbers: [62],
            requiresHumanInspection: true,
          },
        ],
      },
      events: [
        {
          id: 'ev_p6_cand_1',
          projectId: projA.id,
          locationId: locA.id,
          timestampSec: 5.5,
          frameNumber: 137,
          conflictType: 'Possible collision',
          originalConflictType: 'Possible collision',
          interactionTier: 'Possible collision',
          verificationStatus: 'ACCIDENT CANDIDATE',
          severity: 'critical',
          riskScore: 88,
          riskCategory: 'Critical',
          detectionConfidence: 0.91,
          validationStatus: 'Pending review',
          involvedTrackIds: ['TRK-001', 'TRK-002'],
          roadUsers: ['car', 'motorcycle'],
        },
      ],
    });

    // TEST 1: Command Centre keeps unverified candidate separate from verified accidents
    const cc1 = await jsonReq(env.baseUrl, 'GET', '/api/phase6/command-centre', tokenA);
    assert.equal(cc1.status, 200);
    assert.equal(cc1.data.overview.verifiedAccidents, 0);
    assert.equal(cc1.data.overview.accidentCandidatesAwaitingReview, 1);
    assert.equal(cc1.data.overview.roadDamageObservations, 1);
    assert.ok(cc1.data.feed.length >= 2);

    // Create operational incident from AI conflict candidate
    const incCreate = await jsonReq(env.baseUrl, 'POST', '/api/phase6/incidents', tokenA, {
      sourceEventId: 'ev_p6_cand_1',
      sourceEventTable: 'conflict_events',
      videoId: 'vid_p6_1',
      projectId: projA.id,
      locationId: locA.id,
      incidentType: 'Possible collision',
      title: 'Junction Near-Contact Collision Review',
      description: 'Candidate collision awaiting reviewer decision',
      aiConfidence: 0.91,
      severity: 'critical',
      priority: 'CRITICAL',
      assignedToUid: uidA,
      assignedToName: 'Org A Chief',
    });
    assert.equal(incCreate.status, 201);
    const incId = incCreate.data.incident.id as string;

    // Duplicate open incident for same event rejected with 409
    const incDup = await jsonReq(env.baseUrl, 'POST', '/api/phase6/incidents', tokenA, {
      sourceEventId: 'ev_p6_cand_1',
      sourceEventTable: 'conflict_events',
      projectId: projA.id,
      incidentType: 'Possible collision',
      title: 'Duplicate try',
      description: 'Should fail',
      severity: 'high',
      priority: 'HIGH',
    });
    assert.equal(incDup.status, 409);

    // Invalid workflow jump rejected (ASSIGNED -> CLOSED directly violates lifecycle)
    const badJump = await jsonReq(env.baseUrl, 'PATCH', `/api/phase6/incidents/${incId}`, tokenA, {
      status: 'CLOSED',
      resolutionNotes: 'Trying invalid jump',
    });
    assert.equal(badJump.status, 400);

    // Resolving without resolutionNotes rejected (400)
    await jsonReq(env.baseUrl, 'PATCH', `/api/phase6/incidents/${incId}`, tokenA, { status: 'IN PROGRESS' });
    const noNotes = await jsonReq(env.baseUrl, 'PATCH', `/api/phase6/incidents/${incId}`, tokenA, {
      status: 'RESOLVED',
    });
    assert.equal(noNotes.status, 400);

    const incResolve = await jsonReq(env.baseUrl, 'PATCH', `/api/phase6/incidents/${incId}`, tokenA, {
      status: 'RESOLVED',
      resolutionNotes: 'Traffic signal phase adjusted and verified cleanly.',
    });
    assert.equal(incResolve.status, 200);
    assert.equal(incResolve.data.history.length, 3);

    // TEST 2: Pothole -> Inspection Task -> Field Photo -> Closure RBAC
    const taskCreate = await jsonReq(env.baseUrl, 'POST', '/api/phase6/inspections', tokenA, {
      defectIds: ['def_p6_1'],
      videoId: 'vid_p6_1',
      locationId: locA.id,
      title: 'Inspect Pothole DEF-0001',
      description: 'Verify pothole footprint and schedule cold-mix patch',
      priority: 'HIGH',
      assignedTeam: 'Civil Repair',
      assignedToUid: inspectorUid,
      assignedToName: 'Field Inspector Raj',
      dueDate: '2025-01-01', // deliberately overdue for escalation test!
    });
    assert.equal(taskCreate.status, 201);
    const taskId = taskCreate.data.task.id as string;

    // Upload genuine field inspection photo via multipart/form-data
    const fd = new FormData();
    fd.append('observedCondition', 'Active pothole edge spalling');
    fd.append('notes', 'Measured during field check, patch crew required');
    fd.append('repairRequired', 'true');
    fd.append('stage', 'field_inspection');
    fd.append('photo', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])], { type: 'image/jpeg' }), 'pothole_site.jpg');
    const findingRes = await fetch(`${env.baseUrl}/api/phase6/inspections/${taskId}/findings`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenInsp}` },
      body: fd,
    });
    assert.equal(findingRes.status, 201);
    const findingData = await findingRes.json();
    assert.ok(findingData.finding.evidencePhotos[0].url.includes('/api/evidence/screenshots/insp_'));

    // Inspector steps workflow to RESOLVED with notes
    await jsonReq(env.baseUrl, 'PATCH', `/api/phase6/inspections/${taskId}`, tokenInsp, { status: 'REPAIR REQUIRED' });
    await jsonReq(env.baseUrl, 'PATCH', `/api/phase6/inspections/${taskId}`, tokenInsp, { status: 'REPAIR IN PROGRESS' });
    await jsonReq(env.baseUrl, 'PATCH', `/api/phase6/inspections/${taskId}`, tokenInsp, {
      status: 'RESOLVED',
      resolutionNotes: 'Bitumen patch compacted flush with surface.',
    });

    // Inspector CANNOT close repair without Reviewer/Admin approval (403)
    const inspCloseFail = await jsonReq(env.baseUrl, 'PATCH', `/api/phase6/inspections/${taskId}`, tokenInsp, {
      status: 'CLOSED',
    });
    assert.equal(inspCloseFail.status, 403);

    // Org Admin CAN close task after approval
    const adminCloseOk = await jsonReq(env.baseUrl, 'PATCH', `/api/phase6/inspections/${taskId}`, tokenA, {
      status: 'CLOSED',
    });
    assert.equal(adminCloseOk.status, 200);
    assert.equal(adminCloseOk.data.task.status, 'CLOSED');

    // TEST 3: Multi-user RBAC & Cross-Organisation Tenant Isolation
    assert.equal((await jsonReq(env.baseUrl, 'POST', '/api/phase6/incidents', tokenViewer, { title: 'x' })).status, 403);
    assert.equal((await jsonReq(env.baseUrl, 'GET', '/api/phase6/system-health', tokenViewer)).status, 403);
    assert.equal((await jsonReq(env.baseUrl, 'GET', `/api/phase6/incidents/${incId}`, tokenB)).status, 403);
    assert.equal((await jsonReq(env.baseUrl, 'PATCH', `/api/phase6/incidents/${incId}`, tokenB, { status: 'CLOSED', resolutionNotes: 'x' })).status, 403);
    assert.equal((await jsonReq(env.baseUrl, 'GET', `/api/phase6/inspections/${taskId}`, tokenB)).status, 403);

    // TEST 4: Notifications created + Duplicate Suppression on OPEN Overdue Task
    await jsonReq(env.baseUrl, 'POST', '/api/phase6/inspections', tokenA, {
      defectIds: ['def_p6_1'],
      videoId: 'vid_p6_1',
      locationId: locA.id,
      title: 'Overdue Open Corridor Check',
      description: 'Open overdue task to trigger escalation notification',
      priority: 'HIGH',
      dueDate: '2025-01-01',
    });
    const ntf1 = env.db.phase6.evaluateEscalations(regA.data.user.orgId);
    const ntf2 = env.db.phase6.evaluateEscalations(regA.data.user.orgId);
    assert.equal(ntf1, 1, 'Open overdue inspection must escalate to admin once');
    assert.equal(ntf2, 0, 'Duplicate escalations must be suppressed cleanly');
    const wsInsp = await jsonReq(env.baseUrl, 'GET', '/api/workspace/bootstrap', tokenInsp);
    const inspNotifs = (wsInsp.data.notifications || []) as Array<Record<string, unknown>>;
    assert.ok(inspNotifs.some((n) => String(n.linkPath || '').includes(taskId)));
    const firstNotif = inspNotifs[0];
    if (firstNotif?.id) {
      const markReadRes = await jsonReq(env.baseUrl, 'POST', `/api/workspace/notifications/${firstNotif.id}/read`, tokenInsp);
      assert.equal(markReadRes.status, 200);
    }

    // TEST 5: Video Sources SSRF Rejection & Honest Probe
    const ssrfSrc = await jsonReq(env.baseUrl, 'POST', '/api/phase6/sources', tokenA, {
      projectId: projA.id,
      sourceName: 'Internal Metadata',
      sourceType: 'RTSP stream',
      config: { protocol: 'rtsp', streamHost: '169.254.169.254' },
    });
    assert.equal(ssrfSrc.status, 400);

    const srcOk = await jsonReq(env.baseUrl, 'POST', '/api/phase6/sources', tokenA, {
      projectId: projA.id,
      sourceName: 'Dashcam Van 04',
      sourceType: 'Dashcam / mobile survey',
    });
    assert.equal(srcOk.status, 201);
    assert.equal(srcOk.data.source.connectionStatus, 'CONNECTED');

    // TEST 6: Authority Operational Report & Metrics Exclusions
    const repRes = await jsonReq(env.baseUrl, 'POST', '/api/phase6/reports', tokenA, {
      reportType: 'Authority Operational Audit',
      title: 'Weekly Authority Performance Brief',
    });
    assert.equal(repRes.status, 201);
    assert.equal(repRes.data.report.metrics.resolvedIncidents, 1);
    assert.equal(repRes.data.report.metrics.resolvedTasks, 1);
    assert.equal(repRes.data.report.metrics.repeatedlyObservedDefects, 1);

    // TEST 7: System Health Admin Diagnostics
    const sysOk = await jsonReq(env.baseUrl, 'GET', '/api/phase6/system-health', tokenA);
    assert.equal(sysOk.status, 200);
    assert.equal(sysOk.data.database.status, 'ok');
  } finally {
    await env.cleanup();
  }
});
