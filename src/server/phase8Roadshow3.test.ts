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

async function bootAppInstance(tmpRoot: string) {
  const dataDir = path.join(tmpRoot, 'ROADSHADOW_DATA');
  process.env.ROADSHADOW_DATA_DIR = dataDir;
  const storage = new LocalFilesystemStorageProvider(tmpRoot);
  const dirs = storage.getDirs();
  const db = new SqliteDatabaseService(path.join(dirs.database, 'roadshadow.db'));
  const backupManager = new BackupManager(tmpRoot, storage, db);
  const tunnelManager = new TunnelManager(3000);
  const mediaSecret = crypto.randomBytes(32).toString('hex');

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
  app.use(
    createWorkspaceRouter({
      sqliteDb: db,
      storageProvider: storage,
      backupManager,
      tunnelManager,
      runtimeModes: resolveRuntimeModes(),
      requireAuth,
      requireAuthOrMediaToken: requireAuth(),
      createMediaToken,
      getQueueSummary: () => ({ mode: 'local', maxConcurrent: 1, activeJobId: null, queuedJobIds: [] }),
      probeCvWorkerHealth: async () => ({ status: 'available', workerReachable: true }),
      recordSystemError: () => {},
      getRecentSystemErrors: () => [],
    })
  );

  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as { port: number };
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    db,
    close: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}

test('ROADSHOW 3.0 SQLite v6 persists 3D scenes & Validation Lab missed events across restarts', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'roadshow3-test-'));
  const boot1 = await bootAppInstance(tmpRoot);

  try {
    const regA = await fetch(`${boot1.baseUrl}/api/auth/local/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: 'Akshit',
        email: 'akshit@roadshow.test',
        password: 'password123',
      }),
    });
    assert.equal(regA.status, 201);
    const { token: tokenA } = (await regA.json()) as { token: string };

    const regB = await fetch(`${boot1.baseUrl}/api/auth/local/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        displayName: 'Other User',
        email: 'other@roadshow.test',
        password: 'password123',
      }),
    });
    assert.equal(regB.status, 201);
    const { token: tokenB } = (await regB.json()) as { token: string };

    const sceneResp = await fetch(`${boot1.baseUrl}/api/workspace/3d-scenes`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenB}`,
      },
      body: JSON.stringify({
        id: 'scene3d_b_1',
        projectId: 'proj_b',
        title: 'User B Intersection 3D',
        inputType: 'single_photo',
        reliability: 'approximate_visual_uncalibrated',
        topology: '4_arm_intersection',
        orientationDeg: 15,
        laneCountPrimary: 2,
        laneCountCross: 2,
        sceneWidthM: 36,
        sceneLengthM: 36,
        hasSidewalks: true,
        hasPedestrianCrossings: true,
        referencePhotos: [],
        elements: [],
        uncertaintyNote: 'Approximate',
      }),
    });
    assert.equal(sceneResp.status, 201);

    const missedResp = await fetch(`${boot1.baseUrl}/api/workspace/missed-events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenB}`,
      },
      body: JSON.stringify({
        id: 'missed_b_1',
        projectId: 'proj_b',
        videoId: 'vid_b',
        locationId: 'loc_b',
        timestampSec: 14.2,
        roadUsers: ['person', 'motorcycle'],
        conflictType: 'Pedestrian versus vehicle',
        lightingCondition: 'night',
        description: 'Unlit crosswalk near-miss missed by detector',
      }),
    });
    assert.equal(missedResp.status, 201);

    await boot1.close();
    const boot2 = await bootAppInstance(tmpRoot);

    try {
      const listScenes = await fetch(`${boot2.baseUrl}/api/workspace/3d-scenes`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert.equal(listScenes.status, 200);
      const scenesJson = (await listScenes.json()) as { scenes: Array<{ id: string }> };
      assert.equal(scenesJson.scenes.length, 1);
      assert.equal(scenesJson.scenes[0].id, 'scene3d_b_1');

      const listMissed = await fetch(`${boot2.baseUrl}/api/workspace/missed-events`, {
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert.equal(listMissed.status, 200);
      const missedJson = (await listMissed.json()) as { missedEvents: Array<{ id: string }> };
      assert.equal(missedJson.missedEvents.length, 1);
      assert.equal(missedJson.missedEvents[0].id, 'missed_b_1');

      const delResp = await fetch(`${boot2.baseUrl}/api/workspace/missed-events/missed_b_1`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${tokenB}` },
      });
      assert.equal(delResp.status, 200);
      const delJson = (await delResp.json()) as { deleted: boolean };
      assert.equal(delJson.deleted, true);

      const adminBoot = await fetch(`${boot2.baseUrl}/api/workspace/bootstrap`, {
        headers: { Authorization: `Bearer ${tokenA}` },
      });
      assert.equal(adminBoot.status, 200);
      const bootJson = (await adminBoot.json()) as { road3dScenes: unknown[] };
      assert.ok(Array.isArray(bootJson.road3dScenes));
    } finally {
      await boot2.close();
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
