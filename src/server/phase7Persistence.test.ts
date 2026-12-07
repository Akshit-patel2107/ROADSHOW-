import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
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

function loadOrCreatePersistentSecret(dbDir: string): string {
  const file = path.join(dbDir, '.media_secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const s = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, s, { mode: 0o600 });
  return s;
}

async function bootAppInstance(tmpRoot: string) {
  const dataDir = path.join(tmpRoot, 'ROADSHADOW_DATA');
  process.env.ROADSHADOW_DATA_DIR = dataDir;
  const storage = new LocalFilesystemStorageProvider(tmpRoot);
  const dirs = storage.getDirs();
  const db = new SqliteDatabaseService(path.join(dirs.database, 'roadshadow.db'));
  const backupManager = new BackupManager(tmpRoot, storage, db);
  const tunnelManager = new TunnelManager(3000);
  const mediaSecret = loadOrCreatePersistentSecret(dirs.database);

  const createMediaToken = (ctx: RouteAuthContext) => {
    const exp = Date.now() + 3600_000;
    const payload = Buffer.from(JSON.stringify({ uid: ctx.uid, role: ctx.role, exp })).toString('base64url');
    const sig = crypto.createHmac('sha256', mediaSecret).update(payload).digest('base64url');
    return `${payload}.${sig}`;
  };

  const verifyMediaToken = (tok: string): RouteAuthContext | null => {
    const [payload, sig] = tok.split('.');
    if (!payload || !sig) return null;
    const expected = crypto.createHmac('sha256', mediaSecret).update(payload).digest('base64url');
    if (sig !== expected) return null;
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid: string;
      role: RouteAuthContext['role'];
      exp: number;
    };
    if (Date.now() > parsed.exp) return null;
    return {
      authenticated: true,
      isDemoSession: false,
      uid: parsed.uid,
      email: null,
      emailVerified: true,
      role: parsed.role,
      isAdmin: parsed.role === 'ADMINISTRATOR',
    };
  };

  const resolveCtx = (req: express.Request): RouteAuthContext | null => {
    const auth = String(req.headers.authorization || '');
    if (auth.startsWith('Bearer ')) {
      const u = db.verifyLocalSession(auth.slice(7).trim());
      if (u) {
        return {
          authenticated: true,
          isDemoSession: false,
          uid: u.uid,
          email: u.email,
          emailVerified: true,
          role: u.role,
          isAdmin: u.role === 'ADMINISTRATOR',
        };
      }
    }
    const qTok = typeof req.query.mediaToken === 'string' ? req.query.mediaToken.trim() : '';
    if (qTok) return verifyMediaToken(qTok);
    return null;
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
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      req.authContext = ctx;
      next();
    };
  };

  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    if (/\.(db|sqlite|db-wal|db-shm)$/i.test(req.path)) {
      res.status(403).json({ error: 'Direct access to database files is forbidden.' });
      return;
    }
    next();
  });

  app.use(
    createWorkspaceRouter({
      runtimeModes: resolveRuntimeModes(),
      storageProvider: storage,
      sqliteDb: db,
      backupManager,
      tunnelManager,
      requireAuth,
      requireAuthOrMediaToken: requireAuth(),
      createMediaToken,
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
      isBlockedHost: () => false,
    })
  );
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    db,
    storage,
    backupManager,
    stop: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}

