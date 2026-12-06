import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  S3CompatibleBackupProvider,
  type CloudBackupConfig,
} from './backupProvider';
import { BackupManager } from './backupManager';
import { LocalFilesystemStorageProvider } from './localStorageManager';
import { resolveRuntimeModes } from './providers';
import { SqliteDatabaseService } from './sqliteDb';
import { TunnelManager } from './tunnelManager';
import { createWorkspaceRouter, type RouteAuthContext } from './workspaceRoutes';
import {
  classifyGeminiApiError,
  validateAndNormalizeGeminiAnalysis,
} from '../engine/geminiVideoAnalysis';

test('resolveRuntimeModes defaults strictly to local-first operation without paid cloud keys', () => {
  const prevBackup = process.env.BACKUP_ENABLED;
  const prevCloudProc = process.env.CLOUD_PROCESSING_ENABLED;
  try {
    delete process.env.BACKUP_ENABLED;
    delete process.env.CLOUD_PROCESSING_ENABLED;
    const modes = resolveRuntimeModes();
    assert.equal(modes.databaseMode, 'sqlite');
    assert.equal(modes.storageMode, 'local');
    assert.equal(modes.processingMode, 'local');
    assert.equal(modes.authMode, 'hybrid');
    assert.equal(modes.remoteAccessEnabled, false);
  } finally {
    if (prevBackup !== undefined) process.env.BACKUP_ENABLED = prevBackup;
    if (prevCloudProc !== undefined) process.env.CLOUD_PROCESSING_ENABLED = prevCloudProc;
  }
});

test('[Mocked External Cloud] S3CompatibleBackupProvider executes SigV4 upload, SHA-256 HEAD verify, download, and fault-tolerant backup preservation', async () => {
  const objects = new Map<string, { body: Buffer; headers: Record<string, string> }>();
  let failPutRequests = false;
  let lastAuthHeader = '';

  const mockS3Server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const ch of req) {
      chunks.push(Buffer.isBuffer(ch) ? ch : Buffer.from(ch));
    }
    const payload = Buffer.concat(chunks);
    const urlPath = (req.url || '/').split('?')[0];
    const objectKey = decodeURIComponent(urlPath.replace(/^\/roadshadow-bucket\//, ''));
    lastAuthHeader = String(req.headers.authorization || '');

    if (req.method === 'PUT') {
      if (failPutRequests) {
        res.statusCode = 500;
        res.end('Simulated S3 Outage');
        return;
      }
      const shaHeader = String(req.headers['x-amz-meta-roadshadow-sha256'] || '');
      objects.set(objectKey, {
        body: payload,
        headers: {
          'x-amz-meta-roadshadow-sha256': shaHeader,
          etag: `"${crypto.createHash('md5').update(payload).digest('hex')}"`,
        },
      });
      res.statusCode = 200;
      res.setHeader('ETag', objects.get(objectKey)!.headers.etag);
      res.end('OK');
      return;
    }

    if (req.method === 'HEAD') {
      const stored = objects.get(objectKey);
      if (!stored) {
        res.statusCode = 404;
        res.end();
        return;
      }
      res.statusCode = 200;
      res.setHeader('content-length', String(stored.body.length));
      if (stored.headers['x-amz-meta-roadshadow-sha256']) {
        res.setHeader(
          'x-amz-meta-roadshadow-sha256',
          stored.headers['x-amz-meta-roadshadow-sha256']
        );
      }
      res.setHeader('etag', stored.headers.etag);
      res.end();
      return;
    }

    if (req.method === 'GET') {
      if (urlPath === '/roadshadow-bucket' || urlPath === '/roadshadow-bucket/') {
        const xmlItems = Array.from(objects.entries())
          .map(
            ([key, val]) =>
              `<Contents><Key>${key}</Key><Size>${val.body.length}</Size><LastModified>${new Date().toISOString()}</LastModified></Contents>`
          )
          .join('');
        res.statusCode = 200;
        res.setHeader('content-type', 'application/xml');
        res.end(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult>${xmlItems}</ListBucketResult>`);
        return;
      }
      const stored = objects.get(objectKey);
      if (!stored) {
        res.statusCode = 404;
        res.end('NotFound');
        return;
      }
      res.statusCode = 200;
      res.end(stored.body);
      return;
    }

    if (req.method === 'DELETE') {
      objects.delete(objectKey);
      res.statusCode = 204;
      res.end();
      return;
    }

    res.statusCode = 405;
    res.end();
  });

  await new Promise<void>((resolve) => mockS3Server.listen(0, '127.0.0.1', resolve));
  const addr = mockS3Server.address();
  assert.ok(addr && typeof addr === 'object');
  const endpoint = `http://127.0.0.1:${addr.port}`;

  const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'roadshadow_s3_mock_'));
  let db: SqliteDatabaseService | null = null;
  const savedEnv = {
    ROADSHADOW_DATA_DIR: process.env.ROADSHADOW_DATA_DIR,
    BACKUP_ENABLED: process.env.BACKUP_ENABLED,
    BACKUP_PROVIDER: process.env.BACKUP_PROVIDER,
    BACKUP_BUCKET: process.env.BACKUP_BUCKET,
    BACKUP_ENDPOINT: process.env.BACKUP_ENDPOINT,
    BACKUP_ACCESS_KEY: process.env.BACKUP_ACCESS_KEY,
    BACKUP_SECRET_KEY: process.env.BACKUP_SECRET_KEY,
    BACKUP_PREFIX: process.env.BACKUP_PREFIX,
  };

  try {
    const cfg: CloudBackupConfig = {
      enabled: true,
      provider: 's3',
      bucket: 'roadshadow-bucket',
      region: 'us-east-1',
      prefix: 'backups/',
      endpoint,
      accessKey: 'TESTACCESSKEY1234',
      secretKey: 'TESTSECRETKEY567890',
      includeOriginals: false,
    };
    const s3 = new S3CompatibleBackupProvider(cfg);
    assert.equal(s3.isConfigured(), true);

    // 1. Direct upload + SHA-256 read-after-write verify + download + list + delete
    const sampleFile = path.join(tmpRoot, 'snapshot.bin');
    await fs.promises.writeFile(sampleFile, 'roadshadow-sqlite-snapshot-payload');
    const expectedSha = crypto
      .createHash('sha256')
      .update('roadshadow-sqlite-snapshot-payload')
      .digest('hex');

    const up = await s3.upload(sampleFile, 'test_bkp/roadshadow.db', expectedSha);
    assert.equal(up.ok, true);
    assert.equal(up.verifiedSha256, expectedSha);
    assert.match(lastAuthHeader, /^AWS4-HMAC-SHA256 Credential=TESTACCESSKEY1234\//);

    const ver = await s3.verify('test_bkp/roadshadow.db', expectedSha);
    assert.equal(ver.valid, true);
    assert.equal(ver.actualSha256, expectedSha);

    const badVer = await s3.verify('test_bkp/roadshadow.db', '0000badsha');
    assert.equal(badVer.valid, false);
    assert.match(badVer.error || '', /SHA-256|mismatch/i);

    const downloaded = path.join(tmpRoot, 'restored.bin');
    await s3.download('test_bkp/roadshadow.db', downloaded);
    assert.equal(
      await fs.promises.readFile(downloaded, 'utf8'),
      'roadshadow-sqlite-snapshot-payload'
    );

    const listed = await s3.listBackups();
    assert.ok(listed.some((item) => item.objectKey.endsWith('test_bkp/roadshadow.db')));

    // 2. Hybrid BackupManager outage tolerance: if S3 returns 500, local SQLite backup remains Verified locally
    process.env.ROADSHADOW_DATA_DIR = path.join(tmpRoot, 'ROADSHADOW_DATA');
    process.env.BACKUP_ENABLED = 'true';
    process.env.BACKUP_PROVIDER = 's3';
    process.env.BACKUP_BUCKET = 'roadshadow-bucket';
    process.env.BACKUP_ENDPOINT = endpoint;
    process.env.BACKUP_ACCESS_KEY = 'TESTACCESSKEY1234';
    process.env.BACKUP_SECRET_KEY = 'TESTSECRETKEY567890';
    process.env.BACKUP_PREFIX = 'backups/';

    const storage = new LocalFilesystemStorageProvider(tmpRoot);
    db = new SqliteDatabaseService(path.join(storage.getDirs().database, 'roadshadow.db'));
    const backupManager = new BackupManager(tmpRoot, storage, db);

    const okBackup = await backupManager.createBackup({
      ownerId: 'uid_cloud_1',
      includeReports: true,
      includeEvidence: false,
    });
    assert.equal(okBackup.manifest.cloudUploaded, true);
    assert.equal(okBackup.backup_status, 'Verified');

    failPutRequests = true;
    const partialBackup = await backupManager.createBackup({
      ownerId: 'uid_cloud_1',
      includeReports: true,
      includeEvidence: false,
    });
    assert.equal(partialBackup.manifest.cloudUploaded, false);
    assert.ok(partialBackup.manifest.cloudError);
    assert.equal(partialBackup.backup_status, 'Local Verified · Cloud Failed');
    const localVerify = await backupManager.verifyBackup(partialBackup.id);
    assert.equal(localVerify.valid, true);
    assert.equal(localVerify.sqliteIntegrityOk, true);
  } finally {
    db?.close();
    await new Promise<void>((resolve) => mockS3Server.close(() => resolve()));
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await fs.promises.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('[Mocked Gemini Responses] classifyGeminiApiError and validateAndNormalizeGeminiAnalysis handle 429, timeout, auth 401, and malformed JSON safely', () => {
  const err429 = classifyGeminiApiError(new Error('429 RESOURCE_EXHAUSTED quota exceeded'));
  assert.equal(err429.retryable, true);

  const errTimeout = classifyGeminiApiError(new Error('Request timed out after 30000ms'));
  assert.equal(errTimeout.retryable, true);

  const errAuth = classifyGeminiApiError(new Error('401 API_KEY_INVALID'));
  assert.equal(errAuth.retryable, false);

  // Malformed JSON must fail cleanly without uncaught crash
  assert.throws(() =>
    validateAndNormalizeGeminiAnalysis('not-valid-json{{{', {
      durationSec: 12,
      modelVersion: 'gemini-3.1-flash-lite',
    })
  );

  // Valid response clamps out-of-range timestamps to actual duration
  const normalized = validateAndNormalizeGeminiAnalysis(
    JSON.stringify({
      video_summary: 'Observed crossing interaction at junction.',
      duration_seconds: 10,
      events: [
        {
          timestamp_start: '00:08',
          timestamp_end: '00:25',
          is_approximate: false,
          event: 'Car braked before crosswalk',
          objects_detected: ['car', 'person'],
          activity: 'Crossing interaction',
          confidence: 'high',
          risk_level: 'high',
          reason: 'Tracks converged near intersection center.',
        },
      ],
      detected_objects: [{ label: 'car', count_estimate: 1, notes: 'Main approach' }],
      important_moments: [
        { timestamp: '00:08', is_approximate: false, description: 'Braking onset' },
      ],
      safety_observations: ['Uncalibrated camera; speeds estimated in image space.'],
      overall_assessment: 'Elevated junction interaction requiring human review.',
    }),
    { durationSec: 10, modelVersion: 'gemini-4-hydrogen (CV Grounded)' }
  );
  assert.equal(normalized.duration_seconds, 10);
  assert.equal(normalized.events.length, 1);
  assert.equal(normalized.events[0]?.timestamp_end_sec, 10);
  assert.equal(normalized.events[0]?.is_approximate, true);
});

test('[Live Local Auth & Isolation] workspaceRoutes enforces auth 401, RBAC 403, Demo isolation, and per-user SQLite tenant boundaries', async () => {
  const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'roadshadow_ws_auth_'));
  let db: SqliteDatabaseService | null = null;
  let server: http.Server | null = null;
  const prevDataDir = process.env.ROADSHADOW_DATA_DIR;

  try {
    process.env.ROADSHADOW_DATA_DIR = path.join(tmpRoot, 'ROADSHADOW_DATA');
    const storage = new LocalFilesystemStorageProvider(tmpRoot);
    db = new SqliteDatabaseService(path.join(storage.getDirs().database, 'roadshadow.db'));
    const backupManager = new BackupManager(tmpRoot, storage, db);
    const tunnelManager = new TunnelManager(3000);

    const userA = db.registerLocalUser({
      displayName: 'User A Admin',
      email: 'a@roadshadow.local',
      password: 'PasswordA123!',
    });
    const userB = db.registerLocalUser({
      displayName: 'User B Analyst',
      email: 'b@roadshadow.local',
      password: 'PasswordB123!',
    });

    const app = express();
    app.use(express.json());
    const resolveCtx = (req: express.Request): RouteAuthContext | null => {
      if (req.headers['x-roadshadow-demo-mode'] === 'true') {
        const roleHeader = String(req.headers['x-roadshadow-demo-role'] || 'ANALYST').toUpperCase();
        const role: RouteAuthContext['role'] =
          roleHeader === 'VIEWER'
            ? 'VIEWER'
            : roleHeader === 'ADMINISTRATOR'
              ? 'ADMINISTRATOR'
              : 'ANALYST';
        return {
          authenticated: true,
          isDemoSession: true,
          uid: `demo_${role.toLowerCase()}`,
          email: 'demo@roadshadow.local',
          emailVerified: true,
          role,
          isAdmin: role === 'ADMINISTRATOR',
        };
      }
      const auth = String(req.headers.authorization || '');
      if (!auth.startsWith('Bearer ')) return null;
      const tok = auth.slice(7).trim();
      const verified = db!.verifyLocalSession(tok);
      if (!verified) return null;
      return {
        authenticated: true,
        isDemoSession: false,
        uid: verified.uid,
        email: verified.email,
        emailVerified: Boolean(verified.email_verified),
        role: verified.role,
        isAdmin: verified.role === 'ADMINISTRATOR',
      };
    };

    const router = createWorkspaceRouter({
      runtimeModes: resolveRuntimeModes(),
      storageProvider: storage,
      sqliteDb: db,
      backupManager,
      tunnelManager,
      requireAuth: (allowedRoles) => (req, res, next) => {
        const ctx = resolveCtx(req);
        if (!ctx) {
          res.status(401).json({
            error: 'Authentication required. Sign in with your account or enter Demo Mode.',
          });
          return;
        }
        if (allowedRoles && !allowedRoles.includes(ctx.role)) {
          res.status(403).json({ error: 'Insufficient permissions.' });
          return;
        }
        (req as express.Request & { authContext?: RouteAuthContext }).authContext = ctx;
        next();
      },
      requireAuthOrMediaToken: (req, res, next) => {
        const ctx = resolveCtx(req);
        if (!ctx) {
          res.status(401).json({ error: 'Authentication required.' });
          return;
        }
        (req as express.Request & { authContext?: RouteAuthContext }).authContext = ctx;
        next();
      },
      createMediaToken: (ctx) => `media_${ctx.uid}`,
      getQueueSummary: () => ({
        mode: 'local',
        maxConcurrent: 1,
        activeJobId: null,
        queuedJobIds: [],
      }),
      probeCvWorkerHealth: async () => ({ status: 'available' }),
      recordSystemError: () => {},
      getRecentSystemErrors: () => [],
    });
    app.use(router);

    server = http.createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr === 'object');
    const base = `http://127.0.0.1:${addr.port}`;

    // 1. Unauthenticated access must fail with exact 401 message
    const unauthResp = await fetch(`${base}/api/workspace/bootstrap`);
    assert.equal(unauthResp.status, 401);
    const unauthBody = (await unauthResp.json()) as { error: string };
    assert.match(unauthBody.error, /Authentication required/i);

    // 2. User A hydrates & saves a video; User B must NOT see User A's project/video
    const bootA = await fetch(`${base}/api/workspace/bootstrap`, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    assert.equal(bootA.status, 200);
    const snapA = (await bootA.json()) as {
      projects: Array<{ id: string }>;
      locations: Array<{ id: string }>;
      cameras: Array<{ id: string }>;
    };
    const saveA = await fetch(`${base}/api/workspace/videos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${userA.token}`,
      },
      body: JSON.stringify({
        video: {
          id: 'vid_tenant_a',
          projectId: snapA.projects[0].id,
          locationId: snapA.locations[0].id,
          cameraId: snapA.cameras[0].id,
          title: 'Private Junction Video',
          fileName: 'private.mp4',
          storedFileName: 'vid_tenant_a_private.mp4',
          mimeType: 'video/mp4',
          fileSizeBytes: 4096,
          fileUrl: '/api/uploads/files/vid_tenant_a_private.mp4',
          recordingDate: '2026-12-06',
          recordingTime: '14:30',
          roadType: 'Intersection',
          description: 'Tenant A isolated test video',
          durationSec: 8,
          status: 'Completed',
        },
        events: [],
      }),
    });
    assert.equal(saveA.status, 201);

    const bootB = await fetch(`${base}/api/workspace/bootstrap`, {
      headers: { Authorization: `Bearer ${userB.token}` },
    });
    const snapB = (await bootB.json()) as { videos: Array<{ id: string }> };
    assert.equal(snapB.videos.some((v) => v.id === 'vid_tenant_a'), false);

    // 3. Demo VIEWER must receive 403 on write mutation; Demo bootstrap stays isolated from SQLite
    const viewerWrite = await fetch(`${base}/api/workspace/videos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Roadshadow-Demo-Mode': 'true',
        'X-Roadshadow-Demo-Role': 'VIEWER',
      },
      body: JSON.stringify({
        video: { id: 'vid_demo_x', projectId: 'p1', locationId: 'l1', cameraId: 'c1' },
      }),
    });
    assert.equal(viewerWrite.status, 403);

    const demoBoot = await fetch(`${base}/api/workspace/bootstrap`, {
      headers: {
        'X-Roadshadow-Demo-Mode': 'true',
        'X-Roadshadow-Demo-Role': 'ADMINISTRATOR',
      },
    });
    const demoJson = (await demoBoot.json()) as { mode: string };
    assert.equal(demoJson.mode, 'demo');
  } finally {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    db?.close();
    if (prevDataDir === undefined) delete process.env.ROADSHADOW_DATA_DIR;
    else process.env.ROADSHADOW_DATA_DIR = prevDataDir;
    await fs.promises.rm(tmpRoot, { recursive: true, force: true });
  }
});