test('Phase 7 Persistence, Restart Survival, Logout/Re-Login, Backup/Restore & HTTP Security Audit', async () => {
  const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'roadshadow_p7_'));
  let inst1 = await bootAppInstance(tmpRoot);
  try {
    // 1. Register user, save persistent video + defect + incident + evidence screenshot
    const reg = await fetch(`${inst1.baseUrl}/api/auth/local/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: 'Persist Engineer',
        email: 'persist@roadshow.local',
        password: 'StrongPassword123!',
      }),
    });
    assert.equal(reg.status, 201);
    const regJson = await reg.json();
    const token1 = regJson.token as string;
    const mediaToken1 = regJson.mediaToken as string;
    const uid = regJson.user.uid as string;

    const snap = inst1.db.getWorkspaceSnapshot(uid, true);
    inst1.db.upsertVideoRecord({
      id: 'vid_persist_1',
      projectId: snap.projects[0].id,
      locationId: snap.locations[0].id,
      cameraId: snap.cameras[0].id,
      ownerId: uid,
      title: 'Restart Survival Clip',
      fileName: 'survive.mp4',
      mimeType: 'video/mp4',
      fileSizeBytes: 4096,
      fileUrl: '/api/uploads/files/survive.mp4',
      recordingDate: '2026-12-07',
      recordingTime: '15:00',
      roadType: 'Highway',
      description: 'Persistence check',
      durationSec: 10,
      status: 'Completed',
    });

    const shotPath = path.join(inst1.storage.getDirs().evidenceScreenshots, 'ev_vid_persist_1_1.jpg');
    await fs.promises.writeFile(shotPath, Buffer.from([0xff, 0xd8, 0xff, 0xd9]));

    const incCreate = await fetch(`${inst1.baseUrl}/api/phase6/incidents`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token1}` },
      body: JSON.stringify({
        sourceEventId: 'ev_persist_1',
        sourceEventTable: 'conflict_events',
        videoId: 'vid_persist_1',
        projectId: snap.projects[0].id,
        locationId: snap.locations[0].id,
        incidentType: 'Crossing conflict',
        title: 'Persistent Incident Across Restart',
        description: 'Must survive server shutdown and logout',
        severity: 'high',
        priority: 'HIGH',
      }),
    });
    assert.equal(incCreate.status, 201);
    const incId = (await incCreate.json()).incident.id as string;

    // 2. Real Backup & Integrity Check before simulated crash/restart
    const backup = await inst1.backupManager.createBackup({
      ownerId: uid,
      backupType: 'manual',
      includeReports: true,
      includeEvidence: true,
      notes: 'Phase 7 release verification snapshot',
    });
    assert.equal(backup.verified, 1);

    // Logout must revoke session token WITHOUT deleting data
    await fetch(`${inst1.baseUrl}/api/auth/local/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token1}` },
    });
    const afterLogout = await fetch(`${inst1.baseUrl}/api/phase6/incidents`, {
      headers: { Authorization: `Bearer ${token1}` },
    });
    assert.equal(afterLogout.status, 401);

    // 3. Simulate Complete Server Shutdown + Fresh Server Boot on Same Persistent Directory
    await inst1.stop();
    const inst2 = await bootAppInstance(tmpRoot);
    try {
      // Previously issued mediaToken1 MUST still validate using persisted .media_secret!
      const shotRes = await fetch(
        `${inst2.baseUrl}/api/evidence/screenshots/ev_vid_persist_1_1.jpg?mediaToken=${encodeURIComponent(mediaToken1)}`
      );
      assert.equal(shotRes.status, 200);
      assert.equal(shotRes.headers.get('x-content-type-options'), 'nosniff');

      // Direct DB exposure blocked with 403; unknown /api route returns 404 JSON
      const dbBlocked = await fetch(`${inst2.baseUrl}/roadshadow.db`);
      assert.equal(dbBlocked.status, 403);
      const notFoundApi = await fetch(`${inst2.baseUrl}/api/does-not-exist`);
      assert.equal(notFoundApi.status, 404);
      const nfJson = await notFoundApi.json();
      assert.equal(nfJson.error, 'API endpoint not found.');

      // Re-login after restart and verify video + incident survived intact
      const login2 = await fetch(`${inst2.baseUrl}/api/auth/local/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'persist@roadshow.local', password: 'StrongPassword123!' }),
      });
      assert.equal(login2.status, 200);
      const token2 = (await login2.json()).token as string;

      const bootRes = await fetch(`${inst2.baseUrl}/api/workspace/bootstrap`, {
        headers: { Authorization: `Bearer ${token2}` },
      });
      const bootJson = await bootRes.json();
      assert.ok(bootJson.videos.some((v: { id: string }) => v.id === 'vid_persist_1'));

      const incFetch = await fetch(`${inst2.baseUrl}/api/phase6/incidents/${incId}`, {
        headers: { Authorization: `Bearer ${token2}` },
      });
      assert.equal(incFetch.status, 200);
      assert.equal((await incFetch.json()).incident.title, 'Persistent Incident Across Restart');

      // 4. Delete row then Restore from verified backup and confirm recovery!
      inst2.db.deleteVideoAndMetadata('vid_persist_1', uid, true);
      assert.equal(inst2.db.getVideoById('vid_persist_1'), null);

      const restored = await inst2.backupManager.restoreBackup(backup.id, uid);
      assert.equal(restored.restored, true);
      assert.equal(restored.backupId, backup.id);
      assert.ok(inst2.db.getVideoById('vid_persist_1') !== null, 'Restored database must recover deleted video record');
    } finally {
      await inst2.stop();
    }
  } finally {
    delete process.env.ROADSHADOW_DATA_DIR;
    await fs.promises.rm(tmpRoot, { recursive: true, force: true });
  }
});
