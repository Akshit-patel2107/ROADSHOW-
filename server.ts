import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import { resolveRuntimeModes } from './src/server/providers';
import { LocalFilesystemStorageProvider, resolveConfinedPath } from './src/server/localStorageManager';
import { SqliteDatabaseService } from './src/server/sqliteDb';
import { BackupManager } from './src/server/backupManager';
import { TunnelManager } from './src/server/tunnelManager';
import { createWorkspaceRouter, type RouteAuthContext } from './src/server/workspaceRoutes';
import { createPhase6Router } from './src/server/phase6Routes';
import {
  buildDetectionsSummaryFromGemini,
  classifyGeminiApiError,
  formatSecondsToTimestamp,
  mapGeminiAnalysisToConflictEvents,
  validateAndNormalizeGeminiAnalysis,
  type GeminiVideoAnalysis,
} from './src/engine/geminiVideoAnalysis';
import { mapCvConflictsToConflictEvents } from './src/engine/cvTrajectoryAnalyzer';
import { computeRoadRiskAssessment } from './src/engine/roadRiskEngine';
import { buildRoadshadowAiVideoSummary } from './src/engine/videoIntelligenceSummary';
import {
  deduplicateAdjacentFrames,
  mergeSegmentAnalyses,
  normalizeQualityMode,
  partitionSegmentsForRetry,
  planVideoSegments,
  QUALITY_MODE_CONFIGS,
  runWithBoundedConcurrency,
  selectDetailedTargetWindows,
  type SampledFramePayload,
  type SegmentAnalysisResult,
} from './src/engine/videoPipelinePlanner';
import {
  buildAutoSafetyReportPayload,
  buildAutoVideoSceneSpec,
  derivePipelineModuleStatuses,
  type PipelineModuleStep,
} from './src/engine/pipelineOrchestrator';
import type {
  AnalysisQualityMode,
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
  ProcessingTimings,
  RoadDefectRecord,
  RoadLocation,
  RoadRiskAssessmentRecord,
  RoadshadowAiVideoSummary,
  SegmentProgressSummary,
  TrackedTrajectory,
  TrafficIntelligenceRecord,
  TrafficIntervalStat,
  UnusualActivityRecord,
  VideoCoverageSummary,
  VideoRecord,
  VideoRoadDamageSummary,
} from './src/types/roadshadow';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const MAX_UPLOAD_MB = Math.max(10, Math.min(1024, Number(process.env.MAX_UPLOAD_MB || 250)));
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const GEMINI_FAST_SCAN_MODEL = process.env.GEMINI_FAST_SCAN_MODEL?.trim() || 'gemini-3.5-flash-lite';
const GEMINI_DETAILED_MODEL = process.env.GEMINI_DETAILED_MODEL?.trim() || 'gemini-3.6-flash';
const GEMINI_FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.1-flash-lite'];
const GEMINI_VIDEO_MODEL = `${GEMINI_FAST_SCAN_MODEL} (Fast Scan) + ${GEMINI_DETAILED_MODEL} (Detailed)`;
const GEMINI_SEGMENT_TIMEOUT_MS = Math.max(
  15000,
  Math.min(90000, Number(process.env.GEMINI_SEGMENT_TIMEOUT_MS || 45000))
);
const CV_SERVICE_TIMEOUT_MS = Math.max(
  30000,
  Math.min(3600000, Number(process.env.CV_SERVICE_TIMEOUT_MS || 1800000))
);
const CV_SERVICE_STALL_TIMEOUT_MS = Math.max(
  60000,
  Math.min(600000, Number(process.env.CV_SERVICE_STALL_TIMEOUT_MS || 180000))
);
const ANALYSIS_RATE_LIMIT_MAX = 120;
const ANALYSIS_RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000;
const runtimeModes = resolveRuntimeModes();
const storageProvider = new LocalFilesystemStorageProvider(__dirname);
const storageDirs = storageProvider.getDirs();
const UPLOADS_DIR = storageDirs.videosOriginals;
const TEMP_UPLOADS_DIR = storageDirs.videosTemporary;
const THUMBNAILS_DIR = storageDirs.videosThumbnails;
const ANNOTATED_DIR = storageDirs.videosProcessed;
const ANALYSES_DIR = path.resolve(__dirname, 'uploads', 'analyses');
const sqliteDb = new SqliteDatabaseService(path.join(storageDirs.database, 'roadshadow.db'));
const backupManager = new BackupManager(__dirname, storageProvider, sqliteDb);
const tunnelManager = new TunnelManager(PORT);
const BOOTSTRAPPED_ADMIN_EMAIL = 'akshitpatel2107@gmail.com';
const recentSystemErrors: Array<{ timestamp: string; message: string }> = [];

function recordSystemError(msg: string) {
  recentSystemErrors.unshift({ timestamp: new Date().toISOString(), message: msg.slice(0, 500) });
  if (recentSystemErrors.length > 30) recentSystemErrors.length = 30;
}

const MEDIA_TOKEN_SECRET = (() => {
  const fromEnv = process.env.MEDIA_TOKEN_SECRET?.trim();
  if (fromEnv && fromEnv.length >= 16) return fromEnv;
  const secretFile = path.join(storageDirs.database, '.media_secret');
  try {
    if (fs.existsSync(secretFile)) {
      const stored = fs.readFileSync(secretFile, 'utf8').trim();
      if (stored.length >= 32) return stored;
    }
    const generated = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(secretFile, generated, { mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(32).toString('hex');
  }
})();

if (!fs.existsSync(ANALYSES_DIR)) {
  fs.mkdirSync(ANALYSES_DIR, { recursive: true });
}

function loadFirebaseProjectId(): string {
  if (process.env.FIREBASE_PROJECT_ID) return process.env.FIREBASE_PROJECT_ID.trim();
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { projectId?: string };
      if (parsed.projectId) return parsed.projectId;
    }
  } catch {
    // Fallback below
  }
  return '';
}

const FIREBASE_PROJECT_ID = loadFirebaseProjectId();

function structuredLog(
  level: 'INFO' | 'WARN' | 'ERROR',
  event: string,
  meta: Record<string, unknown> = {}
) {
  const entry = {
    timestamp: new Date().toISOString(),
    service: 'roadshadow-api',
    level,
    event,
    ...meta,
  };
  if (level === 'ERROR') console.error(JSON.stringify(entry));
  else console.log(JSON.stringify(entry));
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// --- Real Server-Side Firebase ID Token Verification (RS256 via Google Public x509 Certs) ---
type Role = 'ADMINISTRATOR' | 'ANALYST' | 'VIEWER';

interface AuthContext {
  authenticated: boolean;
  isDemoSession: boolean;
  uid: string;
  email: string | null;
  emailVerified: boolean;
  role: Role;
  isAdmin: boolean;
}

declare global {
  namespace Express {
    interface Request {
      authContext?: AuthContext;
    }
  }
}

let cachedCerts: Record<string, string> | null = null;
let certCacheExpiresAt = 0;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && now < certCacheExpiresAt) {
    return cachedCerts;
  }
  try {
    const resp = await fetch(
      'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
      { signal: AbortSignal.timeout(5000) }
    );
    if (!resp.ok) {
      throw new Error(`Unable to fetch Google Auth public keys (HTTP ${resp.status}).`);
    }
    const cacheControl = resp.headers.get('cache-control') || '';
    const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
    const ttlMs = maxAgeMatch ? Math.min(3600000, Number(maxAgeMatch[1]) * 1000) : 300000;
    cachedCerts = (await resp.json()) as Record<string, string>;
    certCacheExpiresAt = now + ttlMs;
    return cachedCerts;
  } catch (err) {
    if (cachedCerts) {
      structuredLog('WARN', 'firebase_cert_refresh_failed_using_stale_cache', {
        error: err instanceof Error ? err.message : String(err),
      });
      return cachedCerts;
    }
    throw err;
  }
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const raw = Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
  return JSON.parse(raw) as T;
}

async function verifyFirebaseIdToken(token: string): Promise<{
  uid: string;
  email: string | null;
  emailVerified: boolean;
} | null> {
  if (!FIREBASE_PROJECT_ID) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };
  try {
    header = decodeBase64UrlJson(headerB64);
    payload = decodeBase64UrlJson(payloadB64);
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || !header.kid) return null;
  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) return null;
  if (!payload.iat || payload.iat > nowSec + 300) return null;
  if (payload.aud !== FIREBASE_PROJECT_ID) return null;
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) return null;

  const certs = await getFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) return null;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const signature = Buffer.from(
    sigB64.replace(/-/g, '+').replace(/_/g, '/'),
    'base64'
  );
  const valid = verifier.verify(certPem, signature);
  if (!valid) return null;

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : null,
    emailVerified: payload.email_verified === true,
  };
}

function createMediaToken(ctx: RouteAuthContext): string {
  const payload = Buffer.from(
    JSON.stringify({
      uid: ctx.uid,
      role: ctx.role,
      isAdmin: ctx.isAdmin,
      isDemoSession: ctx.isDemoSession,
      exp: Date.now() + 6 * 60 * 60 * 1000,
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', MEDIA_TOKEN_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyMediaToken(token: string): RouteAuthContext | null {
  const dot = token.indexOf('.');
  if (dot <= 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = crypto.createHmac('sha256', MEDIA_TOKEN_SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid: string;
      role: Role;
      isAdmin: boolean;
      isDemoSession: boolean;
      exp: number;
    };
    if (!parsed.exp || parsed.exp <= Date.now() || !parsed.uid) return null;
    return {
      authenticated: true,
      isDemoSession: Boolean(parsed.isDemoSession),
      uid: parsed.uid,
      email: null,
      emailVerified: true,
      role: parsed.role || 'ANALYST',
      isAdmin: Boolean(parsed.isAdmin),
    };
  } catch {
    return null;
  }
}

async function resolveAuthContext(req: Request): Promise<AuthContext | null> {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      if (token.startsWith('rs_loc_')) {
        const localUser = sqliteDb.verifyLocalSession(token);
        if (localUser) {
          return {
            authenticated: true,
            isDemoSession: false,
            uid: localUser.uid,
            email: localUser.email,
            emailVerified: Boolean(localUser.email_verified),
            role: localUser.role,
            isAdmin: localUser.role === 'ADMINISTRATOR',
          };
        }
        return null;
      }
      try {
        const verified = await verifyFirebaseIdToken(token);
        if (verified) {
          const isBootAdmin =
            verified.emailVerified &&
            verified.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL;
          const dbUser = sqliteDb.ensureUserRecord({
            uid: verified.uid,
            email: verified.email || `${verified.uid}@firebase.roadshadow`,
            displayName: verified.email?.split('@')[0] || 'Road Safety Analyst',
            role: isBootAdmin ? 'ADMINISTRATOR' : undefined,
            authProvider: 'firebase',
            emailVerified: verified.emailVerified,
          });
          return {
            authenticated: true,
            isDemoSession: false,
            uid: verified.uid,
            email: verified.email,
            emailVerified: verified.emailVerified,
            role: dbUser.role,
            isAdmin: dbUser.role === 'ADMINISTRATOR' || isBootAdmin,
          };
        }
      } catch (err) {
        structuredLog('WARN', 'token_verification_error', {
          error: err instanceof Error ? err.message : 'verification_failed',
        });
      }
      return null;
    }
  }

  // Sandboxed Demo Mode session (explicitly opt-in, isolated under demo_workspace namespace)
  if (req.headers['x-roadshadow-demo-mode'] === 'true') {
    const rawDemoRole = String(req.headers['x-roadshadow-demo-role'] || 'ANALYST').toUpperCase();
    const demoRole: Role =
      rawDemoRole === 'ADMINISTRATOR' || rawDemoRole === 'ANALYST' || rawDemoRole === 'VIEWER'
        ? rawDemoRole
        : 'ANALYST';
    return {
      authenticated: true,
      isDemoSession: true,
      uid: 'demo_workspace',
      email: null,
      emailVerified: false,
      role: demoRole,
      isAdmin: false, // Demo sessions NEVER gain live admin privileges across real users
    };
  }

  return null;
}

function requireAuthOrMediaToken(req: Request, res: Response, next: NextFunction) {
  void (async () => {
    const headerCtx = await resolveAuthContext(req);
    if (headerCtx) {
      req.authContext = headerCtx;
      next();
      return;
    }
    const queryToken = typeof req.query.mediaToken === 'string' ? req.query.mediaToken.trim() : '';
    if (queryToken) {
      const tokenCtx = verifyMediaToken(queryToken);
      if (tokenCtx) {
        req.authContext = tokenCtx;
        next();
        return;
      }
    }
    res.status(401).json({ error: 'Authentication required to access protected media or report.' });
  })();
}

function requireAuth(allowedRoles?: Role[]) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const ctx = await resolveAuthContext(req);
    if (!ctx) {
      structuredLog('WARN', 'auth_required_denied', { path: req.path, method: req.method });
      res.status(401).json({
        error: 'Authentication required. Sign in with your account or enter Demo Mode.',
      });
      return;
    }
    if (allowedRoles && !allowedRoles.includes(ctx.role)) {
      structuredLog('WARN', 'rbac_denied', {
        path: req.path,
        uid: ctx.uid,
        role: ctx.role,
        allowedRoles,
      });
      res.status(403).json({
        error: `Insufficient permissions for this action. Current role: ${ctx.role}.`,
      });
      return;
    }
    req.authContext = ctx;
    next();
  };
}

// --- Network Target Validation for External CV / SUMO / RTSP URLs ---
function isBlockedHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower === '169.254.169.254' ||
    lower.endsWith('.internal') ||
    lower.endsWith('.local')
  ) {
    return true;
  }
  const ipv4Parts = lower.split('.').map(Number);
  if (ipv4Parts.length === 4 && ipv4Parts.every((n) => !Number.isNaN(n))) {
    const [a, b] = ipv4Parts;
    if (a === 10 || a === 127 || (a === 169 && b === 254)) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  return false;
}

function resolveExternalServiceUrl(raw?: string): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (/^(MY_|YOUR_|REPLACE_|<)/i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    if (isBlockedHost(parsed.hostname)) return null;
    return trimmed.replace(/\/$/, '');
  } catch {
    return null;
  }
}

/**
 * Operator-configured server environment worker URLs (CV_SERVICE_URL, SUMO_SERVICE_URL)
 * may point to a local microservice on 127.0.0.1 / localhost as well as remote HTTPS hosts.
 */
function resolveConfiguredWorkerUrl(raw?: string): string | null {
  const trimmed = raw?.trim();
  if (!trimmed) return null;
  if (/^(MY_|YOUR_|REPLACE_|<)/i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    if (!['http:', 'https:'].includes(parsed.protocol)) return null;
    if (parsed.hostname === '169.254.169.254') return null;
    return trimmed.replace(/\/$/, '');
  } catch {
    return null;
  }
}

function getCvWorkerHeaders(): Record<string, string> {
  const apiKey = process.env.CV_SERVICE_API_KEY?.trim();
  return apiKey ? { 'X-API-Key': apiKey } : {};
}

function isLoopbackServiceUrl(rawUrl: string): boolean {
  try {
    const h = new URL(rawUrl).hostname.toLowerCase();
    return h === '127.0.0.1' || h === 'localhost' || h === '::1';
  } catch {
    return false;
  }
}

async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, idx: number) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runWorker = async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx], idx);
    }
  };
  const workers = Array.from({ length: Math.min(Math.max(1, limit), items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

let cachedFfmpegBin: string | null | undefined;
function resolveFfmpegExecutable(): string | null {
  if (cachedFfmpegBin !== undefined) return cachedFfmpegBin;
  const envPath = process.env.FFMPEG_PATH?.trim();
  if (envPath && fs.existsSync(envPath)) {
    cachedFfmpegBin = envPath;
    return cachedFfmpegBin;
  }
  const imageioBinDirs = [
    path.resolve(__dirname, 'cv_worker', '.venv', 'lib', 'site-packages', 'imageio_ffmpeg', 'binaries'),
    path.resolve(__dirname, 'cv_worker', '.venv', 'Lib', 'site-packages', 'imageio_ffmpeg', 'binaries'),
  ];
  for (const dir of imageioBinDirs) {
    if (fs.existsSync(dir)) {
      const files = fs.readdirSync(dir).filter((f) => f.startsWith('ffmpeg'));
      if (files.length > 0) {
        cachedFfmpegBin = path.join(dir, files[0]);
        return cachedFfmpegBin;
      }
    }
  }
  cachedFfmpegBin = 'ffmpeg';
  return cachedFfmpegBin;
}

function parseFfmpegInspectStderr(stderr: string): {
  valid: boolean;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
} {
  const dimMatch = stderr.match(/Stream #0:\d+[^\n]*Video:[^\n]*?(\d{2,5})x(\d{2,5})/i);
  if (!dimMatch) {
    return { valid: false, width: 0, height: 0, fps: 0, durationSec: 0 };
  }
  const width = Number(dimMatch[1]);
  const height = Number(dimMatch[2]);
  const fpsMatch = stderr.match(/(\d+(?:\.\d+)?)\s*(?:fps|tbr)/i);
  const fps = fpsMatch ? Number(Math.min(240, Math.max(1, Number(fpsMatch[1]))).toFixed(2)) : 25;
  const durMatch = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/i);
  let durationSec = 0;
  if (durMatch) {
    durationSec = Number(
      (Number(durMatch[1]) * 3600 + Number(durMatch[2]) * 60 + Number(durMatch[3])).toFixed(2)
    );
  }
  return { valid: width > 0 && height > 0, width, height, fps, durationSec };
}

// --- Real Video Probing & Thumbnail Generation via ffprobe / ffmpeg ---
interface ProbedVideoMeta {
  valid: boolean;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
  posterUrl: string | null;
  error?: string;
}

async function probeAndThumbnailVideo(filePath: string, fileName: string): Promise<ProbedVideoMeta> {
  const ffmpegExe = resolveFfmpegExecutable() || 'ffmpeg';
  let width = 0;
  let height = 0;
  let fps = 25;
  let durationSec = 0;
  let valid = false;

  try {
    const { stdout } = await execFileAsync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=width,height,r_frame_rate,duration',
        '-show_entries',
        'format=duration',
        '-of',
        'json',
        filePath,
      ],
      { timeout: 15000 }
    );
    const parsed = JSON.parse(stdout || '{}') as {
      streams?: Array<{
        width?: number;
        height?: number;
        r_frame_rate?: string;
        duration?: string;
      }>;
      format?: { duration?: string };
    };
    const stream = parsed.streams?.[0];
    if (stream && stream.width && stream.height) {
      width = Number(stream.width);
      height = Number(stream.height);
      if (stream.r_frame_rate && stream.r_frame_rate.includes('/')) {
        const [num, den] = stream.r_frame_rate.split('/').map(Number);
        if (num > 0 && den > 0) {
          fps = Number(Math.min(240, Math.max(1, num / den)).toFixed(2));
        }
      }
      const rawDur = Number(parsed.format?.duration ?? stream.duration ?? 0);
      durationSec = Number.isFinite(rawDur) && rawDur > 0 ? Number(rawDur.toFixed(2)) : 0;
      valid = true;
    }
  } catch {
    // Fallback to ffmpeg -i inspection when ffprobe binary is not installed separately
    try {
      await execFileAsync(ffmpegExe, ['-hide_banner', '-i', filePath], { timeout: 15000 });
    } catch (ffErr: unknown) {
      const stderr =
        ffErr && typeof ffErr === 'object' && 'stderr' in ffErr
          ? String((ffErr as { stderr?: unknown }).stderr || '')
          : '';
      const inspected = parseFfmpegInspectStderr(stderr);
      if (inspected.valid) {
        valid = true;
        width = inspected.width;
        height = inspected.height;
        fps = inspected.fps;
        durationSec = inspected.durationSec;
      }
    }
  }

  if (!valid || !width || !height) {
    return {
      valid: false,
      durationSec: 0,
      width: 0,
      height: 0,
      fps: 0,
      posterUrl: null,
      error: 'Uploaded file is corrupted, truncated, or does not contain a readable video stream.',
    };
  }

  const baseName = path.parse(fileName).name;
  const thumbFileName = `${baseName}.jpg`;
  const thumbPath = path.resolve(storageProvider.getDirs().videosThumbnails, thumbFileName);
  const seekSec = durationSec > 1.2 ? '0.5' : '0';
  let posterUrl: string | null = null;
  try {
    await execFileAsync(
      ffmpegExe,
      [
        '-y',
        '-ss',
        seekSec,
        '-i',
        filePath,
        '-frames:v',
        '1',
        '-vf',
        'scale=640:-2',
        '-q:v',
        '4',
        thumbPath,
      ],
      { timeout: 15000 }
    );
    if (fs.existsSync(thumbPath) && fs.statSync(thumbPath).size > 0) {
      posterUrl = `/api/uploads/thumbnails/${encodeURIComponent(thumbFileName)}`;
    }
  } catch {
    posterUrl = null;
  }

  return {
    valid: true,
    durationSec,
    width,
    height,
    fps,
    posterUrl,
  };
}

async function extractIncidentScreenshot(
  videoPath: string,
  timestampSec: number,
  targetFileName: string
): Promise<{ fileName: string; fullPath: string; url: string } | null> {
  const ffmpegExe = resolveFfmpegExecutable() || 'ffmpeg';
  const safeName = targetFileName.replace(/[^a-zA-Z0-9_.\-]/g, '_');
  const fullPath = path.resolve(storageProvider.getDirs().evidenceScreenshots, safeName);
  const seek = Math.max(0, Number.isFinite(timestampSec) ? timestampSec : 0).toFixed(2);
  try {
    await execFileAsync(
      ffmpegExe,
      [
        '-y',
        '-ss',
        seek,
        '-i',
        videoPath,
        '-frames:v',
        '1',
        '-vf',
        'scale=960:-2',
        '-q:v',
        '3',
        fullPath,
      ],
      { timeout: 15000 }
    );
    if (fs.existsSync(fullPath) && fs.statSync(fullPath).size > 0) {
      return {
        fileName: safeName,
        fullPath,
        url: `/api/evidence/screenshots/${encodeURIComponent(safeName)}`,
      };
    }
  } catch {
    // Non-fatal if frame extraction fails
  }
  return null;
}

// Generate a real, playable 4-second MP4 sample clip using ffmpeg (strictly for Demo Mode testing)
async function ensureDemoSampleClip(): Promise<string | null> {
  const samplePath = path.resolve(UPLOADS_DIR, 'demo_sample_junction.mp4');
  if (fs.existsSync(samplePath) && fs.statSync(samplePath).size > 4096) {
    return samplePath;
  }
  const ffmpegExe = resolveFfmpegExecutable() || 'ffmpeg';
  try {
    await execFileAsync(
      ffmpegExe,
      [
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=640x360:rate=25:duration=4',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        '+faststart',
        samplePath,
      ],
      { timeout: 20000 }
    );
    return fs.existsSync(samplePath) ? samplePath : null;
  } catch {
    return null;
  }
}

// --- CV Worker & Gemini AI Health Probe (cached 10 seconds) ---
interface AiVideoHealthSnapshot {
  status: 'available' | 'unavailable' | 'not_configured';
  mode: 'CV_SERVICE' | 'GEMINI_AI' | 'UNAVAILABLE';
  externalWorkerConfigured: boolean;
  workerReachable: boolean;
  rtspIngestionReady: boolean;
  modelVersion: string | null;
  tracker: string | null;
  device: string | null;
  sampleFps: number | null;
  classes: string[] | null;
  asyncJobsSupported: boolean;
  supportedFormats: string[];
  latencyMs: number | null;
  message: string;
  checkedAt: string;
}

let cachedAiHealth: AiVideoHealthSnapshot | null = null;
let aiHealthCacheTime = 0;
let cachedCvWorkerHealth: AiVideoHealthSnapshot | null = null;
let cvWorkerCacheTime = 0;

async function probeCvWorkerHealth(forceRefresh = false): Promise<AiVideoHealthSnapshot> {
  const now = Date.now();
  if (!forceRefresh && cachedCvWorkerHealth && now - cvWorkerCacheTime < 10000) {
    return cachedCvWorkerHealth;
  }

  const cvUrl = resolveConfiguredWorkerUrl(process.env.CV_SERVICE_URL);
  const supportedFormats = ['video/mp4', 'video/quicktime', 'video/webm'];
  if (!cvUrl) {
    cachedCvWorkerHealth = {
      status: 'not_configured',
      mode: 'UNAVAILABLE',
      externalWorkerConfigured: false,
      workerReachable: false,
      rtspIngestionReady: false,
      modelVersion: null,
      tracker: null,
      device: null,
      sampleFps: null,
      classes: null,
      asyncJobsSupported: true,
      supportedFormats,
      latencyMs: null,
      message: 'Python YOLOv8 + ByteTrack worker (CV_SERVICE_URL) is not configured.',
      checkedAt: new Date().toISOString(),
    };
    cvWorkerCacheTime = now;
    return cachedCvWorkerHealth;
  }

  const t0 = Date.now();
  try {
    const resp = await fetch(`${cvUrl}/health`, {
      headers: getCvWorkerHeaders(),
      signal: AbortSignal.timeout(4000),
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as {
      model?: string;
      tracker?: string;
      device?: string;
      classes?: string[];
      supported_formats?: string[];
    };
    cachedCvWorkerHealth = {
      status: 'available',
      mode: 'CV_SERVICE',
      externalWorkerConfigured: true,
      workerReachable: true,
      rtspIngestionReady: false,
      modelVersion: data.model || 'YOLOv8 (yolov8n)',
      tracker: data.tracker || 'bytetrack.yaml',
      device: data.device || 'cpu',
      sampleFps: null,
      classes: data.classes || ['person', 'bicycle', 'car', 'motorcycle', 'bus', 'truck'],
      asyncJobsSupported: true,
      supportedFormats: data.supported_formats || supportedFormats,
      latencyMs: Date.now() - t0,
      message: `Python CV worker connected (${data.model || 'YOLOv8'} + ${data.tracker || 'bytetrack.yaml'} on ${data.device || 'cpu'}).`,
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    cachedCvWorkerHealth = {
      status: 'unavailable',
      mode: 'UNAVAILABLE',
      externalWorkerConfigured: true,
      workerReachable: false,
      rtspIngestionReady: false,
      modelVersion: 'YOLOv8 + ByteTrack',
      tracker: 'bytetrack.yaml',
      device: null,
      sampleFps: null,
      classes: null,
      asyncJobsSupported: true,
      supportedFormats,
      latencyMs: Date.now() - t0,
      message: `Python CV worker at ${cvUrl} is unreachable (${err instanceof Error ? err.message : 'connection error'}). Start cv_worker before running CV analysis.`,
      checkedAt: new Date().toISOString(),
    };
  }
  cvWorkerCacheTime = now;
  return cachedCvWorkerHealth;
}

async function probeGeminiVideoHealth(forceRefresh = false): Promise<AiVideoHealthSnapshot> {
  const now = Date.now();
  if (!forceRefresh && cachedAiHealth && now - aiHealthCacheTime < 10000) {
    return cachedAiHealth;
  }

  const ai = getGeminiClient();
  const supportedFormats = ['video/mp4', 'video/quicktime', 'video/webm'];
  if (!ai) {
    cachedAiHealth = {
      status: 'not_configured',
      mode: 'UNAVAILABLE',
      externalWorkerConfigured: false,
      workerReachable: false,
      rtspIngestionReady: false,
      modelVersion: null,
      tracker: null,
      device: 'Cloud API',
      sampleFps: null,
      classes: null,
      asyncJobsSupported: true,
      supportedFormats,
      latencyMs: null,
      message:
        'GEMINI_API_KEY is not configured on the server. CV detection works independently; set GEMINI_API_KEY to enable AI explanations and Gemini video mode.',
      checkedAt: new Date().toISOString(),
    };
    aiHealthCacheTime = now;
    return cachedAiHealth;
  }

  if (!forceRefresh && cachedAiHealth && cachedAiHealth.status === 'available') {
    return cachedAiHealth;
  }

  const t0 = Date.now();
  try {
    if (forceRefresh) {
      await ai.files.list({ config: { pageSize: 1 } });
    }
    const latencyMs = forceRefresh ? Date.now() - t0 : null;
    cachedAiHealth = {
      status: 'available',
      mode: 'GEMINI_AI',
      externalWorkerConfigured: true,
      workerReachable: true,
      rtspIngestionReady: false,
      modelVersion: GEMINI_FAST_SCAN_MODEL,
      tracker: `Two-Stage AI (${GEMINI_FAST_SCAN_MODEL} Fast Scan + ${GEMINI_DETAILED_MODEL} Detailed)`,
      device: 'Google Gemini API (Server-Side)',
      sampleFps: null,
      classes: ['person', 'car', 'motorcycle', 'bicycle', 'bus', 'truck', 'scooter', 'auto_rickshaw'],
      asyncJobsSupported: true,
      supportedFormats,
      latencyMs,
      message: `Two-stage Gemini AI (${GEMINI_FAST_SCAN_MODEL} + ${GEMINI_DETAILED_MODEL}) is ready.`,
      checkedAt: new Date().toISOString(),
    };
  } catch (err) {
    const classified = classifyGeminiApiError(err);
    cachedAiHealth = {
      status: 'unavailable',
      mode: 'UNAVAILABLE',
      externalWorkerConfigured: true,
      workerReachable: false,
      rtspIngestionReady: false,
      modelVersion: GEMINI_FAST_SCAN_MODEL,
      tracker: `Two-Stage AI (${GEMINI_FAST_SCAN_MODEL} + ${GEMINI_DETAILED_MODEL})`,
      device: 'Google Gemini API (Server-Side)',
      sampleFps: null,
      classes: null,
      asyncJobsSupported: true,
      supportedFormats,
      latencyMs: Date.now() - t0,
      message: classified.userMessage,
      checkedAt: new Date().toISOString(),
    };
  }

  aiHealthCacheTime = now;
  return cachedAiHealth;
}

// --- Per-User Rate Limiting & Duplicate Job Guard ---
const ACTIVE_JOB_STATUSES = new Set([
  'Queued',
  'Preparing Video',
  'Fast Scan',
  'Detailed Analysis',
  'Analyzing',
  'Processing',
  'AI Analysis',
  'Saving Results',
]);
const analysisRateLimiter = new Map<string, number[]>();

function checkAnalysisRateLimit(uid: string): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();
  const windowStart = now - ANALYSIS_RATE_LIMIT_WINDOW_MS;
  const timestamps = (analysisRateLimiter.get(uid) || []).filter((ts) => ts > windowStart);
  if (timestamps.length >= ANALYSIS_RATE_LIMIT_MAX) {
    const oldest = timestamps[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + ANALYSIS_RATE_LIMIT_WINDOW_MS - now) / 1000));
    analysisRateLimiter.set(uid, timestamps);
    return { allowed: false, retryAfterSec };
  }
  timestamps.push(now);
  analysisRateLimiter.set(uid, timestamps);
  return { allowed: true, retryAfterSec: 0 };
}

// --- Asynchronous Processing Job Store, Content Cache & File Ownership Metadata ---
interface ServerJob {
  id: string;
  videoId: string;
  projectId: string;
  locationId: string;
  ownerId: string;
  fileUrl: string;
  durationSec: number;
  occurredAtIso: string;
  analysisMode: 'REAL' | 'DEMO_SAMPLE';
  analysisQuality: AnalysisQualityMode;
  forceRefresh?: boolean;
  pyJobId?: string;
  cvConfig?: CvAnalysisOptions;
  calibration?: CameraCalibrationConfig;
  includeGeminiSummary?: boolean;
  status:
    | 'Queued'
    | 'Preparing Video'
    | 'Fast Scan'
    | 'Detailed Analysis'
    | 'Analyzing'
    | 'Processing'
    | 'AI Analysis'
    | 'Saving Results'
    | 'Completed'
    | 'Failed'
    | 'Cancelled';
  progress: number;
  stageMessage?: string;
  segments?: SegmentProgressSummary[];
  segmentResultsCache?: Record<number, SegmentAnalysisResult>;
  timings?: ProcessingTimings;
  engineMode: 'GEMINI_AI' | 'CV_SERVICE' | 'DEVELOPMENT_FALLBACK' | 'DEMONSTRATION';
  modelVersion: string;
  analyzedFrames: number;
  processingTimeMs: number;
  processingFps?: number;
  etaSeconds?: number;
  deviceUsed?: string;
  stageTimings?: {
    prep_ms?: number;
    fast_scan_ms?: number;
    detailed_ms?: number;
    saving_ms?: number;
  };
  detectedObjectCount: number;
  trackingCount: number;
  conflictCount: number;
  moduleStatuses?: PipelineModuleStep[];
  autoSceneId?: string;
  autoReportId?: string;
  warnings: string[];
  errorMessage?: string;
  resultPayload?: {
    annotatedVideoUrl?: string;
    calibration?: CalibrationValidationResult;
    cvConfig?: CvAnalysisOptions;
    videoMetadata?: CvVideoMetadata;
    geminiAnalysis?: GeminiVideoAnalysis;
    detectionsSummary?: CvDetectionsSummary;
    tracks: CvTrackRecord[];
    conflicts: CvConflictRecord[];
    unusualActivities?: UnusualActivityRecord[];
    trafficIntervals?: TrafficIntervalStat[];
    coverage?: VideoCoverageSummary;
    aiSummary?: RoadshadowAiVideoSummary;
    roadDamage?: VideoRoadDamageSummary;
    trafficIntelligence?: TrafficIntelligenceRecord;
    experimentalRisk?: RoadRiskAssessmentRecord;
    snapshotTimestampsSec?: number[];
    thresholds?: CvThresholds;
    detections: FrameDetection[];
    trajectories: TrackedTrajectory[];
    events: ConflictEvent[];
  };
  createdAt: string;
  updatedAt: string;
}

interface CachedVideoAnalysisEntry {
  cacheKey: string;
  qualityMode: AnalysisQualityMode;
  modelVersion: string;
  videoMetadata: {
    fps: number;
    width: number;
    height: number;
    resolution: string;
    duration: number;
  };
  geminiAnalysis: GeminiVideoAnalysis;
  framesAnalyzed: number;
  segmentsTotal: number;
  detailedMomentsRefined: number;
  cachedAt: string;
}

const JOBS_FILE = path.resolve(storageProvider.getDirs().database, 'jobs_snapshot.json');
const FILE_OWNERS_FILE = path.resolve(storageProvider.getDirs().database, 'file_owners.json');
const ANALYSIS_CACHE_FILE = path.resolve(storageProvider.getDirs().database, 'analysis_cache.json');
const jobStore = new Map<string, ServerJob>();
const fileOwnerMap = new Map<string, string>();
const analysisCache = new Map<string, CachedVideoAnalysisEntry>();

// Server-side-only in-memory RTSP credential vault (keyed by ownerUid:cameraId, NEVER exposed to browser)
interface RtspServerConfig {
  cameraId: string;
  ownerId: string;
  protocol: 'rtsp' | 'rtsps';
  streamHost: string;
  streamPort: number;
  streamPath: string;
  hasCredentials: boolean;
  credentialsRef: string | null;
  lastVerifiedConnected: boolean;
  lastCheckedAt: string | null;
  updatedAt: string;
}
const rtspConfigStore = new Map<string, RtspServerConfig>();
const rtspSecretVault = new Map<string, { username: string; password: string }>();

function loadPersistedState() {
  try {
    if (fs.existsSync(JOBS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(JOBS_FILE, 'utf8')) as ServerJob[];
      if (Array.isArray(parsed)) {
        for (const j of parsed.slice(-60)) {
          if (j && typeof j.id === 'string') {
            jobStore.set(j.id, j);
          }
        }
      }
    }
  } catch {
    // Ignore malformed job cache
  }
  try {
    if (fs.existsSync(FILE_OWNERS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(FILE_OWNERS_FILE, 'utf8')) as Record<string, string>;
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === 'string') fileOwnerMap.set(k, v);
      }
    }
  } catch {
    // Ignore malformed file owner cache
  }
  try {
    if (fs.existsSync(ANALYSIS_CACHE_FILE)) {
      const parsed = JSON.parse(
        fs.readFileSync(ANALYSIS_CACHE_FILE, 'utf8')
      ) as CachedVideoAnalysisEntry[];
      if (Array.isArray(parsed)) {
        for (const entry of parsed.slice(-30)) {
          if (entry && typeof entry.cacheKey === 'string' && entry.geminiAnalysis) {
            analysisCache.set(entry.cacheKey, entry);
          }
        }
      }
    }
  } catch {
    // Ignore malformed analysis cache
  }
}

function persistJobsSnapshot(specificJobId?: string) {
  try {
    const compact = Array.from(jobStore.values())
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 60)
      .map(({ resultPayload: _omit, segmentResultsCache: _omitSegs, ...rest }) => rest);
    fs.writeFileSync(JOBS_FILE, JSON.stringify(compact, null, 2), 'utf8');
  } catch {
    // Non-fatal
  }
  if (specificJobId) {
    const job = jobStore.get(specificJobId);
    if (job) {
      syncJobToSqlite(job);
    }
  }
}

function syncJobToSqlite(job: ServerJob) {
  try {
    // Only persist into SQLite processing_jobs when video & owner rows exist in SQLite (non-demo or saved demo)
    const videoExists = sqliteDb.getVideoById(job.videoId);
    if (!videoExists) return;
    sqliteDb.upsertProcessingJob({
      id: job.id,
      videoId: job.videoId,
      projectId: job.projectId,
      locationId: job.locationId,
      ownerId: job.ownerId,
      fileUrl: job.fileUrl,
      durationSec: job.durationSec,
      occurredAtIso: job.occurredAtIso,
      status: job.status,
      progress: job.progress,
      stageMessage: job.stageMessage,
      engineMode: job.engineMode,
      analysisQuality: job.analysisQuality,
      modelVersion: job.modelVersion,
      analyzedFrames: job.analyzedFrames,
      processingTimeMs: job.processingTimeMs,
      detectedObjectCount: job.detectedObjectCount,
      trackingCount: job.trackingCount,
      conflictCount: job.conflictCount,
      warnings: job.warnings,
      configJson: job.cvConfig,
      calibrationJson: job.calibration,
      timingsJson: job.timings,
      includeGeminiSummary: job.includeGeminiSummary,
      errorMessage: job.errorMessage,
      createdAt: job.createdAt,
      completedAt: ['Completed', 'Failed', 'Cancelled'].includes(job.status) ? job.updatedAt : undefined,
      updatedAt: job.updatedAt,
    });
  } catch {
    // Non-fatal if SQLite row constraints defer until video record creation
  }
}

async function finalizeUnifiedPipelineArtifacts(job: ServerJob): Promise<void> {
  const rp = job.resultPayload;
  if (!rp) return;

  const dbVideoRow = sqliteDb.getVideoById(job.videoId);
  const canPersistSqlite = Boolean(dbVideoRow);
  let autoSceneId: string | undefined;
  let autoReportId: string | undefined;
  let builtScene = null;

  const videoForOrchestrator: VideoRecord = {
    id: job.videoId,
    projectId: job.projectId,
    locationId: job.locationId,
    cameraId: dbVideoRow?.camera_id ? String(dbVideoRow.camera_id) : 'camera',
    ownerId: job.ownerId,
    title: dbVideoRow?.title ? String(dbVideoRow.title) : `Video ${job.videoId}`,
    fileName: dbVideoRow?.file_name ? String(dbVideoRow.file_name) : `video_${job.videoId}.mp4`,
    mimeType: 'video/mp4',
    fileSizeBytes: Number(dbVideoRow?.file_size_bytes || 0),
    fileUrl: job.fileUrl,
    recordingDate: dbVideoRow?.recording_date ? String(dbVideoRow.recording_date) : '',
    recordingTime: dbVideoRow?.recording_time ? String(dbVideoRow.recording_time) : '',
    roadType: dbVideoRow?.road_type ? String(dbVideoRow.road_type) : 'Intersection',
    description: dbVideoRow?.description ? String(dbVideoRow.description) : '',
    durationSec: rp.videoMetadata?.duration ?? job.durationSec ?? 0,
    width: rp.videoMetadata?.width,
    height: rp.videoMetadata?.height,
    fps: rp.videoMetadata?.fps,
    status: 'Completed',
    isDemonstration: false,
    calibration: rp.calibration,
    createdAt: job.createdAt,
    updatedAt: new Date().toISOString(),
  };

  try {
    builtScene = buildAutoVideoSceneSpec({
      projectId: job.projectId,
      ownerId: job.ownerId,
      locationId: job.locationId,
      video: videoForOrchestrator,
    });
    if (canPersistSqlite) {
      sqliteDb.upsertRoad3DScene(
        builtScene as unknown as {
          id: string;
          projectId: string;
          locationId?: string;
          videoId?: string;
          ownerId: string;
          title: string;
          inputType: string;
          reliability: string;
          topology: string;
          createdAt?: string;
          updatedAt?: string;
          [key: string]: unknown;
        }
      );
    }
    autoSceneId = builtScene.id;
  } catch (err) {
    job.warnings = [
      ...job.warnings,
      `3D scene generation skipped cleanly: ${err instanceof Error ? err.message : 'unexpected error'}`,
    ];
  }

  try {
    const locations = canPersistSqlite
      ? (sqliteDb.getWorkspaceSnapshot(job.ownerId, true).locations as unknown as RoadLocation[])
      : [];
    const reportId = `rep_auto_${job.videoId.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
    const { reportRecord, artifactJson } = buildAutoSafetyReportPayload({
      reportId,
      projectId: job.projectId,
      ownerId: job.ownerId,
      video: videoForOrchestrator,
      job: job as unknown as import('./src/types/roadshadow').ProcessingJob,
      events: rp.events || [],
      locations,
      tracks: rp.tracks || [],
      detectionsSummary: rp.detectionsSummary,
      calibration: rp.calibration,
      roadDamage: rp.roadDamage,
      trafficIntelligence: rp.trafficIntelligence,
      experimentalRisk: rp.experimentalRisk,
      aiSummary: rp.aiSummary,
      sceneSpec: builtScene,
    });
    const savedArtifact = await storageProvider.saveReportArtifact(
      reportId,
      'json',
      JSON.stringify(artifactJson, null, 2)
    );
    if (canPersistSqlite) {
      sqliteDb.upsertReport({
        id: reportRecord.id,
        projectId: reportRecord.projectId,
        ownerId: reportRecord.ownerId,
        videoId: job.videoId,
        title: reportRecord.title,
        reportType: reportRecord.reportType,
        dateRangeStart: reportRecord.dateRangeStart,
        dateRangeEnd: reportRecord.dateRangeEnd,
        summary: reportRecord.summary,
        aiExecutiveSummary: reportRecord.aiExecutiveSummary,
        metricsSnapshot: reportRecord.metricsSnapshot,
        includedLocationIds: reportRecord.includedLocationIds,
        jsonPath: savedArtifact.fullPath,
        createdByName: 'ROADSHOW 3.0 Orchestrator',
        createdAt: reportRecord.createdAt,
      });
    }
    autoReportId = reportRecord.id;
  } catch (err) {
    job.warnings = [
      ...job.warnings,
      `Automatic report generation encountered an issue: ${err instanceof Error ? err.message : 'unexpected error'}`,
    ];
  }

  job.autoSceneId = autoSceneId;
  job.autoReportId = autoReportId;
  job.moduleStatuses = derivePipelineModuleStatuses({
    workflowStatus: 'Completed',
    job: job as unknown as import('./src/types/roadshadow').ProcessingJob,
    calibrated: Boolean(rp.calibration?.valid && rp.calibration?.mode === 'calibrated'),
    hasAnnotatedVideo: Boolean(rp.annotatedVideoUrl),
    has3DScene: Boolean(autoSceneId),
    hasAutoReport: Boolean(autoReportId),
    partialCoverage: rp.coverage ? !rp.coverage.complete_coverage : false,
  });
}

function persistFileOwners() {
  try {
    const obj: Record<string, string> = {};
    for (const [k, v] of fileOwnerMap.entries()) obj[k] = v;
    fs.writeFileSync(FILE_OWNERS_FILE, JSON.stringify(obj, null, 2), 'utf8');
  } catch {
    // Non-fatal
  }
}

function persistAnalysisCache() {
  try {
    const recent = Array.from(analysisCache.values())
      .sort((a, b) => b.cachedAt.localeCompare(a.cachedAt))
      .slice(0, 30);
    fs.writeFileSync(ANALYSIS_CACHE_FILE, JSON.stringify(recent, null, 2), 'utf8');
  } catch {
    // Non-fatal
  }
}

async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

loadPersistedState();

function resolveUploadedFilePath(fileUrl: string): { fileName: string; fullPath: string } | null {
  const prefix = '/api/uploads/files/';
  if (!fileUrl.startsWith(prefix)) return null;
  const rawName = decodeURIComponent(fileUrl.slice(prefix.length).split('?')[0]);
  const safeName = path.basename(rawName);
  if (!/^[a-zA-Z0-9._\-]+\.(mp4|mov|webm|avi)$/i.test(safeName)) return null;
  const resolved = storageProvider.resolveOriginalVideo(safeName);
  if (!resolved) return null;
  return { fileName: safeName, fullPath: resolved };
}

function findActiveJobForVideo(videoId: string): ServerJob | null {
  for (const job of jobStore.values()) {
    if (job.videoId === videoId && ACTIVE_JOB_STATUSES.has(job.status)) {
      return job;
    }
  }
  return null;
}

const GEMINI_VIDEO_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    video_summary: {
      type: Type.STRING,
      description: 'Concise factual summary of what actually appears in the video.',
    },
    duration_seconds: {
      type: Type.NUMBER,
      description: 'Approximate or known duration of the video in seconds.',
    },
    events: {
      type: Type.ARRAY,
      description:
        'Chronological notable events, traffic interactions, movement changes, or safety incidents visibly observed in the video. Return an empty array if nothing notable occurs.',
      items: {
        type: Type.OBJECT,
        properties: {
          timestamp_start: {
            type: Type.STRING,
            description: 'Start timestamp in HH:MM:SS format within the video duration.',
          },
          timestamp_end: {
            type: Type.STRING,
            description: 'End timestamp in HH:MM:SS format within the video duration.',
          },
          is_approximate: {
            type: Type.BOOLEAN,
            description: 'True if the timestamp is an approximate estimate rather than frame-exact.',
          },
          event: {
            type: Type.STRING,
            description: 'Objective factual description of what happened in the footage.',
          },
          objects_detected: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Visible objects/road users involved (e.g. person, car, motorcycle, bus, truck, bicycle).',
          },
          activity: {
            type: Type.STRING,
            description: 'Observed motion or activity (e.g. crossing intersection, sudden braking, pedestrian waiting).',
          },
          confidence: {
            type: Type.STRING,
            description: 'Confidence level: low, medium, or high.',
          },
          risk_level: {
            type: Type.STRING,
            description: 'Safety risk level: low, medium, high, or critical.',
          },
          reason: {
            type: Type.STRING,
            description: 'Visual evidence supporting this classification, separated clearly from speculation.',
          },
        },
        required: [
          'timestamp_start',
          'timestamp_end',
          'is_approximate',
          'event',
          'objects_detected',
          'activity',
          'confidence',
          'risk_level',
          'reason',
        ],
      },
    },
    detected_objects: {
      type: Type.ARRAY,
      description: 'Distinct visible object or road-user categories actually seen in the footage.',
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING },
          count_estimate: { type: Type.NUMBER },
          notes: { type: Type.STRING },
        },
        required: ['label', 'count_estimate', 'notes'],
      },
    },
    important_moments: {
      type: Type.ARRAY,
      description: 'Key timestamped moments worth human review.',
      items: {
        type: Type.OBJECT,
        properties: {
          timestamp: { type: Type.STRING, description: 'Timestamp in HH:MM:SS format.' },
          is_approximate: { type: Type.BOOLEAN },
          description: { type: Type.STRING },
        },
        required: ['timestamp', 'is_approximate', 'description'],
      },
    },
    safety_observations: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Evidence-based road safety, visibility, or scene observations.',
    },
    overall_assessment: {
      type: Type.STRING,
      description: 'Balanced overall safety assessment distinguishing observed facts from AI interpretation.',
    },
  },
  required: [
    'video_summary',
    'duration_seconds',
    'events',
    'detected_objects',
    'important_moments',
    'safety_observations',
    'overall_assessment',
  ],
};

const GEMINI_DETAILED_MOMENT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    refined_event: {
      type: Type.STRING,
      description: 'Refined factual description of the sequence of events observed in these closer frames.',
    },
    refined_activity: {
      type: Type.STRING,
      description: 'Specific motion/interaction observed.',
    },
    refined_risk_level: {
      type: Type.STRING,
      description: 'Updated risk level: low, medium, high, or critical.',
    },
    refined_confidence: {
      type: Type.STRING,
      description: 'Confidence level: low, medium, or high.',
    },
    detailed_reason: {
      type: Type.STRING,
      description: 'Clear visual evidence explaining why this moment is flagged or benign.',
    },
    safety_note: {
      type: Type.STRING,
      description: 'Optional concise safety observation for road engineers (empty string if none).',
    },
  },
  required: [
    'refined_event',
    'refined_activity',
    'refined_risk_level',
    'refined_confidence',
    'detailed_reason',
    'safety_note',
  ],
};

function buildFastScanSegmentPrompt(opts: {
  segmentIndex: number;
  segmentsTotal: number;
  startSec: number;
  endSec: number;
  totalDurationSec: number;
  frameLabels: string[];
  qualityMode: AnalysisQualityMode;
}): string {
  const startTs = formatSecondsToTimestamp(opts.startSec);
  const endTs = formatSecondsToTimestamp(opts.endSec);
  const conciseHint =
    opts.qualityMode === 'fast'
      ? 'Keep descriptions ultra-concise (1 short sentence per field). Report major events only.'
      : 'Keep descriptions concise and factual (1-2 short sentences per field).';
  return [
    `ROADSHADOW Fast Scan — Segment ${opts.segmentIndex + 1}/${opts.segmentsTotal} (${startTs}–${endTs} of ${formatSecondsToTimestamp(opts.totalDurationSec)}).`,
    `Attached frames are ordered chronologically with exact original-video timestamps: ${opts.frameLabels.join(', ')}.`,
    'Rules:',
    '1. Report ONLY what is genuinely visible in the attached frames. Never fabricate vehicles, people, or incidents.',
    '2. If frames show calm traffic, an empty scene, or a synthetic/test pattern, say so honestly and return an empty events array or low-risk factual notes.',
    `3. Use exact original-video HH:MM:SS timestamps strictly inside ${startTs}–${endTs}. Set is_approximate=true when timing between sampled frames is approximate.`,
    '4. Separate observable visual facts from AI interpretation. Never accuse anyone of intent or crime without clear visual evidence.',
    `5. ${conciseHint}`,
    'Return valid JSON matching the schema.',
  ].join('\n');
}

function buildDetailedMomentPrompt(opts: {
  windowStartSec: number;
  windowEndSec: number;
  initialEvent: string;
  initialReason: string;
  frameLabels: string[];
}): string {
  return [
    `ROADSHADOW Detailed Analysis — Window ${formatSecondsToTimestamp(opts.windowStartSec)}–${formatSecondsToTimestamp(opts.windowEndSec)}.`,
    `Fast Scan flagged: "${opts.initialEvent}" (initial note: "${opts.initialReason}").`,
    `Closer frames attached at exact timestamps: ${opts.frameLabels.join(', ')}.`,
    'Verify the sequence of interactions across these closer frames. Confirm or downgrade risk honestly based strictly on visible evidence. Keep response concise and factual.',
  ].join('\n');
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function toThinkingLevel(level: 'MINIMAL' | 'LOW' | 'MEDIUM'): ThinkingLevel {
  if (level === 'MINIMAL') return ThinkingLevel.MINIMAL;
  if (level === 'MEDIUM') return ThinkingLevel.MEDIUM;
  return ThinkingLevel.LOW;
}

/**
 * Extracts downscaled JPEG keyframes directly from the stored local video via fast input seeking (-ss before -i).
 * Streams JPEG buffers in memory with zero temp files and deduplicates near-identical consecutive frames.
 */
async function extractSampledFrames(
  videoPath: string,
  timestampsSec: number[],
  widthPx: number,
  jpegQuality: number
): Promise<SampledFramePayload[]> {
  const ffmpegExe = resolveFfmpegExecutable() || 'ffmpeg';
  const rawFrames = await runWithBoundedConcurrency(timestampsSec, 4, async (ts) => {
    try {
      const { stdout } = await execFileAsync(
        ffmpegExe,
        [
          '-hide_banner',
          '-loglevel',
          'error',
          '-ss',
          ts.toFixed(2),
          '-i',
          videoPath,
          '-frames:v',
          '1',
          '-vf',
          `scale='min(${widthPx},iw)':-2`,
          '-q:v',
          String(jpegQuality),
          '-f',
          'image2pipe',
          '-vcodec',
          'mjpeg',
          'pipe:1',
        ],
        {
          encoding: 'buffer',
          maxBuffer: 4 * 1024 * 1024,
          timeout: 12000,
        }
      );
      if (!stdout || stdout.length < 256) return null;
      return {
        timestampSec: ts,
        timestampLabel: formatSecondsToTimestamp(ts),
        base64Jpeg: stdout.toString('base64'),
        byteLength: stdout.length,
      } satisfies SampledFramePayload;
    } catch {
      return null;
    }
  });

  const valid = rawFrames
    .filter((f): f is SampledFramePayload => f !== null)
    .sort((a, b) => a.timestampSec - b.timestampSec);

  return deduplicateAdjacentFrames(valid);
}

/**
 * Executes a Gemini generateContent call with timeout and exponential backoff + jitter for transient errors.
 */
async function callGeminiWithBackoff<T>(
  label: string,
  timeoutMs: number,
  fn: () => Promise<T>,
  maxRetries = 2
): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await withTimeout(fn(), timeoutMs, label);
    } catch (err) {
      lastErr = err;
      const classified = classifyGeminiApiError(err);
      const rawMsg = err instanceof Error ? err.message : String(err);
      const isAuthOrBadInput =
        !classified.retryable || /(api_key_invalid|permission_denied|401|403|not_found|404)/i.test(rawMsg);
      if (isAuthOrBadInput || attempt === maxRetries) {
        throw err;
      }
      const delayMs = 1100 * Math.pow(2, attempt) + Math.floor(Math.random() * 450);
      structuredLog('WARN', 'gemini_call_retry_backoff', {
        label,
        attempt: attempt + 1,
        delayMs,
        reason: rawMsg.slice(0, 180),
      });
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastErr;
}

function resolveLiveGeminiModels(preferredModel: string, isDetailed = false): string[] {
  const mappedPreferred =
    preferredModel === 'gemini-3.1-flash-lite'
      ? GEMINI_FAST_SCAN_MODEL
      : preferredModel === 'gemini-4-hydrogen'
        ? GEMINI_DETAILED_MODEL
        : preferredModel;
  const primary = mappedPreferred || (isDetailed ? GEMINI_DETAILED_MODEL : GEMINI_FAST_SCAN_MODEL);
  return Array.from(new Set([primary, ...GEMINI_FALLBACK_MODELS]));
}

async function generateContentWithModelFallback(
  ai: GoogleGenAI,
  preferredModel: string,
  params: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>,
  options?: { isDetailed?: boolean; retryLabel?: string; timeoutMs?: number; maxRetries?: number }
) {
  const candidates = resolveLiveGeminiModels(preferredModel, options?.isDetailed);
  let lastErr: unknown;
  for (let i = 0; i < candidates.length; i++) {
    const model = candidates[i];
    const attemptTimeoutMs = options?.timeoutMs ?? 20000;
    const callFn = () =>
      ai.models.generateContent({
        ...params,
        model,
        config: {
          ...params.config,
          abortSignal: params.config?.abortSignal ?? AbortSignal.timeout(attemptTimeoutMs),
        },
      });
    try {
      if (options?.retryLabel && options?.timeoutMs) {
        return await callGeminiWithBackoff(
          `${options.retryLabel} [${model}]`,
          options.timeoutMs,
          callFn,
          i === candidates.length - 1 ? (options.maxRetries ?? 1) : 0
        );
      }
      return await callFn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isFallbackEligible =
        /(404|429|503|high demand|quota|not_found|unavailable|overloaded|timeout|aborted|abort)/i.test(msg);
      if (!isFallbackEligible || i === candidates.length - 1) {
        throw err;
      }
      structuredLog('WARN', 'gemini_model_fallback', {
        failedModel: model,
        nextModel: candidates[i + 1],
        reason: msg.slice(0, 140),
      });
    }
  }
  throw lastErr;
}

function buildFrameParts(frames: SampledFramePayload[], prompt: string) {
  const parts: Array<
    { text: string } | { inlineData: { mimeType: string; data: string } }
  > = [];
  for (const frame of frames) {
    parts.push({ text: `Frame at ${frame.timestampLabel} (${frame.timestampSec.toFixed(1)}s):` });
    parts.push({
      inlineData: {
        mimeType: 'image/jpeg',
        data: frame.base64Jpeg,
      },
    });
  }
  parts.push({ text: prompt });
  return { parts };
}

async function generateGroundedGeminiSummaryFromCv(params: {
  videoMetadata: CvVideoMetadata;
  detectionsSummary: CvDetectionsSummary;
  tracks: CvTrackRecord[];
  conflicts: CvConflictRecord[];
  calibration?: CalibrationValidationResult;
}): Promise<GeminiVideoAnalysis | undefined> {
  const ai = getGeminiClient();
  if (!ai) return undefined;

  const compactPayload = {
    video_metadata: params.videoMetadata,
    calibration: params.calibration
      ? {
          mode: params.calibration.mode,
          quality: params.calibration.quality_label,
          reprojection_error_m: params.calibration.reprojection_error_m,
        }
      : { mode: 'uncalibrated_pixel' },
    detections_summary: params.detectionsSummary,
    sample_tracks: params.tracks.slice(0, 25).map((t) => ({
      id: t.id,
      class: t.class,
      avg_confidence: t.avg_confidence,
      speed_px_per_s: t.speed_px_per_s,
      speed_m_per_s: t.speed_m_per_s ?? null,
      direction_label: t.direction_label,
    })),
    conflicts: params.conflicts.slice(0, 25).map((c) => ({
      id: c.id,
      track_a: c.track_a,
      track_b: c.track_b,
      types: c.types,
      conflict_type: c.conflict_type,
      timestamp_sec: c.timestamp,
      ttc_s: c.ttc,
      pet_s: c.pet,
      severity: c.severity,
      measurement_mode: c.measurement_mode,
      explanation: c.evidence?.explanation,
    })),
  };

  const prompt = [
    'Interpret this verified YOLOv8 + ByteTrack computer vision analysis output for road-safety authorities.',
    'STRICT RULES:',
    '1. NEVER invent tracking IDs, bounding boxes, TTC, PET, or events not present in the JSON below.',
    '2. NEVER alter any measured numeric value.',
    '3. Clearly distinguish measured computer-vision observations from engineering recommendations and state uncertainty/calibration status.',
    JSON.stringify(compactPayload, null, 2),
  ].join('\n');

  const response = await generateContentWithModelFallback(
    ai,
    GEMINI_DETAILED_MODEL,
    {
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: GEMINI_VIDEO_RESPONSE_SCHEMA,
      },
    },
    {
      isDetailed: true,
      retryLabel: 'Gemini CV Explanation Summary',
      timeoutMs: 30000,
      maxRetries: 1,
    }
  );

  return validateAndNormalizeGeminiAnalysis(response.text, {
    durationSec: params.videoMetadata.duration,
    modelVersion: `${GEMINI_DETAILED_MODEL} (CV Grounded)`,
  });
}

async function executeCvServiceJobAsync(jobId: string): Promise<void> {
  const startedAt = Date.now();
  await (async () => {
    const current = jobStore.get(jobId);
    if (!current || current.status === 'Cancelled') return;

    current.status = 'Preparing Video';
    current.progress = 6;
    current.stageMessage = 'Checking local video & Python YOLOv8+ByteTrack CV worker...';
    current.errorMessage = undefined;
    current.warnings = [];
    current.updatedAt = new Date().toISOString();
    persistJobsSnapshot(jobId);

    const cvUrl = resolveConfiguredWorkerUrl(process.env.CV_SERVICE_URL);
    try {
      if (!cvUrl) {
        throw new Error(
          'Python CV Worker (CV_SERVICE_URL) is not configured on the Express server. Set CV_SERVICE_URL in .env and start cv_worker.'
        );
      }

      const localFile = resolveUploadedFilePath(current.fileUrl);
      if (!localFile) {
        throw new Error('Uploaded video file could not be located on server storage.');
      }

      const stat = await fs.promises.stat(localFile.fullPath);
      if (stat.size <= 0) {
        throw new Error('Uploaded video file is empty.');
      }

      const spaceCheck = await storageProvider.hasSufficientSpace(
        Math.max(stat.size * 2, 150 * 1024 * 1024)
      );
      if (!spaceCheck.ok) {
        throw new Error(
          spaceCheck.reason ||
            'Insufficient free disk space to run video processing and save annotated output.'
        );
      }

      const prepStart = Date.now();
      const existingVideoRow = sqliteDb.getVideoById(current.videoId);
      const cachedWidth = Number(existingVideoRow?.width || 0);
      const cachedHeight = Number(existingVideoRow?.height || 0);
      const cachedDur = Number(existingVideoRow?.duration_sec || 0);
      const cachedFps = Number(existingVideoRow?.fps || 0);
      const probe: ProbedVideoMeta =
        cachedWidth > 0 && cachedHeight > 0 && cachedDur > 0
          ? {
              valid: true,
              width: cachedWidth,
              height: cachedHeight,
              fps: cachedFps > 0 ? cachedFps : 25,
              durationSec: cachedDur,
              posterUrl: existingVideoRow?.poster_url ? String(existingVideoRow.poster_url) : null,
            }
          : await probeAndThumbnailVideo(localFile.fullPath, localFile.fileName);
      if (!probe.valid) {
        throw new Error(probe.error || 'Stored video file could not be decoded.');
      }

      const cfg = current.cvConfig || {
        confThreshold: 0.3,
        iouThreshold: 0.45,
        minTrackLength: 10,
        sampleStride: current.analysisQuality === 'fast' ? 2 : 1,
        targetWidth: current.analysisQuality === 'detailed' ? 1280 : 960,
        drawTrajectories: true,
      };
      const userAppCfg = sqliteDb.getAppSettings(current.ownerId);

      const workerConfig = {
        conf_threshold: cfg.confThreshold ?? 0.3,
        iou_threshold: cfg.iouThreshold ?? 0.45,
        min_track_length: cfg.minTrackLength ?? 10,
        sample_stride: cfg.sampleStride ?? 1,
        target_width: cfg.targetWidth ?? 1280,
        draw_trajectories: cfg.drawTrajectories ?? true,
        device: userAppCfg.processingDevice,
        calibration: current.calibration || cfg.calibration || { mode: 'uncalibrated', point_pairs: [] },
        restricted_zones:
          (cfg as unknown as { restrictedZones?: Array<{ label: string; polygon: number[][] }> })
            .restrictedZones ?? undefined,
        enable_road_damage: (cfg as unknown as { enableRoadDamage?: boolean }).enableRoadDamage ?? true,
        expected_direction_deg: (cfg as unknown as { expectedDirectionDeg?: number }).expectedDirectionDeg ?? undefined,
        expected_flow_label: (cfg as unknown as { expectedFlowLabel?: string }).expectedFlowLabel ?? undefined,
      };

      const videoSha256 =
        existingVideoRow?.sha256 && typeof existingVideoRow.sha256 === 'string'
          ? String(existingVideoRow.sha256)
          : await computeFileSha256(localFile.fullPath);
      const cacheKey = crypto
        .createHash('sha256')
        .update(JSON.stringify({ v: 'v2_batched_pipe', ownerId: current.ownerId, videoSha256, workerConfig }))
        .digest('hex');
      const cvCacheDir = path.join(ANALYSES_DIR, 'cv_cache');
      const cvCacheFile = path.join(cvCacheDir, `${cacheKey}.json`);

      type CvResultPayload = {
        model_version: string;
        tracker: string;
        video_metadata: CvVideoMetadata;
        calibration: CalibrationValidationResult;
        detections_summary: CvDetectionsSummary;
        tracks: CvTrackRecord[];
        detections: FrameDetection[];
        trajectories: TrackedTrajectory[];
        conflicts: CvConflictRecord[];
        unusual_activities?: UnusualActivityRecord[];
        traffic_intervals?: TrafficIntervalStat[];
        coverage?: VideoCoverageSummary;
        snapshot_timestamps_sec?: number[];
        thresholds: CvThresholds;
        processing_time_ms: number;
        processing_fps?: number;
        device_used?: string;
        stage_timings?: { prep_ms?: number; fast_scan_ms?: number; detailed_ms?: number; saving_ms?: number };
        warnings: string[];
        annotated_video_ready: boolean;
        road_damage?: Record<string, unknown>;
        traffic_intelligence?: Record<string, unknown>;
      };

      let cvResult: CvResultPayload | null = null;
      let annotatedVideoUrl: string | undefined;
      let annotatedVideoPath: string | undefined;
      let cacheHit = false;
      let pyJobIdUsed = 'cached';

      if (!current.forceRefresh && fs.existsSync(cvCacheFile)) {
        try {
          const cachedObj = JSON.parse(await fs.promises.readFile(cvCacheFile, 'utf8')) as {
            cvResult: CvResultPayload;
            cachedAnnotatedVideoPath?: string;
          };
          const annOk =
            !cachedObj.cvResult?.annotated_video_ready ||
            (cachedObj.cachedAnnotatedVideoPath && fs.existsSync(cachedObj.cachedAnnotatedVideoPath));
          if (cachedObj.cvResult && annOk) {
            cvResult = cachedObj.cvResult;
            if (cachedObj.cachedAnnotatedVideoPath && fs.existsSync(cachedObj.cachedAnnotatedVideoPath)) {
              const annBytes = await fs.promises.readFile(cachedObj.cachedAnnotatedVideoPath);
              const savedProc = await storageProvider.saveProcessedVideo(current.videoId, annBytes);
              annotatedVideoPath = savedProc.fullPath;
              annotatedVideoUrl = `/api/uploads/annotated/${encodeURIComponent(savedProc.fileName)}`;
            }
            cacheHit = true;
            current.status = 'Saving Results';
            current.progress = 92;
            current.stageMessage = 'Matched SHA-256 + CV config cache; restoring verified detections & tracks...';
            current.updatedAt = new Date().toISOString();
            persistJobsSnapshot(jobId);
          }
        } catch {
          cvResult = null;
        }
      }

      if (!cvResult) {
        current.status = 'Processing';
        current.progress = 12;
        current.stageMessage = 'Submitting video to Python YOLOv8 + ByteTrack CV worker...';
        current.updatedAt = new Date().toISOString();
        persistJobsSnapshot();

        let submitResp: globalThis.Response | null = null;
        if (isLoopbackServiceUrl(cvUrl)) {
          try {
            const localResp = await fetch(`${cvUrl}/analyze-local`, {
              method: 'POST',
              headers: {
                ...getCvWorkerHeaders(),
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ file_path: localFile.fullPath, config: workerConfig }),
              signal: AbortSignal.timeout(15000),
            });
            if (localResp.ok || (localResp.status !== 403 && localResp.status !== 404)) {
              submitResp = localResp;
            }
          } catch {
            submitResp = null;
          }
        }

        if (!submitResp) {
          const fileBytes = await fs.promises.readFile(localFile.fullPath);
          const ext = path.extname(localFile.fileName).toLowerCase();
          const mime =
            ext === '.mov'
              ? 'video/quicktime'
              : ext === '.webm'
                ? 'video/webm'
                : ext === '.avi'
                  ? 'video/x-msvideo'
                  : 'video/mp4';

          const form = new FormData();
          form.append('video', new Blob([fileBytes], { type: mime }), localFile.fileName);
          form.append('config_json', JSON.stringify(workerConfig));

          submitResp = await fetch(`${cvUrl}/analyze`, {
            method: 'POST',
            headers: getCvWorkerHeaders(),
            body: form,
            signal: AbortSignal.timeout(30000),
          });
        }

        if (!submitResp.ok) {
          const errText = await submitResp.text().catch(() => '');
          throw new Error(
            `CV worker rejected analysis request (HTTP ${submitResp.status}): ${errText.slice(0, 200)}`
          );
        }

        const submitted = (await submitResp.json()) as { job_id: string };
        pyJobIdUsed = submitted.job_id;
        current.pyJobId = submitted.job_id;
        current.stageMessage = 'CV worker processing frames with YOLOv8 + ByteTrack...';
        current.updatedAt = new Date().toISOString();
        persistJobsSnapshot();

        const deadline = Date.now() + CV_SERVICE_TIMEOUT_MS;
        let lastProgressAt = Date.now();
        let lastProgressKey = '';
        let timedOutReason: string | null = null;
        while (Date.now() < deadline) {
          const live = jobStore.get(jobId);
          if (!live || live.status === 'Cancelled') {
            await fetch(`${cvUrl}/jobs/${encodeURIComponent(submitted.job_id)}/cancel`, {
              method: 'POST',
              headers: getCvWorkerHeaders(),
              signal: AbortSignal.timeout(5000),
            }).catch(() => {});
            return;
          }

          await new Promise((r) => setTimeout(r, 750));

          const statusResp = await fetch(
            `${cvUrl}/jobs/${encodeURIComponent(submitted.job_id)}`,
            {
              headers: getCvWorkerHeaders(),
              signal: AbortSignal.timeout(10000),
            }
          );
          if (!statusResp.ok) {
            throw new Error(`Lost connection to CV worker job status (HTTP ${statusResp.status}).`);
          }
          const pyJob = (await statusResp.json()) as {
            status: string;
            progress: number;
            stage_message: string;
            processed_frames: number;
            processing_fps?: number;
            eta_seconds?: number;
            device_used?: string;
            stage_timings?: { prep_ms?: number; fast_scan_ms?: number; detailed_ms?: number; saving_ms?: number };
            error?: string;
          };

          const progressKey = `${pyJob.status}|${pyJob.progress}|${pyJob.processed_frames}|${pyJob.stage_message}`;
          if (progressKey !== lastProgressKey) {
            lastProgressKey = progressKey;
            lastProgressAt = Date.now();
          } else if (Date.now() - lastProgressAt >= CV_SERVICE_STALL_TIMEOUT_MS) {
            timedOutReason = `CV worker stalled with no progress for ${Math.round(CV_SERVICE_STALL_TIMEOUT_MS / 1000)}s.`;
            break;
          }

          live.progress = Math.min(88, Math.max(12, Math.round(pyJob.progress * 0.85)));
          live.stageMessage = pyJob.stage_message || 'Running YOLOv8 + ByteTrack inference...';
          live.analyzedFrames = pyJob.processed_frames || live.analyzedFrames;
          if (typeof pyJob.processing_fps === 'number') live.processingFps = pyJob.processing_fps;
          if (typeof pyJob.eta_seconds === 'number') live.etaSeconds = pyJob.eta_seconds;
          if (pyJob.device_used) live.deviceUsed = pyJob.device_used;
          if (pyJob.stage_timings) live.stageTimings = pyJob.stage_timings;
          live.updatedAt = new Date().toISOString();
          persistJobsSnapshot();

          if (pyJob.status === 'completed') break;
          if (pyJob.status === 'failed') {
            throw new Error(pyJob.error || 'Python CV worker failed while processing video.');
          }
          if (pyJob.status === 'cancelled') {
            live.status = 'Cancelled';
            live.stageMessage = 'Cancelled in CV worker.';
            live.updatedAt = new Date().toISOString();
            persistJobsSnapshot();
            return;
          }
        }

        const afterPollCheck = jobStore.get(jobId);
        if (!afterPollCheck || afterPollCheck.status === 'Cancelled') return;
        if (timedOutReason || Date.now() >= deadline) {
          await fetch(`${cvUrl}/jobs/${encodeURIComponent(submitted.job_id)}/cancel`, {
            method: 'POST',
            headers: getCvWorkerHeaders(),
            signal: AbortSignal.timeout(5000),
          }).catch(() => {});
          throw new Error(
            timedOutReason || `CV worker timed out after ${Math.round(CV_SERVICE_TIMEOUT_MS / 1000)}s.`
          );
        }

        afterPollCheck.status = 'Saving Results';
        afterPollCheck.progress = 90;
        afterPollCheck.stageMessage = 'Fetching tracks, conflicts, and annotated video from CV worker...';
        afterPollCheck.updatedAt = new Date().toISOString();
        persistJobsSnapshot();

        const resResp = await fetch(
          `${cvUrl}/jobs/${encodeURIComponent(submitted.job_id)}/result`,
          {
            headers: getCvWorkerHeaders(),
            signal: AbortSignal.timeout(30000),
          }
        );
        if (!resResp.ok) {
          throw new Error(`Unable to fetch CV analysis result (HTTP ${resResp.status}).`);
        }

        cvResult = (await resResp.json()) as CvResultPayload;

        if (cvResult.annotated_video_ready) {
          try {
            const vidResp = await fetch(
              `${cvUrl}/jobs/${encodeURIComponent(submitted.job_id)}/annotated-video`,
              {
                headers: getCvWorkerHeaders(),
                signal: AbortSignal.timeout(60000),
              }
            );
            if (vidResp.ok) {
              const buf = Buffer.from(await vidResp.arrayBuffer());
              if (buf.length > 1024) {
                const savedProc = await storageProvider.saveProcessedVideo(afterPollCheck.videoId, buf);
                annotatedVideoPath = savedProc.fullPath;
                annotatedVideoUrl = `/api/uploads/annotated/${encodeURIComponent(savedProc.fileName)}`;
              }
            }
          } catch (annErr) {
            structuredLog('WARN', 'cv_annotated_video_fetch_failed', {
              jobId,
              error: annErr instanceof Error ? annErr.message : String(annErr),
            });
          }
        }

        await fetch(`${cvUrl}/jobs/${encodeURIComponent(submitted.job_id)}/files`, {
          method: 'DELETE',
          headers: getCvWorkerHeaders(),
          signal: AbortSignal.timeout(5000),
        }).catch(() => {});

        try {
          await fs.promises.mkdir(cvCacheDir, { recursive: true });
          await fs.promises.writeFile(
            cvCacheFile,
            JSON.stringify({ cvResult, cachedAnnotatedVideoPath: annotatedVideoPath, cachedAt: new Date().toISOString() }),
            'utf8'
          );
        } catch {
          // Cache write failure is non-fatal
        }
      }

      const afterPoll = jobStore.get(jobId);
      if (!afterPoll || afterPoll.status === 'Cancelled') return;

      const effectiveFps = cvResult.video_metadata?.fps || probe.fps || 25;
      const effectiveDuration = cvResult.video_metadata?.duration || probe.durationSec || 0;
      afterPoll.durationSec = effectiveDuration;

      const conflictEvents = mapCvConflictsToConflictEvents({
        conflicts: cvResult.conflicts || [],
        videoId: afterPoll.videoId,
        projectId: afterPoll.projectId,
        locationId: afterPoll.locationId,
        ownerId: afterPoll.ownerId,
        fps: effectiveFps,
        occurredAtIso: afterPoll.occurredAtIso,
      });

      const screenshotTargetPath =
        annotatedVideoPath && fs.existsSync(annotatedVideoPath)
          ? annotatedVideoPath
          : localFile.fullPath;
      const unusualActivities: UnusualActivityRecord[] = Array.isArray(cvResult.unusual_activities)
        ? cvResult.unusual_activities.map((ua) => ({ ...ua }))
        : [];
      const trafficIntervals: TrafficIntervalStat[] = Array.isArray(cvResult.traffic_intervals)
        ? cvResult.traffic_intervals
        : [];
      const coverageSummary: VideoCoverageSummary = cvResult.coverage || {
        total_duration_sec: effectiveDuration,
        total_frames: cvResult.video_metadata?.total_frames ?? 0,
        analyzed_frames: cvResult.video_metadata?.processed_frames ?? 0,
        decoded_through_sec: effectiveDuration,
        complete_coverage: (cvResult.video_metadata?.processed_frames ?? 0) > 0,
        chunks_processed: Math.max(1, Math.ceil(Math.max(1, effectiveDuration) / 300)),
        incomplete_reason: null,
      };

      const warnings = [...(cvResult.warnings || [])];
      if (cacheHit) {
        warnings.push('Verified SHA-256 + CV config cache hit; reused identical prior analysis without recomputation.');
      }

      const rawRd = cvResult.road_damage;
      const rawDefs =
        rawRd && typeof rawRd === 'object' && Array.isArray((rawRd as { defects?: unknown[] }).defects)
          ? ((rawRd as { defects: Array<Record<string, unknown>> }).defects)
          : [];

      const geminiPromise =
        afterPoll.includeGeminiSummary !== false && getGeminiClient()
          ? generateGroundedGeminiSummaryFromCv({
              videoMetadata: cvResult.video_metadata,
              detectionsSummary: cvResult.detections_summary,
              tracks: cvResult.tracks || [],
              conflicts: cvResult.conflicts || [],
              calibration: cvResult.calibration,
            }).catch((gemErr) => {
              warnings.push(
                `Gemini post-CV summary skipped (${gemErr instanceof Error ? gemErr.message.slice(0, 120) : 'unavailable'}); all CV tracks and TTC/PET metrics are preserved.`
              );
              return undefined;
            })
          : Promise.resolve(undefined);

      const evShotsPromise = mapWithConcurrency(
        conflictEvents.slice(0, 12),
        4,
        (ev, idx) =>
          extractIncidentScreenshot(
            screenshotTargetPath,
            ev.timestampSec,
            `ev_${afterPoll.videoId}_${idx + 1}.jpg`
          ).then((shot) => {
            if (shot) {
              const mutableEv = ev as unknown as Record<string, unknown>;
              mutableEv.evidenceScreenshotPath = shot.fullPath;
              mutableEv.evidenceScreenshotUrl = shot.url;
            }
          })
      );

      const uaShotsPromise = mapWithConcurrency(
        unusualActivities.slice(0, 12),
        4,
        (ua, idx) =>
          extractIncidentScreenshot(
            screenshotTargetPath,
            ua.timestamp,
            `ua_${afterPoll.videoId}_${idx + 1}.jpg`
          ).then((shot) => {
            if (shot) {
              ua.evidence_screenshot_url = shot.url;
            }
          })
      );

      const defShotsPromise = mapWithConcurrency(
        rawDefs.slice(0, 16),
        4,
        (d, dIdx) =>
          extractIncidentScreenshot(
            localFile.fullPath,
            Number(d.best_timestamp_sec ?? d.first_timestamp_sec ?? 0),
            `def_${afterPoll.videoId}_${dIdx + 1}.jpg`
          )
      );

      const [geminiSummary, , , defShots] = await Promise.all([
        geminiPromise,
        evShotsPromise,
        uaShotsPromise,
        defShotsPromise,
      ]);

      const dbVideoRow = sqliteDb.getVideoById(afterPoll.videoId);
      const nowIso = new Date().toISOString();

      // Phase 2: Map Road Damage defects + attach parallel defect evidence frames
      let roadDamageSummary: VideoRoadDamageSummary | undefined;
      let roadDefectRows: Array<Record<string, unknown>> = [];
      if (rawRd && typeof rawRd === 'object') {
        const mappedDefects: RoadDefectRecord[] = [];
        for (let dIdx = 0; dIdx < rawDefs.length; dIdx += 1) {
          const d = rawDefs[dIdx];
          const defectCode = String(d.defect_id || `DEF-${String(dIdx + 1).padStart(4, '0')}`);
          const tsSec = Number(d.best_timestamp_sec ?? d.first_timestamp_sec ?? 0);
          const shot = dIdx < defShots.length ? defShots[dIdx] : null;
          const shotUrl = shot?.url;
          const shotPath = shot?.fullPath;
          const rec: RoadDefectRecord & { evidenceScreenshotPath?: string } = {
            id: `def_${afterPoll.videoId}_${defectCode}`,
            defectId: defectCode,
            videoId: afterPoll.videoId,
            projectId: afterPoll.projectId,
            locationId: afterPoll.locationId,
            ownerId: afterPoll.ownerId,
            category: String(d.category || 'pothole'),
            rddCode: String(d.rdd_code || 'D40'),
            displayLabel: String(d.display_label || d.category || 'Road defect'),
            firstTimestampSec: Number(d.first_timestamp_sec ?? tsSec),
            lastTimestampSec: Number(d.last_timestamp_sec ?? tsSec),
            bestTimestampSec: tsSec,
            bestFrameNumber: Number(d.best_frame_number ?? 0),
            observationCount: Number(d.observation_count ?? 1),
            peakConfidence: Number(d.peak_confidence ?? 0.5),
            meanConfidence: Number(d.mean_confidence ?? 0.5),
            bbox: {
              x: Number(d.x_norm ?? 0),
              y: Number(d.y_norm ?? 0),
              w: Number(d.w_norm ?? 0),
              h: Number(d.h_norm ?? 0),
            },
            areaRatio: Number(d.area_ratio ?? 0),
            inDrivingPath: Boolean(d.in_driving_path),
            severity: (String(d.severity || 'UNKNOWN') as RoadDefectRecord['severity']),
            severityReason: String(d.severity_reason || ''),
            verificationStatus: String(d.verification_status || 'Candidate - Requires Inspection'),
            qualityFlags: Array.isArray(d.quality_flags) ? d.quality_flags.map(String) : [],
            evidenceFrameNumbers: Array.isArray(d.evidence_frame_numbers)
              ? d.evidence_frame_numbers.map(Number)
              : [],
            evidenceScreenshotUrl: shotUrl,
            evidenceScreenshotPath: shotPath,
            requiresHumanInspection: true,
            createdAt: nowIso,
            updatedAt: nowIso,
          };
          mappedDefects.push(rec);
          roadDefectRows.push(rec as unknown as Record<string, unknown>);
        }
        roadDamageSummary = {
          status: String(rawRd.status || 'ok'),
          modelName: String(rawRd.model_name || 'rdd2022_yolov8n.pt'),
          modelBenchmark: rawRd.model_benchmark ? String(rawRd.model_benchmark) : undefined,
          supportedCategories: Array.isArray(rawRd.supported_categories)
            ? rawRd.supported_categories.map(String)
            : [],
          unsupportedCategories: Array.isArray(rawRd.unsupported_categories)
            ? rawRd.unsupported_categories.map(String)
            : [],
          inspectionStatus: String(rawRd.inspection_status || 'COMPLETED'),
          sampledFrames: Number(rawRd.sampled_frames ?? 0),
          suitableFrames: Number(rawRd.suitable_frames ?? 0),
          degradedFrames: Number(rawRd.degraded_frames ?? 0),
          insufficientFrames: Number(rawRd.insufficient_frames ?? 0),
          skippedCorruptFrames: Number(rawRd.skipped_corrupt_frames ?? 0),
          rawDefectObservations: Number(rawRd.raw_defect_observations ?? 0),
          uniqueDefects: mappedDefects.length,
          duplicatesGrouped: Number(rawRd.duplicates_grouped ?? 0),
          qualityFlags: Array.isArray(rawRd.quality_flags) ? rawRd.quality_flags.map(String) : [],
          countsByCategory: (rawRd.counts_by_category as Record<string, number>) || {},
          countsBySeverity: (rawRd.counts_by_severity as Record<string, number>) || {},
          limitationsNote: String(rawRd.limitations_note || ''),
          defects: mappedDefects,
        };
      }

      // Phase 3: Map Traffic Intelligence
      let trafficIntelligenceRecord: TrafficIntelligenceRecord | undefined;
      const rawTi = cvResult.traffic_intelligence;
      if (rawTi && typeof rawTi === 'object') {
        trafficIntelligenceRecord = {
          videoId: afterPoll.videoId,
          projectId: afterPoll.projectId,
          locationId: afterPoll.locationId,
          totalUniqueVehicles: Number(rawTi.total_unique_vehicles ?? 0),
          totalUniquePedestrians: Number(rawTi.total_unique_pedestrians ?? 0),
          countsByClass: (rawTi.counts_by_class as Record<string, number>) || {},
          countsByDirection: (rawTi.counts_by_direction as Record<string, number>) || {},
          identityCompleteness: (rawTi.identity_completeness as TrafficIntelligenceRecord['identityCompleteness']) || {
            complete: true,
            discardedShortTracklets: 0,
            fragmentationRatio: 0,
            note: 'ByteTrack IDs are temporary trajectory handles.',
          },
          countingLines: (rawTi.counting_lines as TrafficIntelligenceRecord['countingLines']) || [],
          virtualZones: (rawTi.virtual_zones as TrafficIntelligenceRecord['virtualZones']) || [],
          overallDensityLevel:
            (rawTi.overall_density_level as TrafficIntelligenceRecord['overallDensityLevel']) || 'LOW',
          peakConcurrentVehicles: Number(rawTi.peak_concurrent_vehicles ?? 0),
          peakOccupancyRatio: Number(rawTi.peak_occupancy_ratio ?? 0),
          densityTimeline: (rawTi.density_timeline as TrafficIntelligenceRecord['densityTimeline']) || [],
          congestionEvents: (rawTi.congestion_events as TrafficIntelligenceRecord['congestionEvents']) || [],
          wrongWayStatus:
            (rawTi.wrong_way_status as TrafficIntelligenceRecord['wrongWayStatus']) ||
            'REQUIRES_DIRECTION_CONFIG',
          wrongWayNote: String(rawTi.wrong_way_note || ''),
          wrongWayEvents: (rawTi.wrong_way_events as TrafficIntelligenceRecord['wrongWayEvents']) || [],
          suddenBrakingEvents:
            (rawTi.sudden_braking_events as TrafficIntelligenceRecord['suddenBrakingEvents']) || [],
          abruptManeuverEvents:
            (rawTi.abrupt_maneuver_events as TrafficIntelligenceRecord['abruptManeuverEvents']) || [],
          nearMissCount: Number(rawTi.near_miss_count ?? 0),
          measurementDisclaimer: String(rawTi.measurement_disclaimer || ''),
        };
      }

      // Phase 4: Experimental Unified Road Risk Assessment
      const riskVideoStub = {
        id: afterPoll.videoId,
        projectId: afterPoll.projectId,
        locationId: afterPoll.locationId,
        cameraId: dbVideoRow?.camera_id ? String(dbVideoRow.camera_id) : 'camera',
        ownerId: afterPoll.ownerId,
        title: dbVideoRow?.title ? String(dbVideoRow.title) : localFile.fileName,
        fileName: localFile.fileName,
        mimeType: 'video/mp4' as const,
        fileSizeBytes: Number(dbVideoRow?.file_size_bytes || 0),
        fileUrl: String(dbVideoRow?.file_url || ''),
        recordingDate: dbVideoRow?.recording_date ? String(dbVideoRow.recording_date) : nowIso.slice(0, 10),
        recordingTime: dbVideoRow?.recording_time ? String(dbVideoRow.recording_time) : '00:00',
        latitude: dbVideoRow?.latitude !== null && dbVideoRow?.latitude !== undefined ? Number(dbVideoRow.latitude) : undefined,
        longitude: dbVideoRow?.longitude !== null && dbVideoRow?.longitude !== undefined ? Number(dbVideoRow.longitude) : undefined,
        roadType: dbVideoRow?.road_type ? String(dbVideoRow.road_type) : 'Intersection',
        description: '',
        durationSec: effectiveDuration,
        status: 'Completed' as const,
        isDemonstration: false,
        calibration: cvResult.calibration,
        roadDamage: roadDamageSummary,
        trafficIntelligence: trafficIntelligenceRecord,
        createdAt: dbVideoRow?.created_at ? String(dbVideoRow.created_at) : afterPoll.createdAt,
        updatedAt: nowIso,
      };
      const experimentalRisk: RoadRiskAssessmentRecord = computeRoadRiskAssessment({
        scopeType: 'video',
        scopeId: afterPoll.videoId,
        scopeName: riskVideoStub.title,
        projectId: afterPoll.projectId,
        locationId: afterPoll.locationId,
        videoId: afterPoll.videoId,
        videos: [riskVideoStub],
        events: conflictEvents,
        defects: roadDamageSummary?.defects || [],
      });

      const aiSummary = buildRoadshadowAiVideoSummary({
        video: {
          id: afterPoll.videoId,
          fileName: localFile.fileName,
          title: dbVideoRow?.title ? String(dbVideoRow.title) : localFile.fileName,
          cameraId: dbVideoRow?.camera_id ? String(dbVideoRow.camera_id) : 'camera',
          durationSec: effectiveDuration,
          width: cvResult.video_metadata?.width ?? probe.width,
          height: cvResult.video_metadata?.height ?? probe.height,
          fps: effectiveFps,
          status: 'Completed',
          createdAt: dbVideoRow?.created_at ? String(dbVideoRow.created_at) : afterPoll.createdAt,
          updatedAt: nowIso,
          detectionsSummary: cvResult.detections_summary,
          tracks: cvResult.tracks || [],
          unusualActivities,
          trafficIntervals,
          coverage: coverageSummary,
          geminiAnalysis: geminiSummary,
          roadDamage: roadDamageSummary,
          trafficIntelligence: trafficIntelligenceRecord,
        },
        job: {
          createdAt: afterPoll.createdAt,
          updatedAt: nowIso,
          status: 'Completed',
          engineMode: 'CV_SERVICE',
          modelVersion: cvResult.model_version || 'YOLOv8 + ByteTrack',
        },
        events: conflictEvents,
        unusualActivities,
        trafficIntervals,
        coverage: coverageSummary,
        geminiAnalysis: geminiSummary,
        roadDamage: roadDamageSummary,
        trafficIntelligence: trafficIntelligenceRecord,
        experimentalRisk,
      });

      const fullPayload = {
        annotatedVideoUrl,
        calibration: cvResult.calibration,
        cvConfig: cfg,
        videoMetadata: cvResult.video_metadata,
        geminiAnalysis: geminiSummary,
        detectionsSummary: cvResult.detections_summary,
        tracks: cvResult.tracks || [],
        conflicts: cvResult.conflicts || [],
        unusualActivities,
        trafficIntervals,
        coverage: coverageSummary,
        aiSummary,
        roadDamage: roadDamageSummary,
        trafficIntelligence: trafficIntelligenceRecord,
        experimentalRisk,
        snapshotTimestampsSec: cvResult.snapshot_timestamps_sec || [],
        thresholds: cvResult.thresholds,
        detections: cvResult.detections || [],
        trajectories: cvResult.trajectories || [],
        events: conflictEvents,
      };

      // Persist complete un-truncated CV result on server disk for full reload without Firestore 1MB bloat
      const safeVidKey = afterPoll.videoId.replace(/[^a-zA-Z0-9_-]/g, '_');
      const analysisJsonPath = path.resolve(ANALYSES_DIR, `${safeVidKey}.json`);
      await fs.promises.writeFile(
        analysisJsonPath,
        JSON.stringify(
          {
            videoId: afterPoll.videoId,
            projectId: afterPoll.projectId,
            ownerId: afterPoll.ownerId,
            jobId,
            modelVersion: cvResult.model_version,
            engineMode: 'CV_SERVICE',
            ...fullPayload,
            savedAt: new Date().toISOString(),
          },
          null,
          2
        ),
        'utf8'
      );

      const totalMs = Date.now() - startedAt;
      afterPoll.status = 'Completed';
      afterPoll.progress = 100;
      afterPoll.engineMode = 'CV_SERVICE';
      afterPoll.modelVersion = cvResult.model_version || 'YOLOv8 + ByteTrack';
      afterPoll.analyzedFrames = cvResult.video_metadata?.processed_frames ?? 0;
      afterPoll.detectedObjectCount = cvResult.detections_summary?.total_detections ?? 0;
      afterPoll.trackingCount = (cvResult.tracks || []).length;
      afterPoll.conflictCount = conflictEvents.length;
      afterPoll.processingTimeMs = totalMs;
      afterPoll.processingFps = cvResult.processing_fps;
      afterPoll.etaSeconds = 0;
      afterPoll.deviceUsed = cvResult.device_used;
      afterPoll.stageTimings = cvResult.stage_timings;
      afterPoll.warnings = warnings;
      afterPoll.timings = {
        preparationMs: cvResult.stage_timings?.prep_ms ?? Date.now() - prepStart,
        fastScanMs: cvResult.stage_timings?.fast_scan_ms ?? (cvResult.processing_time_ms || totalMs),
        detailedAnalysisMs: cvResult.stage_timings?.detailed_ms ?? 0,
        mergeMs: cvResult.stage_timings?.saving_ms ?? 0,
        totalMs,
        cacheHit,
        framesAnalyzed: afterPoll.analyzedFrames,
        segmentsTotal: 1,
        segmentsCompleted: 1,
        segmentsFailed: 0,
        detailedMomentsRefined: 0,
      };
      // Persist directly to SQLite FIRST so unified 3D scene & auto-report see full saved records
      if (
        sqliteDb.getVideoById(afterPoll.videoId) &&
        !hasNewerActiveOrCompletedJobForVideo(afterPoll.videoId, jobId, afterPoll.createdAt)
      ) {
        sqliteDb.updateVideoStatusAndMedia(afterPoll.videoId, {
          status: 'Completed',
          annotatedVideoPath,
          annotatedVideoUrl,
          durationSec: effectiveDuration,
          width: cvResult.video_metadata?.width ?? probe.width,
          height: cvResult.video_metadata?.height ?? probe.height,
          fps: effectiveFps,
          errorMessage: null,
        });
        sqliteDb.saveVideoAnalysisAndConflicts({
          videoId: afterPoll.videoId,
          jobId,
          projectId: afterPoll.projectId,
          ownerId: afterPoll.ownerId,
          modelVersion: cvResult.model_version || 'YOLOv8 + ByteTrack',
          engineMode: 'CV_SERVICE',
          calibration: cvResult.calibration,
          cvConfig: cfg,
          thresholds: cvResult.thresholds,
          detectionsSummary: cvResult.detections_summary,
          tracks: cvResult.tracks || [],
          detections: cvResult.detections || [],
          trajectories: cvResult.trajectories || [],
          unusualActivities,
          trafficIntervals,
          coverage: coverageSummary,
          aiSummary,
          geminiAnalysis: geminiSummary,
          roadDamage: roadDamageSummary
            ? {
                summary: roadDamageSummary as unknown as Record<string, unknown>,
                defects: roadDefectRows,
              }
            : undefined,
          trafficIntelligence: trafficIntelligenceRecord as unknown as Record<string, unknown> | undefined,
          experimentalRisk: experimentalRisk as unknown as Record<string, unknown>,
          events: conflictEvents as unknown as Array<Record<string, unknown>>,
        });
      }

      afterPoll.resultPayload = fullPayload;
      afterPoll.updatedAt = new Date().toISOString();
      await finalizeUnifiedPipelineArtifacts(afterPoll);

      const totalMs2 = Date.now() - startedAt;
      afterPoll.status = 'Completed';
      afterPoll.progress = 100;
      afterPoll.stageMessage = `${cacheHit ? 'Cached · ' : ''}Completed (${afterPoll.processingFps ? `${afterPoll.processingFps.toFixed(1)} FPS · ` : ''}${afterPoll.trackingCount} tracked road users · ${conflictEvents.length} conflict(s) · ${(totalMs2 / 1000).toFixed(1)}s).`;
      afterPoll.updatedAt = new Date().toISOString();
      persistJobsSnapshot(jobId);

      structuredLog('INFO', 'cv_service_job_completed', {
        jobId,
        videoId: afterPoll.videoId,
        pyJobId: pyJobIdUsed,
        cacheHit,
        tracks: afterPoll.trackingCount,
        detections: afterPoll.detectedObjectCount,
        conflicts: afterPoll.conflictCount,
        totalMs,
      });
    } catch (err) {
      const target = jobStore.get(jobId);
      if (!target || target.status === 'Cancelled') return;
      target.status = 'Failed';
      target.progress = 0;
      target.stageMessage = 'Computer Vision processing failed.';
      target.processingTimeMs = Date.now() - startedAt;
      target.errorMessage =
        err instanceof Error ? err.message : 'Unable to complete CV worker video analysis.';
      target.updatedAt = new Date().toISOString();
      persistJobsSnapshot(jobId);
      if (sqliteDb.getVideoById(target.videoId)) {
        sqliteDb.updateVideoStatusAndMedia(target.videoId, {
          status: 'Failed',
          errorMessage: target.errorMessage,
        });
      }
      recordSystemError(`CV Job ${jobId}: ${target.errorMessage}`);
      structuredLog('ERROR', 'cv_service_job_failed', {
        jobId,
        videoId: target.videoId,
        error: target.errorMessage.slice(0, 300),
      });
    }
  })();
}

// --- Sequential Local Processing Queue (1 active job by default to protect laptop CPU/RAM) ---
const processingQueue: string[] = [];
let activeQueueJobId: string | null = null;
let queueDraining = false;

function getQueueSummary() {
  return {
    mode: runtimeModes.processingMode,
    maxConcurrent: 1,
    activeJobId: activeQueueJobId,
    queuedJobIds: processingQueue.filter((id) => {
      const j = jobStore.get(id);
      return j && j.status === 'Queued';
    }),
  };
}

async function drainProcessingQueue(): Promise<void> {
  if (queueDraining || activeQueueJobId) return;
  queueDraining = true;
  try {
    while (processingQueue.length > 0) {
      const nextId = processingQueue.shift()!;
      const job = jobStore.get(nextId);
      if (!job || job.status !== 'Queued') continue;

      activeQueueJobId = nextId;
      syncJobToSqlite(job);
      try {
        if (job.engineMode === 'CV_SERVICE') {
          await executeCvServiceJobAsync(nextId);
        } else {
          await executeJobAsync(nextId);
        }
      } finally {
        activeQueueJobId = null;
      }
    }
  } finally {
    queueDraining = false;
    if (processingQueue.length > 0 && !activeQueueJobId) {
      setTimeout(() => void drainProcessingQueue(), 50);
    }
  }
}

function hasNewerActiveOrCompletedJobForVideo(videoId: string, jobId: string, createdAt: string): boolean {
  const curTs = Date.parse(createdAt);
  for (const other of jobStore.values()) {
    if (other.videoId !== videoId || other.id === jobId) continue;
    if (other.status === 'Cancelled' || other.status === 'Failed') continue;
    if (Date.parse(other.createdAt) > curTs) {
      return true;
    }
  }
  return false;
}

function dispatchJobAsync(jobId: string) {
  const job = jobStore.get(jobId);
  if (!job) return;
  if (!processingQueue.includes(jobId) && activeQueueJobId !== jobId) {
    processingQueue.push(jobId);
  }
  syncJobToSqlite(job);
  void drainProcessingQueue();
}

async function executeJobAsync(jobId: string): Promise<void> {
  const startedAt = Date.now();
  await (async () => {
    const current = jobStore.get(jobId);
    if (!current || current.status === 'Cancelled') return;

    const qualityMode = normalizeQualityMode(current.analysisQuality);
    const cfg = QUALITY_MODE_CONFIGS[qualityMode];

    current.status = 'Preparing Video';
    current.progress = 8;
    current.stageMessage = `Preparing stored video (${cfg.label} mode)...`;
    current.errorMessage = undefined;
    current.warnings = [];
    current.updatedAt = new Date().toISOString();
    persistJobsSnapshot();

    const ai = getGeminiClient();

    try {
      if (!ai) {
        current.status = 'Failed';
        current.progress = 0;
        current.stageMessage = 'Gemini API key is missing.';
        current.processingTimeMs = Date.now() - startedAt;
        current.modelVersion = 'Gemini API Not Configured';
        current.errorMessage =
          'GEMINI_API_KEY is not configured on the server. Set GEMINI_API_KEY in server environment variables and click Retry AI Analysis.';
        current.warnings = ['No analysis results were created because GEMINI_API_KEY is missing.'];
        current.updatedAt = new Date().toISOString();
        persistJobsSnapshot();
        structuredLog('WARN', 'processing_job_gemini_unconfigured', {
          jobId,
          videoId: current.videoId,
        });
        return;
      }

      const localFile = resolveUploadedFilePath(current.fileUrl);
      if (!localFile) {
        throw new Error('Uploaded video file could not be located on server storage.');
      }

      const stat = await fs.promises.stat(localFile.fullPath);
      if (stat.size <= 0) {
        throw new Error('Uploaded video file is empty.');
      }
      if (stat.size > MAX_UPLOAD_BYTES) {
        throw new Error(`Uploaded video exceeds the ${MAX_UPLOAD_MB} MB processing limit.`);
      }

      const prepStart = Date.now();
      const [probe, fileHash] = await Promise.all([
        probeAndThumbnailVideo(localFile.fullPath, localFile.fileName),
        computeFileSha256(localFile.fullPath),
      ]);
      if (!probe.valid) {
        throw new Error(probe.error || 'Stored video file could not be decoded.');
      }
      const effectiveDuration =
        probe.durationSec > 0 ? probe.durationSec : Math.max(1, current.durationSec || 1);
      const effectiveFps = probe.fps > 0 ? probe.fps : 25;
      current.durationSec = effectiveDuration;

      const videoMetadata = {
        fps: effectiveFps,
        width: probe.width,
        height: probe.height,
        resolution: `${probe.width}x${probe.height}`,
        duration: effectiveDuration,
      };

      // Check reusable content-hash cache unless user explicitly forced a fresh re-run
      const cacheKey = `${fileHash}:${qualityMode}`;
      const cached = !current.forceRefresh ? analysisCache.get(cacheKey) : undefined;
      if (cached) {
        const mergeStart = Date.now();
        const cachedAnalysis: GeminiVideoAnalysis = {
          ...cached.geminiAnalysis,
          duration_seconds: effectiveDuration,
        };
        const detectionsSummary = buildDetectionsSummaryFromGemini(cachedAnalysis);
        const conflictEvents = mapGeminiAnalysisToConflictEvents(cachedAnalysis, {
          videoId: current.videoId,
          projectId: current.projectId,
          locationId: current.locationId,
          ownerId: current.ownerId,
          fps: effectiveFps,
          occurredAtIso: current.occurredAtIso,
          jobId,
        });
        const totalMs = Date.now() - startedAt;
        const mergeMs = Date.now() - mergeStart;

        current.status = 'Completed';
        current.progress = 100;
        current.stageMessage = `Completed instantly from verified cache (${cfg.label} mode).`;
        current.engineMode = 'GEMINI_AI';
        current.modelVersion = cached.modelVersion;
        current.analyzedFrames = cached.framesAnalyzed;
        current.detectedObjectCount = detectionsSummary.total_detections;
        current.trackingCount = cachedAnalysis.events.length;
        current.conflictCount = conflictEvents.length;
        current.processingTimeMs = totalMs;
        current.warnings = [
          'Reused validated Gemini analysis result for identical video content (click Re-run AI Analysis to force a fresh pass).',
        ];
        current.timings = {
          preparationMs: Date.now() - prepStart,
          fastScanMs: 0,
          detailedAnalysisMs: 0,
          mergeMs,
          totalMs,
          cacheHit: true,
          framesAnalyzed: cached.framesAnalyzed,
          segmentsTotal: cached.segmentsTotal,
          segmentsCompleted: cached.segmentsTotal,
          segmentsFailed: 0,
          detailedMomentsRefined: cached.detailedMomentsRefined,
        };
        current.resultPayload = {
          videoMetadata,
          geminiAnalysis: cachedAnalysis,
          detectionsSummary,
          tracks: [],
          conflicts: [],
          detections: [],
          trajectories: [],
          events: conflictEvents,
        };
        current.updatedAt = new Date().toISOString();
        persistJobsSnapshot();
        structuredLog('INFO', 'processing_job_cache_hit', {
          jobId,
          videoId: current.videoId,
          qualityMode,
          totalMs,
        });
        return;
      }

      // Plan smart video segments and check if completed segments from a previous failed attempt can be preserved
      const plannedSegments = planVideoSegments(effectiveDuration, qualityMode);
      const { reusedIndices, pendingIndices } = partitionSegmentsForRetry(
        current.segments,
        plannedSegments
      );
      const preservedCache = current.segmentResultsCache ?? {};
      const reusableSet = new Set(
        reusedIndices.filter((idx) => Boolean(preservedCache[idx]?.analysis))
      );

      const segmentSummaries: SegmentProgressSummary[] = plannedSegments.map((seg) => {
        if (reusableSet.has(seg.segmentIndex)) {
          const prev = current.segments?.[seg.segmentIndex];
          return {
            segmentIndex: seg.segmentIndex,
            startSec: seg.startSec,
            endSec: seg.endSec,
            status: 'completed',
            framesSent: prev?.framesSent ?? seg.sampleTimestampsSec.length,
            prepMs: prev?.prepMs ?? 0,
            modelMs: prev?.modelMs ?? 0,
          };
        }
        return {
          segmentIndex: seg.segmentIndex,
          startSec: seg.startSec,
          endSec: seg.endSec,
          status: 'pending',
        };
      });

      const segmentResultsMap: Record<number, SegmentAnalysisResult> = {};
      for (const idx of reusableSet) {
        segmentResultsMap[idx] = preservedCache[idx];
      }

      current.segments = segmentSummaries;
      current.segmentResultsCache = segmentResultsMap;
      current.status = 'Fast Scan';
      const initialDone = reusableSet.size;
      current.progress = Math.min(
        75,
        15 + Math.round((initialDone / Math.max(1, plannedSegments.length)) * 60)
      );
      current.stageMessage =
        reusableSet.size > 0
          ? `Resuming Fast Scan (${reusableSet.size}/${plannedSegments.length} segments preserved; retrying ${pendingIndices.length})...`
          : plannedSegments.length === 1
            ? `Fast Scan (${cfg.fastScanModel}): extracting keyframes & analysing clip...`
            : `Fast Scan (${cfg.fastScanModel}): processing ${plannedSegments.length} segments (max ${cfg.maxConcurrency} concurrent)...`;
      current.updatedAt = new Date().toISOString();
      persistJobsSnapshot();

      let totalPrepMs = Date.now() - prepStart;
      let totalFastScanMs = 0;
      let totalFramesAnalyzed = Array.from(reusableSet).reduce(
        (sum, idx) => sum + (segmentSummaries[idx].framesSent ?? 0),
        0
      );

      const pendingSegments = plannedSegments.filter((seg) => !reusableSet.has(seg.segmentIndex));
      const fastScanStartWall = Date.now();

      await runWithBoundedConcurrency(pendingSegments, cfg.maxConcurrency, async (seg) => {
        const liveJob = jobStore.get(jobId);
        if (!liveJob || liveJob.status === 'Cancelled') return;

        segmentSummaries[seg.segmentIndex] = {
          ...segmentSummaries[seg.segmentIndex],
          status: 'processing',
          errorMessage: undefined,
        };
        liveJob.stageMessage =
          plannedSegments.length === 1
            ? `Fast Scan: sampling & analysing frames (${formatSecondsToTimestamp(seg.startSec)}–${formatSecondsToTimestamp(seg.endSec)})...`
            : `Fast Scan: segment ${seg.segmentIndex + 1}/${plannedSegments.length} (${formatSecondsToTimestamp(seg.startSec)}–${formatSecondsToTimestamp(seg.endSec)})...`;
        liveJob.updatedAt = new Date().toISOString();
        persistJobsSnapshot();

        const segPrepT0 = Date.now();
        try {
          const frames = await extractSampledFrames(
            localFile.fullPath,
            seg.sampleTimestampsSec,
            cfg.frameWidthPx,
            cfg.jpegQuality
          );
          const segPrepMs = Date.now() - segPrepT0;
          totalPrepMs += segPrepMs;

          if (frames.length === 0) {
            throw new Error(
              `Could not extract readable video frames for segment ${seg.segmentIndex + 1} (${formatSecondsToTimestamp(seg.startSec)}–${formatSecondsToTimestamp(seg.endSec)}).`
            );
          }

          const segPrompt = buildFastScanSegmentPrompt({
            segmentIndex: seg.segmentIndex,
            segmentsTotal: plannedSegments.length,
            startSec: seg.startSec,
            endSec: seg.endSec,
            totalDurationSec: effectiveDuration,
            frameLabels: frames.map((f) => f.timestampLabel),
            qualityMode,
          });

          const segModelT0 = Date.now();
          const response = await generateContentWithModelFallback(
            ai,
            cfg.fastScanModel,
            {
              contents: buildFrameParts(frames, segPrompt),
              config: {
                responseMimeType: 'application/json',
                responseSchema: GEMINI_VIDEO_RESPONSE_SCHEMA,
                thinkingConfig: {
                  thinkingLevel: toThinkingLevel(cfg.fastScanThinkingLevel),
                },
              },
            },
            {
              retryLabel: `Gemini Fast Scan segment ${seg.segmentIndex + 1}`,
              timeoutMs: GEMINI_SEGMENT_TIMEOUT_MS,
            }
          );
          const segModelMs = Date.now() - segModelT0;

          const segAnalysis = validateAndNormalizeGeminiAnalysis(response.text, {
            durationSec: effectiveDuration,
            modelVersion: cfg.fastScanModel,
          });

          segmentResultsMap[seg.segmentIndex] = {
            segmentIndex: seg.segmentIndex,
            startSec: seg.startSec,
            endSec: seg.endSec,
            analysis: segAnalysis,
          };
          totalFramesAnalyzed += frames.length;
          segmentSummaries[seg.segmentIndex] = {
            segmentIndex: seg.segmentIndex,
            startSec: seg.startSec,
            endSec: seg.endSec,
            status: 'completed',
            framesSent: frames.length,
            prepMs: segPrepMs,
            modelMs: segModelMs,
          };

          structuredLog('INFO', 'gemini_segment_completed', {
            jobId,
            segmentIndex: seg.segmentIndex,
            range: `${seg.startSec}-${seg.endSec}s`,
            framesSent: frames.length,
            prepMs: segPrepMs,
            modelMs: segModelMs,
            eventsFound: segAnalysis.events.length,
          });

          // Progressive result merge so UI sees partial completed results immediately
          const postSegJob = jobStore.get(jobId);
          if (postSegJob && postSegJob.status !== 'Cancelled') {
            const doneCount = segmentSummaries.filter((s) => s.status === 'completed').length;
            postSegJob.progress = Math.min(
              75,
              15 + Math.round((doneCount / Math.max(1, plannedSegments.length)) * 60)
            );
            const partialMerged = mergeSegmentAnalyses(Object.values(segmentResultsMap), {
              totalDurationSec: effectiveDuration,
              modelVersion: cfg.fastScanModel,
            });
            postSegJob.resultPayload = {
              videoMetadata,
              geminiAnalysis: partialMerged,
              detectionsSummary: buildDetectionsSummaryFromGemini(partialMerged),
              tracks: [],
              conflicts: [],
              detections: [],
              trajectories: [],
              events: [],
            };
            postSegJob.analyzedFrames = totalFramesAnalyzed;
            postSegJob.updatedAt = new Date().toISOString();
            persistJobsSnapshot();
          }
        } catch (segErr) {
          const classified = classifyGeminiApiError(segErr);
          const rawReason = segErr instanceof Error ? segErr.message : String(segErr);
          segmentSummaries[seg.segmentIndex] = {
            ...segmentSummaries[seg.segmentIndex],
            status: 'failed',
            prepMs: Date.now() - segPrepT0,
            errorMessage: classified.userMessage,
          };
          structuredLog('ERROR', 'gemini_segment_failed', {
            jobId,
            segmentIndex: seg.segmentIndex,
            range: `${seg.startSec}-${seg.endSec}s`,
            error: rawReason.slice(0, 300),
          });
        }
      });

      totalFastScanMs = Date.now() - fastScanStartWall;

      const afterFastScan = jobStore.get(jobId);
      if (!afterFastScan || afterFastScan.status === 'Cancelled') return;

      const completedSegs = segmentSummaries.filter((s) => s.status === 'completed');
      const failedSegs = segmentSummaries.filter((s) => s.status === 'failed');

      // Never mark Completed if any segment failed — preserve completed segments for targeted retry!
      if (failedSegs.length > 0) {
        const firstErr = failedSegs[0].errorMessage || 'Segment analysis failed.';
        const partialAvailable = completedSegs.length > 0;
        const partialMerged = partialAvailable
          ? mergeSegmentAnalyses(Object.values(segmentResultsMap), {
              totalDurationSec: effectiveDuration,
              modelVersion: cfg.fastScanModel,
              partialWarning: `Partial results shown: ${completedSegs.length}/${plannedSegments.length} segments completed. Click Retry AI Analysis to retry only the ${failedSegs.length} failed segment(s).`,
            })
          : undefined;

        afterFastScan.status = 'Failed';
        afterFastScan.progress = Math.round(
          (completedSegs.length / Math.max(1, plannedSegments.length)) * 100
        );
        afterFastScan.stageMessage = partialAvailable
          ? `${completedSegs.length}/${plannedSegments.length} segments saved; ${failedSegs.length} failed.`
          : 'AI video analysis failed.';
        afterFastScan.errorMessage = partialAvailable
          ? `${completedSegs.length} of ${plannedSegments.length} segments completed and were preserved. ${failedSegs.length} segment(s) failed: ${firstErr} Click Retry AI Analysis to retry only the failed segment(s).`
          : firstErr;
        afterFastScan.processingTimeMs = Date.now() - startedAt;
        afterFastScan.analyzedFrames = totalFramesAnalyzed;
        afterFastScan.timings = {
          preparationMs: totalPrepMs,
          fastScanMs: totalFastScanMs,
          detailedAnalysisMs: 0,
          mergeMs: 0,
          totalMs: Date.now() - startedAt,
          cacheHit: false,
          framesAnalyzed: totalFramesAnalyzed,
          segmentsTotal: plannedSegments.length,
          segmentsCompleted: completedSegs.length,
          segmentsFailed: failedSegs.length,
          detailedMomentsRefined: 0,
        };
        if (partialMerged) {
          afterFastScan.resultPayload = {
            videoMetadata,
            geminiAnalysis: partialMerged,
            detectionsSummary: buildDetectionsSummaryFromGemini(partialMerged),
            tracks: [],
            conflicts: [],
            detections: [],
            trajectories: [],
            events: [],
          };
        }
        afterFastScan.updatedAt = new Date().toISOString();
        persistJobsSnapshot();
        return;
      }

      // Merge all completed Fast Scan segments
      const mergeStart = Date.now();
      const mergedAnalysis = mergeSegmentAnalyses(Object.values(segmentResultsMap), {
        totalDurationSec: effectiveDuration,
        modelVersion: cfg.fastScanModel,
      });

      // Stage B — Selective Detailed Analysis ONLY on flagged high-priority moments
      let detailedAnalysisMs = 0;
      let detailedMomentsRefined = 0;
      const detailedTargets = selectDetailedTargetWindows(
        mergedAnalysis,
        qualityMode,
        effectiveDuration
      );

      if (detailedTargets.length > 0) {
        afterFastScan.status = 'Detailed Analysis';
        afterFastScan.progress = 80;
        afterFastScan.stageMessage = `Detailed Analysis (${cfg.detailedModel}): inspecting ${detailedTargets.length} flagged moment(s)...`;
        afterFastScan.updatedAt = new Date().toISOString();
        persistJobsSnapshot();

        const detailStart = Date.now();
        await runWithBoundedConcurrency(detailedTargets, 2, async (target, idx) => {
          const liveJob = jobStore.get(jobId);
          if (!liveJob || liveJob.status === 'Cancelled') return;
          try {
            const winSpan = Math.max(0.5, target.windowEndSec - target.windowStartSec);
            const count = cfg.detailedFramesPerMoment;
            const sampleTs: number[] = [];
            for (let i = 0; i < count; i++) {
              const frac = count === 1 ? 0.5 : i / (count - 1);
              sampleTs.push(
                Number(
                  Math.min(effectiveDuration, target.windowStartSec + winSpan * frac).toFixed(2)
                )
              );
            }
            const closerFrames = await extractSampledFrames(
              localFile.fullPath,
              sampleTs,
              cfg.detailedFrameWidthPx,
              Math.max(4, cfg.jpegQuality - 1)
            );
            if (closerFrames.length === 0) return;
            totalFramesAnalyzed += closerFrames.length;

            const ev = mergedAnalysis.events[target.eventIndex];
            if (!ev) return;

            const detailPrompt = buildDetailedMomentPrompt({
              windowStartSec: target.windowStartSec,
              windowEndSec: target.windowEndSec,
              initialEvent: ev.event,
              initialReason: ev.reason,
              frameLabels: closerFrames.map((f) => f.timestampLabel),
            });

            const detailRes = await generateContentWithModelFallback(
              ai,
              cfg.detailedModel,
              {
                contents: buildFrameParts(closerFrames, detailPrompt),
                config: {
                  responseMimeType: 'application/json',
                  responseSchema: GEMINI_DETAILED_MOMENT_SCHEMA,
                  thinkingConfig: {
                    thinkingLevel: toThinkingLevel(cfg.detailedThinkingLevel),
                  },
                },
              },
              {
                isDetailed: true,
                retryLabel: `Gemini Detailed Analysis moment ${idx + 1}`,
                timeoutMs: GEMINI_SEGMENT_TIMEOUT_MS,
                maxRetries: 1,
              }
            );

            const parsedDetail = JSON.parse((detailRes.text || '{}').trim()) as {
              refined_event?: string;
              refined_activity?: string;
              refined_risk_level?: string;
              refined_confidence?: string;
              detailed_reason?: string;
              safety_note?: string;
            };

            if (parsedDetail.refined_event && parsedDetail.refined_event.trim().length > 2) {
              ev.event = parsedDetail.refined_event.trim().slice(0, 500);
            }
            if (parsedDetail.refined_activity && parsedDetail.refined_activity.trim().length > 2) {
              ev.activity = parsedDetail.refined_activity.trim().slice(0, 300);
            }
            if (
              parsedDetail.refined_risk_level === 'low' ||
              parsedDetail.refined_risk_level === 'medium' ||
              parsedDetail.refined_risk_level === 'high' ||
              parsedDetail.refined_risk_level === 'critical'
            ) {
              ev.risk_level = parsedDetail.refined_risk_level;
            }
            if (
              parsedDetail.refined_confidence === 'low' ||
              parsedDetail.refined_confidence === 'medium' ||
              parsedDetail.refined_confidence === 'high'
            ) {
              ev.confidence = parsedDetail.refined_confidence;
            }
            if (parsedDetail.detailed_reason && parsedDetail.detailed_reason.trim().length > 3) {
              ev.reason = parsedDetail.detailed_reason.trim().slice(0, 500);
            }
            if (parsedDetail.safety_note && parsedDetail.safety_note.trim().length > 3) {
              const note = parsedDetail.safety_note.trim().slice(0, 400);
              if (
                !mergedAnalysis.safety_observations.some(
                  (s) => s.toLowerCase() === note.toLowerCase()
                )
              ) {
                mergedAnalysis.safety_observations.push(note);
              }
            }
            detailedMomentsRefined++;
          } catch (detailErr) {
            // Preserve Fast Scan results if Stage B refinement fails transiently
            structuredLog('WARN', 'gemini_detailed_moment_skipped', {
              jobId,
              momentIndex: idx,
              error: detailErr instanceof Error ? detailErr.message.slice(0, 180) : 'detail_error',
            });
            afterFastScan.warnings.push(
              `Detailed pass skipped for moment at ${formatSecondsToTimestamp(target.centerSec)}; Fast Scan observation preserved.`
            );
          }
        });
        detailedAnalysisMs = Date.now() - detailStart;
      }

      const finalCheck = jobStore.get(jobId);
      if (!finalCheck || finalCheck.status === 'Cancelled') return;

      finalCheck.status = 'Saving Results';
      finalCheck.progress = 92;
      finalCheck.stageMessage = 'Validating merged timeline and saving structured results...';
      finalCheck.updatedAt = new Date().toISOString();
      persistJobsSnapshot();

      const effectiveModelLabel =
        detailedMomentsRefined > 0
          ? `${cfg.fastScanModel} + ${cfg.detailedModel}`
          : cfg.fastScanModel;
      mergedAnalysis.model_version = effectiveModelLabel;
      mergedAnalysis.analyzed_at = new Date().toISOString();

      const detectionsSummary = buildDetectionsSummaryFromGemini(mergedAnalysis);
      const conflictEvents = mapGeminiAnalysisToConflictEvents(mergedAnalysis, {
        videoId: finalCheck.videoId,
        projectId: finalCheck.projectId,
        locationId: finalCheck.locationId,
        ownerId: finalCheck.ownerId,
        fps: effectiveFps,
        occurredAtIso: finalCheck.occurredAtIso,
        jobId,
      });

      const mergeMs = Math.max(1, Date.now() - mergeStart - detailedAnalysisMs);
      const totalMs = Date.now() - startedAt;

      const timings: ProcessingTimings = {
        preparationMs: totalPrepMs,
        fastScanMs: totalFastScanMs,
        detailedAnalysisMs,
        mergeMs,
        totalMs,
        cacheHit: false,
        framesAnalyzed: totalFramesAnalyzed,
        segmentsTotal: plannedSegments.length,
        segmentsCompleted: completedSegs.length,
        segmentsFailed: 0,
        detailedMomentsRefined,
      };

      // Save to reusable content-hash cache
      analysisCache.set(cacheKey, {
        cacheKey,
        qualityMode,
        modelVersion: effectiveModelLabel,
        videoMetadata,
        geminiAnalysis: mergedAnalysis,
        framesAnalyzed: totalFramesAnalyzed,
        segmentsTotal: plannedSegments.length,
        detailedMomentsRefined,
        cachedAt: mergedAnalysis.analyzed_at,
      });
      persistAnalysisCache();

      finalCheck.progress = 96;
      finalCheck.stageMessage = `Finalizing unified 3D scene and automatic report (${cfg.label} mode)...`;
      finalCheck.engineMode = 'GEMINI_AI';
      finalCheck.modelVersion = effectiveModelLabel;
      finalCheck.analyzedFrames = totalFramesAnalyzed;
      finalCheck.detectedObjectCount = detectionsSummary.total_detections;
      const fallbackCoverage: VideoCoverageSummary = {
        total_duration_sec: effectiveDuration,
        total_frames: Math.round(effectiveDuration * (videoMetadata.fps || 25)),
        analyzed_frames: totalFramesAnalyzed,
        decoded_through_sec: effectiveDuration,
        complete_coverage: completedSegs.length === plannedSegments.length && plannedSegments.length > 0,
        chunks_processed: plannedSegments.length,
        incomplete_reason:
          completedSegs.length < plannedSegments.length
            ? `Analyzed ${completedSegs.length}/${plannedSegments.length} video segments.`
            : null,
      };
      const dbFallbackRow = sqliteDb.getVideoById(finalCheck.videoId);
      const fallbackAiSummary = buildRoadshadowAiVideoSummary({
        video: {
          id: finalCheck.videoId,
          fileName: dbFallbackRow?.file_name ? String(dbFallbackRow.file_name) : `video_${finalCheck.videoId}.mp4`,
          title: dbFallbackRow?.title ? String(dbFallbackRow.title) : `Video ${finalCheck.videoId}`,
          cameraId: dbFallbackRow?.camera_id ? String(dbFallbackRow.camera_id) : 'camera',
          durationSec: effectiveDuration,
          width: videoMetadata.width,
          height: videoMetadata.height,
          fps: videoMetadata.fps,
          status: 'Completed',
          createdAt: dbFallbackRow?.created_at ? String(dbFallbackRow.created_at) : finalCheck.createdAt,
          updatedAt: new Date().toISOString(),
          detectionsSummary,
          tracks: [],
          coverage: fallbackCoverage,
          geminiAnalysis: mergedAnalysis,
        },
        job: {
          createdAt: finalCheck.createdAt,
          updatedAt: new Date().toISOString(),
          status: 'Completed',
          engineMode: 'GEMINI_AI',
          modelVersion: effectiveModelLabel,
        },
        events: conflictEvents,
        coverage: fallbackCoverage,
        geminiAnalysis: mergedAnalysis,
      });

      finalCheck.trackingCount = mergedAnalysis.events.length;
      finalCheck.conflictCount = conflictEvents.length;
      finalCheck.processingTimeMs = totalMs;
      finalCheck.timings = timings;
      finalCheck.resultPayload = {
        videoMetadata,
        geminiAnalysis: mergedAnalysis,
        detectionsSummary,
        tracks: [],
        conflicts: [],
        unusualActivities: [],
        trafficIntervals: [],
        coverage: fallbackCoverage,
        aiSummary: fallbackAiSummary,
        detections: [],
        trajectories: [],
        events: conflictEvents,
      };
      if (
        sqliteDb.getVideoById(finalCheck.videoId) &&
        !hasNewerActiveOrCompletedJobForVideo(finalCheck.videoId, jobId, finalCheck.createdAt)
      ) {
        sqliteDb.updateVideoStatusAndMedia(finalCheck.videoId, {
          status: 'Completed',
          durationSec: effectiveDuration,
          width: videoMetadata.width,
          height: videoMetadata.height,
          fps: videoMetadata.fps,
          errorMessage: null,
        });
        sqliteDb.saveVideoAnalysisAndConflicts({
          videoId: finalCheck.videoId,
          jobId,
          projectId: finalCheck.projectId,
          ownerId: finalCheck.ownerId,
          modelVersion: effectiveModelLabel,
          engineMode: 'GEMINI_AI',
          detectionsSummary,
          tracks: [],
          detections: [],
          trajectories: [],
          unusualActivities: [],
          trafficIntervals: [],
          coverage: fallbackCoverage,
          aiSummary: fallbackAiSummary,
          geminiAnalysis: mergedAnalysis,
          events: conflictEvents as unknown as Array<Record<string, unknown>>,
        });
      }
      finalCheck.updatedAt = new Date().toISOString();
      await finalizeUnifiedPipelineArtifacts(finalCheck);
      finalCheck.status = 'Completed';
      finalCheck.progress = 100;
      finalCheck.stageMessage = `Completed (${cfg.label} mode · ${(totalMs / 1000).toFixed(1)}s · ${totalFramesAnalyzed} keyframes).`;
      finalCheck.updatedAt = new Date().toISOString();
      persistJobsSnapshot(jobId);

      structuredLog('INFO', 'processing_job_completed', {
        jobId,
        qualityMode,
        modelVersion: effectiveModelLabel,
        durationSec: effectiveDuration,
        timings,
        detectedObjects: finalCheck.detectedObjectCount,
        timelineEvents: mergedAnalysis.events.length,
        safetyConflictEvents: conflictEvents.length,
      });
    } catch (err) {
      const target = jobStore.get(jobId);
      if (!target || target.status === 'Cancelled') return;
      const classified = classifyGeminiApiError(err);
      target.status = 'Failed';
      target.progress = 0;
      target.stageMessage = 'AI video analysis failed.';
      target.processingTimeMs = Date.now() - startedAt;
      target.errorMessage = classified.userMessage;
      target.updatedAt = new Date().toISOString();
      persistJobsSnapshot(jobId);
      if (sqliteDb.getVideoById(target.videoId)) {
        sqliteDb.updateVideoStatusAndMedia(target.videoId, {
          status: 'Failed',
          errorMessage: target.errorMessage,
        });
      }
      recordSystemError(`AI Job ${jobId}: ${target.errorMessage}`);
      structuredLog('ERROR', 'processing_job_failed', {
        jobId,
        videoId: target.videoId,
        error: err instanceof Error ? err.message.slice(0, 300) : 'gemini_analysis_failed',
      });
    }
  })();
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '6mb' }));

  // Clean up any leftover temporary staging files from prior interrupted uploads
  await storageProvider.cleanupTemporaryFiles();
  backupManager.startScheduledBackups();

  // Recover any unfinished SQLite jobs from unexpected shutdown and resume sequential queue
  const recoveredRows = sqliteDb.recoverInterruptedJobs();
  for (const r of recoveredRows) {
    const recoveredId = String(r.id);
    const existing = jobStore.get(recoveredId);
    const recoveredJob: ServerJob = existing
      ? {
          ...existing,
          status: 'Queued',
          progress: 5,
          stageMessage: 'Recovered after unexpected restart; waiting in queue...',
          updatedAt: new Date().toISOString(),
        }
      : {
          id: recoveredId,
          videoId: String(r.video_id),
          projectId: String(r.project_id),
          locationId: String(r.location_id || ''),
          ownerId: String(r.owner_id),
          fileUrl: String(r.file_url),
          durationSec: Number(r.duration_sec || 0),
          occurredAtIso: r.occurred_at_iso ? String(r.occurred_at_iso) : new Date().toISOString(),
          analysisMode: 'REAL',
          analysisQuality: normalizeQualityMode(r.analysis_quality),
          engineMode: (String(r.engine_mode) === 'GEMINI_AI' ? 'GEMINI_AI' : 'CV_SERVICE') as
            | 'CV_SERVICE'
            | 'GEMINI_AI',
          modelVersion: String(r.model_version || 'YOLOv8 + ByteTrack'),
          includeGeminiSummary: Boolean(r.include_gemini_summary),
          status: 'Queued',
          progress: 5,
          stageMessage: 'Recovered after unexpected restart; waiting in queue...',
          analyzedFrames: Number(r.analyzed_frames || 0),
          processingTimeMs: Number(r.processing_time_ms || 0),
          detectedObjectCount: Number(r.detected_object_count || 0),
          trackingCount: Number(r.tracking_count || 0),
          conflictCount: Number(r.conflict_count || 0),
          warnings: [],
          createdAt: String(r.created_at),
          updatedAt: new Date().toISOString(),
        };
    jobStore.set(recoveredId, recoveredJob);
    dispatchJobAsync(recoveredId);
  }

  // Security HTTP headers + Strict CORS origin validation (same-origin, local dev, ALLOWED_ORIGINS, APP_URL, active Quick Tunnel)
  app.use(async (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    if (process.env.NODE_ENV === 'production' && (req.secure || req.headers['x-forwarded-proto'] === 'https')) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }

    const origin = req.headers.origin;
    if (origin) {
      const tunnelState = await tunnelManager.getStatus();
      const allowedOrigins = new Set<string>([
        `http://localhost:${PORT}`,
        `http://127.0.0.1:${PORT}`,
      ]);
      const hostHeader = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';
      if (hostHeader) {
        allowedOrigins.add(`https://${hostHeader}`);
        allowedOrigins.add(`http://${hostHeader}`);
      }
      if (tunnelState.publicUrl) {
        allowedOrigins.add(tunnelState.publicUrl);
      }
      if (process.env.APP_URL && /^https?:\/\//i.test(process.env.APP_URL)) {
        allowedOrigins.add(process.env.APP_URL.replace(/\/$/, ''));
      }
      if (process.env.ALLOWED_ORIGINS) {
        for (const item of process.env.ALLOWED_ORIGINS.split(',')) {
          const trimmed = item.trim().replace(/\/$/, '');
          if (/^https?:\/\//i.test(trimmed)) allowedOrigins.add(trimmed);
        }
      }
      if (allowedOrigins.has(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type, Authorization, X-Roadshadow-Demo-Mode, X-Roadshadow-Demo-Role'
        );
      }
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    if (req.path.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
      structuredLog('INFO', 'api_request', { method: req.method, path: req.path });
    }
    next();
  });

  // Block accidental HTTP exposure of database or internal backup files
  app.use((req, res, next) => {
    if (/\.(db|sqlite|db-wal|db-shm)$/i.test(req.path)) {
      res.status(403).json({ error: 'Direct access to database files is forbidden.' });
      return;
    }
    next();
  });

  app.use(
    createWorkspaceRouter({
      runtimeModes,
      storageProvider,
      sqliteDb,
      backupManager,
      tunnelManager,
      requireAuth: requireAuth as any,
      requireAuthOrMediaToken: requireAuthOrMediaToken as any,
      createMediaToken,
      getQueueSummary,
      probeCvWorkerHealth: async (force?: boolean) =>
        (await probeCvWorkerHealth(force)) as unknown as Record<string, unknown>,
      getFfmpegExecutable: () => resolveFfmpegExecutable(),
      recordSystemError,
      getRecentSystemErrors: () => [...recentSystemErrors],
    })
  );

  app.use(
    createPhase6Router({
      sqliteDb,
      storageProvider,
      requireAuth: requireAuth as any,
      getQueueSummary,
      probeCvWorkerHealth: async (force?: boolean) =>
        (await probeCvWorkerHealth(force)) as unknown as Record<string, unknown>,
      getRecentSystemErrors: () => [...recentSystemErrors],
      isBlockedHost,
    })
  );

  // --- Multer Video Upload Configuration (writes safely into ROADSHADOW_DATA/videos/temporary first) ---
  const ALLOWED_MIMES = new Set([
    'video/mp4',
    'video/quicktime',
    'video/webm',
    'video/x-msvideo',
    'video/avi',
    'video/msvideo',
    'application/octet-stream',
  ]);
  const ALLOWED_EXTS = new Set(['.mp4', '.mov', '.webm', '.avi']);

  const storage = multer.diskStorage({
    destination: (_req, _file, cb) => {
      const tempDir = storageProvider.getDirs().videosTemporary;
      fs.mkdirSync(tempDir, { recursive: true });
      cb(null, tempDir);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ALLOWED_EXTS.has(ext) ? ext : '.mp4';
      const uniqueName = `tmp_${Date.now()}_${crypto.randomBytes(8).toString('hex')}${safeExt}`;
      cb(null, uniqueName);
    },
  });

  const upload = multer({
    storage,
    limits: { fileSize: MAX_UPLOAD_BYTES },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      if (!ALLOWED_EXTS.has(ext) || (file.mimetype && !ALLOWED_MIMES.has(file.mimetype))) {
        cb(new Error('Unsupported video format. Permitted formats: MP4, MOV, WebM, AVI.'));
        return;
      }
      cb(null, true);
    },
  });

  // --- System, CV Worker & Gemini AI Video Engine Health Check ---
  app.get('/api/health', async (req, res) => {
    const force = req.query.refresh === '1';
    const [cvHealth, aiHealth] = await Promise.all([
      probeCvWorkerHealth(force),
      probeGeminiVideoHealth(force),
    ]);
    const sumoConfigured = Boolean(resolveConfiguredWorkerUrl(process.env.SUMO_SERVICE_URL));
    const geminiConfigured = Boolean(
      process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY'
    );
    const primaryAdapter = cvHealth.externalWorkerConfigured ? cvHealth : aiHealth;
    res.json({
      status: 'ok',
      service: 'ROADSHADOW 2.0 API',
      maxUploadMb: MAX_UPLOAD_MB,
      cvAdapter: primaryAdapter,
      cvWorker: cvHealth,
      aiVideoEngine: aiHealth,
      sumoAdapter: {
        configured: sumoConfigured,
      },
      geminiConfigured,
    });
  });

  // --- Playable ffmpeg-Generated Sample Clip for Demo Mode Testing ---
  app.get('/api/demo/sample-clip', async (_req, res) => {
    const samplePath = await ensureDemoSampleClip();
    if (!samplePath) {
      res.status(503).json({ error: 'Sample clip generator unavailable on server.' });
      return;
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', 'inline; filename="roadshadow-demo-sample.mp4"');
    res.sendFile(samplePath);
  });

  // --- Video Upload Endpoint with Disk Space Check, Staging, ffprobe Validation, SHA-256 & Permanent Save ---
  app.post(
    '/api/uploads/video',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    async (req, res, next) => {
      const declaredLen = Number(req.headers['content-length'] || 0);
      const check = await storageProvider.hasSufficientSpace(Math.max(declaredLen, 50 * 1024 * 1024));
      if (!check.ok) {
        res.status(507).json({ error: check.reason || 'Insufficient local disk space for upload.' });
        return;
      }
      next();
    },
    upload.single('video'),
    async (req, res) => {
      if (!req.file) {
        res.status(400).json({ error: 'No valid video file provided.' });
        return;
      }
      const uploadHistoryId = `upl_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const caller = req.authContext!;
      if (req.file.size === 0) {
        await fs.promises.unlink(req.file.path).catch(() => {});
        sqliteDb.logUploadHistory({
          id: uploadHistoryId,
          ownerId: caller.uid,
          originalFilename: req.file.originalname,
          fileSizeBytes: 0,
          status: 'Failed',
          storageRoot: storageProvider.getRootDir(),
          errorMessage: 'Uploaded video file is empty.',
        });
        res.status(400).json({ error: 'Uploaded video file is empty.' });
        return;
      }

      const spaceAfter = await storageProvider.hasSufficientSpace(req.file.size);
      if (!spaceAfter.ok) {
        await fs.promises.unlink(req.file.path).catch(() => {});
        res.status(507).json({ error: spaceAfter.reason || 'Insufficient local disk space after upload.' });
        return;
      }

      const preVideoId = `vid_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
      let promoted: { storedFilename: string; originalPath: string; sha256: string; sizeBytes: number };
      try {
        // First validate readable video stream via ffmpeg/ffprobe in staging
        const probePre = await probeAndThumbnailVideo(req.file.path, `${preVideoId}_thumb.mp4`);
        if (!probePre.valid) {
          await fs.promises.unlink(req.file.path).catch(() => {});
          sqliteDb.logUploadHistory({
            id: uploadHistoryId,
            ownerId: caller.uid,
            originalFilename: req.file.originalname,
            fileSizeBytes: req.file.size,
            status: 'Failed',
            storageRoot: storageProvider.getRootDir(),
            errorMessage: probePre.error || 'Corrupted or unreadable video stream.',
          });
          res.status(400).json({
            error: probePre.error || 'Uploaded video file is corrupted or unreadable.',
          });
          return;
        }

        // Promote atomically to permanent ROADSHADOW_DATA/videos/originals/
        promoted = await storageProvider.promoteTempVideoToOriginal(
          req.file.path,
          preVideoId,
          req.file.originalname
        );

        const duplicateOf = !caller.isDemoSession
          ? sqliteDb.findDuplicateBySha256(caller.uid, promoted.sha256)
          : null;

        fileOwnerMap.set(promoted.storedFilename, caller.uid);
        persistFileOwners();
        sqliteDb.logUploadHistory({
          id: uploadHistoryId,
          ownerId: caller.uid,
          originalFilename: req.file.originalname,
          storedFilename: promoted.storedFilename,
          fileSizeBytes: promoted.sizeBytes,
          sha256: promoted.sha256,
          status: 'Completed',
          storageRoot: storageProvider.getRootDir(),
        });

        structuredLog('INFO', 'video_uploaded', {
          fileName: promoted.storedFilename,
          storagePath: promoted.originalPath,
          sha256: promoted.sha256,
          ownerId: caller.uid,
          sizeBytes: promoted.sizeBytes,
          durationSec: probePre.durationSec,
          resolution: `${probePre.width}x${probePre.height}`,
        });

        res.status(201).json({
          suggestedVideoId: preVideoId,
          fileName: promoted.storedFilename,
          storedFileName: promoted.storedFilename,
          storagePath: promoted.originalPath,
          sha256: promoted.sha256,
          duplicateOf,
          originalName: req.file.originalname,
          mimeType: req.file.mimetype,
          fileSizeBytes: promoted.sizeBytes,
          fileUrl: `/api/uploads/files/${encodeURIComponent(promoted.storedFilename)}`,
          posterUrl: probePre.posterUrl,
          durationSec: probePre.durationSec,
          width: probePre.width,
          height: probePre.height,
          fps: probePre.fps,
        });
      } catch (uploadErr) {
        await fs.promises.unlink(req.file.path).catch(() => {});
        const msg = uploadErr instanceof Error ? uploadErr.message : 'Unable to save video cleanly.';
        recordSystemError(msg);
        res.status(500).json({ error: msg });
      }
    }
  );

  // Serve original uploaded videos safely (authenticated + ownership verified + path confined)
  app.get('/api/uploads/files/:fileName', requireAuthOrMediaToken, (req, res) => {
    const rawName = String(req.params.fileName || '');
    if (
      rawName.includes('..') ||
      rawName.includes('/') ||
      rawName.includes('\\') ||
      !/^[a-zA-Z0-9._\-]+\.(mp4|mov|webm|avi)$/i.test(rawName)
    ) {
      res.status(400).json({ error: 'Invalid file identifier.' });
      return;
    }
    const safeName = path.basename(rawName);
    const caller = req.authContext!;
    const dbVid = sqliteDb.getVideoByStoredFilename(safeName);
    const owner = fileOwnerMap.get(safeName) || (dbVid ? String(dbVid.owner_id) : undefined);
    if (owner && owner !== caller.uid && !caller.isAdmin) {
      res.status(403).json({ error: 'Access denied to this video file.' });
      return;
    }
    const resolved = storageProvider.resolveOriginalVideo(safeName);
    if (!resolved) {
      res.status(404).json({ error: 'Uploaded video file not found.' });
      return;
    }
    res.sendFile(resolved);
  });

  // Serve extracted JPEG thumbnails safely (authenticated + owner verified when associated with a video)
  app.get('/api/uploads/thumbnails/:fileName', requireAuthOrMediaToken, (req, res) => {
    const rawName = String(req.params.fileName || '');
    if (
      rawName.includes('..') ||
      rawName.includes('/') ||
      rawName.includes('\\') ||
      !/^[a-zA-Z0-9._\-]+\.jpg$/i.test(rawName)
    ) {
      res.status(400).json({ error: 'Invalid thumbnail identifier.' });
      return;
    }
    const safeName = path.basename(rawName);
    const caller = req.authContext!;
    const vidGuess = safeName
      .replace(/^thumb_/, '')
      .replace(/_thumb\.jpg$/i, '')
      .replace(/\.jpg$/i, '');
    const dbVid = sqliteDb.getVideoById(vidGuess) || sqliteDb.getVideoByPosterFileName(safeName);
    const matchedOwner = dbVid ? String(dbVid.owner_id) : undefined;
    if (matchedOwner && matchedOwner !== caller.uid && !caller.isAdmin) {
      res.status(403).json({ error: 'Access denied to this video thumbnail.' });
      return;
    }
    const resolved = storageProvider.resolveScreenshotOrThumbnail(safeName);
    if (!resolved) {
      res.status(404).json({ error: 'Thumbnail not found.' });
      return;
    }
    res.sendFile(resolved);
  });

  // Serve CV worker annotated MP4 videos safely (authenticated + ownership verified)
  app.get('/api/uploads/annotated/:fileName', requireAuthOrMediaToken, (req, res) => {
    const rawName = String(req.params.fileName || '');
    if (
      rawName.includes('..') ||
      rawName.includes('/') ||
      rawName.includes('\\') ||
      !/^ann_[a-zA-Z0-9_.\-]+\.mp4$/i.test(rawName)
    ) {
      res.status(400).json({ error: 'Invalid annotated video identifier.' });
      return;
    }
    const safeName = path.basename(rawName);
    const caller = req.authContext!;
    const vidIdGuess = safeName.replace(/^ann_/, '').replace(/\.mp4$/i, '');
    const dbVid = sqliteDb.getVideoById(vidIdGuess);
    if (dbVid && String(dbVid.owner_id) !== caller.uid && !caller.isAdmin) {
      res.status(403).json({ error: 'Access denied to this annotated video.' });
      return;
    }
    const resolved = storageProvider.resolveProcessedVideo(safeName);
    if (!resolved) {
      res.status(404).json({ error: 'Annotated video not found.' });
      return;
    }
    res.setHeader('Content-Type', 'video/mp4');
    res.sendFile(resolved);
  });

  // Retrieve full disk-persisted CV analysis payload (prevents Firestore 1MB limit loss)
  app.get('/api/analyses/:videoId', requireAuth(), async (req, res) => {
    const safeId = path.basename(req.params.videoId).replace(/[^a-zA-Z0-9_-]/g, '_');
    const resolved = path.resolve(ANALYSES_DIR, `${safeId}.json`);
    if (!resolved.startsWith(ANALYSES_DIR + path.sep) || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Full stored analysis payload not found.' });
      return;
    }
    try {
      const parsed = JSON.parse(await fs.promises.readFile(resolved, 'utf8')) as {
        ownerId?: string;
      };
      const caller = req.authContext!;
      if (parsed.ownerId && parsed.ownerId !== caller.uid && !caller.isAdmin) {
        res.status(403).json({ error: 'Access denied to this video analysis.' });
        return;
      }
      res.json(parsed);
    } catch {
      res.status(500).json({ error: 'Unable to read persisted analysis payload.' });
    }
  });

  // Phase 2: Road Damage & Defect Inspection API
  app.get('/api/road-damage', requireAuth(), (req, res) => {
    const caller = req.authContext!;
    const videoId = typeof req.query.videoId === 'string' ? req.query.videoId : undefined;
    const defects = sqliteDb.listRoadDefectsForUser(caller.uid, caller.isAdmin, videoId);
    const workspace = sqliteDb.getWorkspaceSnapshot(caller.uid, caller.isAdmin);
    const summaries = (workspace.videos as Array<Record<string, unknown>>)
      .filter((v) => (!videoId || v.id === videoId) && v.roadDamage)
      .map((v) => ({ videoId: v.id, title: v.title, roadDamage: v.roadDamage }));
    res.json({ defects, summaries });
  });

  app.patch('/api/road-damage/:defectId/inspect', requireAuth(['ADMINISTRATOR', 'ANALYST']), (req, res) => {
    const caller = req.authContext!;
    const body = req.body as { verificationStatus?: string; severity?: string; analystNotes?: string };
    const status = String(body?.verificationStatus || '').trim();
    if (!status) {
      res.status(400).json({ error: 'verificationStatus is required.' });
      return;
    }
    try {
      const ok = sqliteDb.inspectRoadDefect(req.params.defectId, caller.uid, caller.isAdmin, {
        verificationStatus: status,
        severity: body?.severity,
        analystNotes: body?.analystNotes,
        reviewedBy: caller.email || caller.uid,
      });
      if (!ok) {
        res.status(404).json({ error: 'Road defect record not found.' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(err instanceof Error && err.message === 'FORBIDDEN' ? 403 : 500).json({
        error: err instanceof Error ? err.message : 'Unable to update road defect inspection status.',
      });
    }
  });

  // Phase 3: Traffic Intelligence Analytics API
  app.get('/api/traffic-intelligence', requireAuth(), (req, res) => {
    const caller = req.authContext!;
    const videoId = typeof req.query.videoId === 'string' ? req.query.videoId : undefined;
    const records = sqliteDb.listTrafficAnalyticsForUser(caller.uid, caller.isAdmin, videoId);
    res.json({ records });
  });

  // Phase 4: Explainable Road Risk Intelligence API (EXPERIMENTAL heuristic model)
  app.get('/api/risk-intelligence', requireAuth(), (req, res) => {
    const caller = req.authContext!;
    const stored = sqliteDb.listRiskAssessmentsForUser(caller.uid, caller.isAdmin);
    const ws = sqliteDb.getWorkspaceSnapshot(caller.uid, caller.isAdmin);
    const allDefs = sqliteDb.listRoadDefectsForUser(caller.uid, caller.isAdmin) as unknown as RoadDefectRecord[];
    const allTi = sqliteDb.listTrafficAnalyticsForUser(caller.uid, caller.isAdmin) as unknown as TrafficIntelligenceRecord[];
    const tiByVid: Record<string, TrafficIntelligenceRecord> = {};
    for (const r of allTi) {
      tiByVid[r.videoId] = r;
    }
    const locs = ws.locations as unknown as Array<{
      id: string;
      name: string;
      projectId: string;
      latitude: number;
      longitude: number;
      address?: string;
      city?: string;
      state?: string;
      country?: string;
      locationType?: string;
      description?: string;
      ownerId?: string;
      createdAt?: string;
      updatedAt?: string;
    }>;
    const locationRisks = locs.map((loc) =>
      computeRoadRiskAssessment({
        scopeType: 'location',
        scopeId: loc.id,
        scopeName: loc.name,
        projectId: loc.projectId,
        locationId: loc.id,
        videos: (ws.videos as unknown as Parameters<typeof computeRoadRiskAssessment>[0]['videos']).filter(
          (v) => v.locationId === loc.id
        ),
        events: (ws.conflictEvents as unknown as ConflictEvent[]).filter((e) => e.locationId === loc.id),
        defects: allDefs.filter((d) => d.locationId === loc.id),
        trafficRecords: tiByVid,
        location: loc as unknown as Parameters<typeof computeRoadRiskAssessment>[0]['location'],
      })
    );
    res.json({ videoAssessments: stored, locationAssessments: locationRisks });
  });

  // Validate 4+ point camera ground-plane calibration via Python CV worker
  app.post('/api/calibration/validate', requireAuth(), async (req, res) => {
    const cvUrl = resolveConfiguredWorkerUrl(process.env.CV_SERVICE_URL);
    if (!cvUrl) {
      res.status(503).json({
        error: 'Python CV worker (CV_SERVICE_URL) is not configured for homography calibration.',
      });
      return;
    }
    try {
      const upstream = await fetch(`${cvUrl}/calibrate/validate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...getCvWorkerHeaders(),
        },
        body: JSON.stringify(req.body || {}),
        signal: AbortSignal.timeout(8000),
      });
      const body = await upstream.json();
      if (!upstream.ok) {
        res.status(upstream.status).json(body);
        return;
      }
      res.json(body);
    } catch {
      res.status(502).json({ error: 'Unable to reach Python CV worker to validate calibration.' });
    }
  });

  // Delete an uploaded video file (authorized to owner or admin, strictly requires confirmation)
  app.delete(
    '/api/uploads/files/:fileName',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req, res) => {
      const safeName = path.basename(req.params.fileName);
      if (!/^[a-zA-Z0-9._\-]+\.(mp4|mov|webm|avi)$/i.test(safeName)) {
        res.status(400).json({ error: 'Invalid file identifier.' });
        return;
      }
      const owner = fileOwnerMap.get(safeName);
      const caller = req.authContext!;
      if (owner && owner !== caller.uid && !caller.isAdmin) {
        res.status(403).json({ error: 'You do not have permission to delete this video file.' });
        return;
      }
      const resolved = storageProvider.resolveOriginalVideo(safeName);
      if (resolved && fs.existsSync(resolved)) {
        fs.unlinkSync(resolved);
      }
      const thumbPath = storageProvider.resolveScreenshotOrThumbnail(`${path.parse(safeName).name}.jpg`);
      if (thumbPath && fs.existsSync(thumbPath)) {
        fs.unlinkSync(thumbPath);
      }
      fileOwnerMap.delete(safeName);
      persistFileOwners();
      res.json({ deleted: true, fileName: safeName });
    }
  );

  // --- Asynchronous Processing Jobs (YOLOv8+ByteTrack CV Worker & Gemini AI) ---
  const createJobSchema = z.object({
    videoId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_\-]+$/),
    projectId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_\-]+$/),
    locationId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_\-]+$/),
    fileUrl: z.string().min(1).max(512),
    durationSec: z.number().min(0).max(86400).default(0),
    occurredAtIso: z.string().max(64).optional(),
    analysisQuality: z.enum(['fast', 'balanced', 'detailed']).optional(),
    engineMode: z.enum(['CV_SERVICE', 'GEMINI_AI']).optional(),
    cvConfig: z
      .object({
        confThreshold: z.number().min(0.05).max(0.95).optional(),
        iouThreshold: z.number().min(0.1).max(0.95).optional(),
        minTrackLength: z.number().int().min(2).max(120).optional(),
        sampleStride: z.number().int().min(1).max(10).optional(),
        targetWidth: z.number().int().min(320).max(3840).optional(),
        drawTrajectories: z.boolean().optional(),
      })
      .optional(),
    calibration: z
      .object({
        mode: z.enum(['uncalibrated', 'calibrated']),
        normalized_image_coords: z.boolean().optional(),
        point_pairs: z
          .array(
            z.object({
              image_xy: z.tuple([z.number(), z.number()]),
              world_xy_m: z.tuple([z.number(), z.number()]),
            })
          )
          .max(24)
          .default([]),
        notes: z.string().max(400).optional(),
      })
      .optional(),
    includeGeminiSummary: z.boolean().optional(),
    forceRefresh: z.boolean().optional(),
  });

  app.post(
    '/api/processing/jobs',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    async (req, res) => {
      const parsed = createJobSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: 'Invalid processing job payload.',
          details: parsed.error.flatten(),
        });
        return;
      }

      const data = parsed.data;
      const localFile = resolveUploadedFilePath(data.fileUrl);
      if (!localFile) {
        res.status(400).json({
          error: 'Job must reference a valid uploaded video file stored on the server.',
        });
        return;
      }

      const caller = req.authContext!;
      const fileOwner = fileOwnerMap.get(localFile.fileName);
      if (fileOwner && fileOwner !== caller.uid && !caller.isAdmin) {
        res.status(403).json({
          error: 'You do not have permission to process another user’s uploaded video.',
        });
        return;
      }

      // Prevent duplicate concurrent analysis jobs for the same video
      const existingActive = findActiveJobForVideo(data.videoId);
      if (existingActive) {
        res.status(409).json({
          error: 'An analysis job is already running for this video.',
          activeJobId: existingActive.id,
          job: existingActive,
        });
        return;
      }

      // Per-user rate limit protecting backend compute & API quota
      const rl = checkAnalysisRateLimit(caller.uid);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        res.status(429).json({
          error: `Too many video analysis requests. Please wait ${rl.retryAfterSec}s before starting another job.`,
        });
        return;
      }

      const jobId = `job_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
      const nowIso = new Date().toISOString();
      const cvConfigured = Boolean(resolveConfiguredWorkerUrl(process.env.CV_SERVICE_URL));
      const geminiConfigured = Boolean(getGeminiClient());
      const analysisQuality = normalizeQualityMode(data.analysisQuality);
      const selectedEngine: 'CV_SERVICE' | 'GEMINI_AI' =
        data.engineMode ?? (cvConfigured ? 'CV_SERVICE' : 'GEMINI_AI');

      const job: ServerJob = {
        id: jobId,
        videoId: data.videoId,
        projectId: data.projectId,
        locationId: data.locationId,
        ownerId: caller.uid,
        fileUrl: data.fileUrl,
        durationSec: data.durationSec,
        occurredAtIso: data.occurredAtIso || nowIso,
        analysisMode: 'REAL',
        analysisQuality,
        cvConfig: data.cvConfig
          ? {
              confThreshold: data.cvConfig.confThreshold ?? 0.3,
              iouThreshold: data.cvConfig.iouThreshold ?? 0.45,
              minTrackLength: data.cvConfig.minTrackLength ?? 10,
              sampleStride: data.cvConfig.sampleStride ?? 1,
              targetWidth: data.cvConfig.targetWidth ?? 1280,
              drawTrajectories: data.cvConfig.drawTrajectories ?? true,
              calibration: data.calibration,
            }
          : undefined,
        calibration: data.calibration,
        includeGeminiSummary: data.includeGeminiSummary ?? true,
        forceRefresh: Boolean(data.forceRefresh),
        status: 'Queued',
        progress: 5,
        stageMessage:
          selectedEngine === 'CV_SERVICE'
            ? 'Queued for YOLOv8 + ByteTrack CV analysis...'
            : `Queued for ${QUALITY_MODE_CONFIGS[analysisQuality].label} Gemini AI analysis...`,
        engineMode: selectedEngine,
        modelVersion:
          selectedEngine === 'CV_SERVICE'
            ? 'YOLOv8 + ByteTrack'
            : geminiConfigured
              ? GEMINI_FAST_SCAN_MODEL
              : 'Gemini API Not Configured',
        analyzedFrames: 0,
        processingTimeMs: 0,
        detectedObjectCount: 0,
        trackingCount: 0,
        conflictCount: 0,
        warnings: [],
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      jobStore.set(jobId, job);
      persistJobsSnapshot();
      dispatchJobAsync(jobId);

      res.status(202).json({ job });
    }
  );

  // List processing jobs scoped strictly to caller ownership (admins see all)
  app.get('/api/processing/jobs', requireAuth(), (req, res) => {
    const caller = req.authContext!;
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId : null;
    const jobs = Array.from(jobStore.values())
      .filter((j) => (caller.isAdmin ? true : j.ownerId === caller.uid))
      .filter((j) => (!projectId || projectId === 'ALL' ? true : j.projectId === projectId))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 40)
      .map(({ resultPayload: _omit, segmentResultsCache: _omitSegs, ...summary }) => summary);
    res.json({ jobs });
  });

  app.get('/api/processing/jobs/:jobId', requireAuth(), (req, res) => {
    const job = jobStore.get(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Processing job not found.' });
      return;
    }
    const caller = req.authContext!;
    if (!caller.isAdmin && job.ownerId !== caller.uid) {
      res.status(403).json({ error: 'Access denied to this processing job.' });
      return;
    }
    const { segmentResultsCache: _omitSegs, ...publicJob } = job;
    const liveModuleStatuses =
      publicJob.moduleStatuses && publicJob.moduleStatuses.length > 0 && publicJob.status === 'Completed'
        ? publicJob.moduleStatuses
        : derivePipelineModuleStatuses({
            workflowStatus: publicJob.status,
            job: publicJob as unknown as import('./src/types/roadshadow').ProcessingJob,
            calibrated: Boolean(
              publicJob.resultPayload?.calibration?.valid &&
                publicJob.resultPayload?.calibration?.mode === 'calibrated'
            ),
            hasAnnotatedVideo: Boolean(publicJob.resultPayload?.annotatedVideoUrl),
            has3DScene: Boolean(publicJob.autoSceneId),
            hasAutoReport: Boolean(publicJob.autoReportId),
          });
    res.json({ job: { ...publicJob, moduleStatuses: liveModuleStatuses } });
  });

  app.post(
    '/api/processing/jobs/:jobId/cancel',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req, res) => {
      const job = jobStore.get(req.params.jobId);
      if (!job) {
        res.status(404).json({ error: 'Processing job not found.' });
        return;
      }
      const caller = req.authContext!;
      if (!caller.isAdmin && job.ownerId !== caller.uid) {
        res.status(403).json({ error: 'Access denied to cancel this processing job.' });
        return;
      }
      if (job.status === 'Completed' || job.status === 'Failed') {
        res.status(409).json({ error: `Cannot cancel a job already in ${job.status} state.` });
        return;
      }
      job.status = 'Cancelled';
      job.stageMessage = 'Analysis cancelled by user.';
      job.updatedAt = new Date().toISOString();
      persistJobsSnapshot();
      const { segmentResultsCache: _omitSegs, ...publicJob } = job;
      res.json({ job: publicJob });
    }
  );

  // Retry a Failed, Cancelled, or Completed processing job without re-uploading the video.
  // Automatically preserves any completed segments and retries only failed segments!
  app.post(
    '/api/processing/jobs/:jobId/retry',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    (req, res) => {
      const job = jobStore.get(req.params.jobId);
      if (!job) {
        res.status(404).json({ error: 'Processing job not found.' });
        return;
      }
      const caller = req.authContext!;
      if (!caller.isAdmin && job.ownerId !== caller.uid) {
        res.status(403).json({ error: 'Access denied to retry this processing job.' });
        return;
      }
      if (ACTIVE_JOB_STATUSES.has(job.status)) {
        res.status(409).json({ error: 'Analysis job is already running.' });
        return;
      }
      const otherActive = findActiveJobForVideo(job.videoId);
      if (otherActive && otherActive.id !== job.id) {
        res.status(409).json({
          error: 'Another AI analysis job is already running for this video.',
          activeJobId: otherActive.id,
        });
        return;
      }
      if (!resolveUploadedFilePath(job.fileUrl)) {
        res.status(404).json({
          error: 'Original uploaded video file is no longer on server storage. Please upload the video again.',
        });
        return;
      }
      const rl = checkAnalysisRateLimit(caller.uid);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        res.status(429).json({
          error: `Too many retry requests. Please wait ${rl.retryAfterSec}s before retrying.`,
        });
        return;
      }

      const requestedQuality =
        req.body && typeof req.body === 'object' && 'analysisQuality' in req.body
          ? normalizeQualityMode((req.body as { analysisQuality?: unknown }).analysisQuality)
          : job.analysisQuality || 'balanced';
      const isQualityChange = requestedQuality !== job.analysisQuality;
      const wasCompleted = job.status === 'Completed';
      const hasFailedSegments = Boolean(job.segments?.some((s) => s.status === 'failed'));

      // If user explicitly re-runs a Completed job or switches quality mode, clear segment cache & force fresh pass
      if (wasCompleted || isQualityChange) {
        job.segments = undefined;
        job.segmentResultsCache = undefined;
        job.resultPayload = undefined;
        job.forceRefresh = true;
      } else {
        // Keep completed segments intact so only failed segments are retried!
        job.forceRefresh = Boolean(
          req.body && typeof req.body === 'object' && (req.body as { forceRefresh?: boolean }).forceRefresh
        );
      }

      const requestedEngine =
        req.body &&
        typeof req.body === 'object' &&
        ((req.body as { engineMode?: unknown }).engineMode === 'CV_SERVICE' ||
          (req.body as { engineMode?: unknown }).engineMode === 'GEMINI_AI')
          ? ((req.body as { engineMode: 'CV_SERVICE' | 'GEMINI_AI' }).engineMode)
          : job.engineMode === 'CV_SERVICE' || job.engineMode === 'GEMINI_AI'
            ? job.engineMode
            : resolveConfiguredWorkerUrl(process.env.CV_SERVICE_URL)
              ? 'CV_SERVICE'
              : 'GEMINI_AI';

      job.analysisQuality = requestedQuality;
      job.status = 'Queued';
      job.progress = 5;
      job.engineMode = requestedEngine;
      job.stageMessage =
        requestedEngine === 'CV_SERVICE'
          ? 'Re-queued for YOLOv8 + ByteTrack CV analysis...'
          : hasFailedSegments && !isQualityChange
            ? 'Re-queued to retry failed segments only...'
            : `Re-queued for ${QUALITY_MODE_CONFIGS[requestedQuality].label} Gemini AI analysis...`;
      job.modelVersion =
        requestedEngine === 'CV_SERVICE'
          ? 'YOLOv8 + ByteTrack'
          : getGeminiClient()
            ? GEMINI_FAST_SCAN_MODEL
            : 'Gemini API Not Configured';
      job.errorMessage = undefined;
      job.warnings = [];
      job.updatedAt = new Date().toISOString();
      persistJobsSnapshot();
      dispatchJobAsync(job.id);

      const { segmentResultsCache: _omitSegs, ...publicJob } = job;
      res.status(202).json({ job: publicJob });
    }
  );

  // --- Secure RTSP Adapter Configuration (Credentials isolated strictly server-side per owner) ---
  const rtspConfigSchema = z.object({
    cameraId: z.string().min(1).max(128).regex(/^[a-zA-Z0-9_\-]+$/),
    streamHost: z.string().min(3).max(200),
    streamPort: z.number().int().min(1).max(65535).default(554),
    streamPath: z.string().min(1).max(200).default('/stream1'),
    protocol: z.enum(['rtsp', 'rtsps']),
    username: z.string().max(120).optional(),
    password: z.string().max(200).optional(),
  });

  app.post(
    '/api/cameras/rtsp-config',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    async (req, res) => {
      const parsed = rtspConfigSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid RTSP configuration payload.' });
        return;
      }
      const { cameraId, streamHost, streamPort, streamPath, protocol, username, password } =
        parsed.data;
      if (isBlockedHost(streamHost)) {
        res.status(400).json({
          error: 'Private, loopback, or cloud metadata hosts are blocked by network security policy.',
        });
        return;
      }

      const caller = req.authContext!;
      const storeKey = `${caller.uid}:${cameraId}`;
      const hasCredentials = Boolean(username && username.trim());
      const refId = hasCredentials ? `vault_${crypto.randomBytes(6).toString('hex')}` : null;
      if (hasCredentials && refId) {
        rtspSecretVault.set(refId, {
          username: username!.trim(),
          password: password || '',
        });
      }

      const cleanPath = streamPath.startsWith('/') ? streamPath : `/${streamPath}`;
      const liveConnected = false;

      const cfg: RtspServerConfig = {
        cameraId,
        ownerId: caller.uid,
        protocol,
        streamHost: streamHost.trim(),
        streamPort,
        streamPath: cleanPath,
        hasCredentials,
        credentialsRef: refId,
        lastVerifiedConnected: liveConnected,
        lastCheckedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      rtspConfigStore.set(storeKey, cfg);

      structuredLog('INFO', 'rtsp_config_saved', {
        cameraId,
        ownerId: caller.uid,
        protocol,
        streamHost: cfg.streamHost,
        hasCredentials,
        liveConnected,
      });

      res.json({
        cameraId,
        protocol: cfg.protocol,
        streamHost: cfg.streamHost,
        streamPort: cfg.streamPort,
        streamPath: cfg.streamPath,
        hasCredentials: cfg.hasCredentials,
        adapterReady: false,
        liveConnected: false,
        connectionStatus: 'Not connected',
        message:
          'RTSP parameters validated and stored server-side. Continuous live RTSP ingestion requires a dedicated stream relay; upload recorded clips on Upload Video to run Gemini AI video analysis.',
      });
    }
  );

  app.get('/api/cameras/rtsp-config/:cameraId', requireAuth(), async (req, res) => {
    const caller = req.authContext!;
    const cfg = rtspConfigStore.get(`${caller.uid}:${req.params.cameraId}`);
    if (!cfg) {
      res.json({
        configured: false,
        adapterReady: false,
        liveConnected: false,
        connectionStatus: 'Not connected',
      });
      return;
    }
    res.json({
      configured: true,
      cameraId: cfg.cameraId,
      protocol: cfg.protocol,
      streamHost: cfg.streamHost,
      streamPort: cfg.streamPort,
      streamPath: cfg.streamPath,
      hasCredentials: cfg.hasCredentials,
      adapterReady: false,
      liveConnected: false,
      connectionStatus: 'Not connected',
      updatedAt: cfg.updatedAt,
    });
  });

  // --- Optional External SUMO Micro-Simulation Worker Proxy ---
  const sumoRequestSchema = z.object({
    locationId: z.string().min(1).max(128),
    locationType: z.string().min(1).max(80),
    interventions: z.array(z.string()).max(12),
  });

  app.post('/api/simulation/sumo', requireAuth(), async (req, res) => {
    const parsed = sumoRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid junction simulation request.' });
      return;
    }
    const sumoUrl = resolveConfiguredWorkerUrl(process.env.SUMO_SERVICE_URL);
    if (!sumoUrl) {
      res.status(501).json({
        configured: false,
        mode: 'ANALYTICAL_MODEL',
        message:
          'External SUMO micro-simulation service (SUMO_SERVICE_URL) is not configured. Using ROADSHADOW analytical junction modification model.',
      });
      return;
    }
    try {
      const upstream = await fetch(`${sumoUrl}/api/v1/simulate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.data),
        signal: AbortSignal.timeout(30000),
      });
      if (!upstream.ok) {
        res.status(502).json({ error: `External SUMO worker returned HTTP ${upstream.status}.` });
        return;
      }
      const data = await upstream.json();
      res.json({ configured: true, mode: 'SUMO_WORKER', data });
    } catch {
      res.status(502).json({
        error: 'Unable to reach external SUMO worker.',
      });
    }
  });

  // --- Gemini AI Endpoints (Authenticated Server-Side Only via @google/genai) ---
  const explainEventSchema = z.object({
    conflictType: z.string().min(1).max(120),
    riskScore: z.number().min(0).max(100),
    riskCategory: z.string().min(1).max(32),
    detectionConfidence: z.number().min(0).max(1),
    estimatedTtcSec: z.number().nullable(),
    estimatedMinSeparationPx: z.number().nullable(),
    trajectoryConvergenceDeg: z.number().nullable(),
    roadUsers: z.array(z.string()).max(10),
    locationName: z.string().max(160),
    locationType: z.string().max(80),
    contributingFactors: z.array(z.string()).max(12),
    measurementLimitations: z.array(z.string()).max(12),
  });

  app.post('/api/ai/explain-event', requireAuth(), async (req, res) => {
    const parsed = explainEventSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid event payload for AI explanation.' });
      return;
    }
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini AI is not configured on the server. Set GEMINI_API_KEY in server secrets to enable AI explanations.',
      });
      return;
    }

    try {
      const response = await generateContentWithModelFallback(ai, GEMINI_FAST_SCAN_MODEL, {
        contents: `Interpret this structured Indian urban road safety near-miss conflict event for traffic safety authorities:\n${JSON.stringify(parsed.data, null, 2)}`,
        config: {
          systemInstruction:
            'You are a senior road safety engineering analyst for ROADSHADOW in India. Explain the detected interaction clearly based ONLY on the supplied structured measurements. Never claim accident prediction certainty and never describe the 0-100 provisional risk score as an accident probability. Highlight measurement limitations transparently.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              plainLanguageSummary: { type: Type.STRING },
              safetySignificance: { type: Type.STRING },
              recommendedFieldChecks: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              caveatNote: { type: Type.STRING },
            },
            required: [
              'plainLanguageSummary',
              'safetySignificance',
              'recommendedFieldChecks',
              'caveatNote',
            ],
          },
        },
      });

      const rawText = (response.text ?? '').trim();
      const output = JSON.parse(rawText);
      res.json({ explanation: output });
    } catch (err) {
      structuredLog('ERROR', 'gemini_explain_event_error', {
        error: err instanceof Error ? err.message : String(err),
      });
      res.status(502).json({ error: 'Failed to generate AI event explanation.' });
    }
  });

  const generateRecsSchema = z.object({
    projectName: z.string().min(1).max(160),
    locationName: z.string().min(1).max(160),
    locationType: z.string().min(1).max(80),
    fingerprints: z
      .array(
        z.object({
          patternLabel: z.string(),
          conflictType: z.string(),
          observedCount: z.number(),
          isPreliminary: z.boolean(),
          timeWindow: z.string(),
          roadUserCombo: z.string(),
          contributingFactors: z.array(z.string()),
        })
      )
      .min(1)
      .max(20),
  });

  app.post(
    '/api/ai/generate-recommendations',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    async (req, res) => {
      const parsed = generateRecsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid input for generating safety recommendations.' });
        return;
      }
      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'Gemini AI is not configured on the server. Set GEMINI_API_KEY in server secrets.',
        });
        return;
      }

      try {
        const response = await generateContentWithModelFallback(ai, GEMINI_FAST_SCAN_MODEL, {
          contents: `Generate 2 to 3 practical, evidence-based Indian urban road safety interventions for the following recurring conflict patterns:\n${JSON.stringify(parsed.data, null, 2)}`,
          config: {
            systemInstruction:
              'You are an IRC-aware (Indian Roads Congress) urban road safety engineering advisor for ROADSHADOW. Produce actionable, low-to-medium cost engineering, signal timing, signage, or pedestrian infrastructure recommendations strictly tied to the observed conflict fingerprints. Explicitly note when underlying patterns are preliminary.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                recommendations: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      title: { type: Type.STRING },
                      category: { type: Type.STRING },
                      priority: { type: Type.STRING },
                      rationale: { type: Type.STRING },
                      evidenceSummary: { type: Type.STRING },
                      implementationSteps: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                    },
                    required: [
                      'title',
                      'category',
                      'priority',
                      'rationale',
                      'evidenceSummary',
                      'implementationSteps',
                    ],
                  },
                },
              },
              required: ['recommendations'],
            },
          },
        });

        const parsedOut = JSON.parse((response.text ?? '{}').trim());
        res.json(parsedOut);
      } catch (err) {
        structuredLog('ERROR', 'gemini_recommendations_error', {
          error: err instanceof Error ? err.message : String(err),
        });
        res.status(502).json({ error: 'Failed to generate AI safety recommendations.' });
      }
    }
  );

  const summarizeReportSchema = z.object({
    projectName: z.string().min(1).max(160),
    reportType: z.string().min(1).max(100),
    dateRangeStart: z.string(),
    dateRangeEnd: z.string(),
    metrics: z.object({
      videosAnalyzed: z.number(),
      totalEvents: z.number(),
      criticalEvents: z.number(),
      highEvents: z.number(),
      verifiedEvents: z.number(),
      fingerprintsIdentified: z.number(),
    }),
    topLocations: z.array(
      z.object({
        name: z.string(),
        eventCount: z.number(),
        dominantConflict: z.string(),
      })
    ),
  });

  app.post(
    '/api/ai/summarize-report',
    requireAuth(['ADMINISTRATOR', 'ANALYST']),
    async (req, res) => {
      const parsed = summarizeReportSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid report payload.' });
        return;
      }
      const ai = getGeminiClient();
      if (!ai) {
        res.status(503).json({
          error: 'Gemini AI is not configured on the server. Set GEMINI_API_KEY in server secrets.',
        });
        return;
      }

      try {
        const response = await generateContentWithModelFallback(ai, GEMINI_FAST_SCAN_MODEL, {
          contents: `Write a concise executive summary for municipal and traffic police decision-makers based strictly on these ROADSHADOW records:\n${JSON.stringify(parsed.data, null, 2)}`,
          config: {
            systemInstruction:
              'Draft a clear, objective, non-sensationalist executive summary in 2-3 paragraphs. Never claim accidents are predicted with certainty. Clarify that risk scores are provisional triage indicators.',
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                executiveSummary: { type: Type.STRING },
                keyFindings: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                priorityNextActions: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: ['executiveSummary', 'keyFindings', 'priorityNextActions'],
            },
          },
        });
        res.json(JSON.parse((response.text ?? '{}').trim()));
      } catch (err) {
        structuredLog('ERROR', 'gemini_report_summary_error', {
          error: err instanceof Error ? err.message : String(err),
        });
        res.status(502).json({ error: 'Failed to summarize road safety report.' });
      }
    }
  );

  const nlQuerySchema = z.object({
    question: z.string().min(3).max(500),
    contextSummary: z.record(z.string(), z.unknown()),
  });

  app.post('/api/ai/query-analytics', requireAuth(), async (req, res) => {
    const parsed = nlQuerySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Please enter a valid analytics question (3-500 characters).' });
      return;
    }
    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini AI is not configured on the server. Set GEMINI_API_KEY in server secrets.',
      });
      return;
    }

    try {
      const response = await generateContentWithModelFallback(ai, GEMINI_FAST_SCAN_MODEL, {
        contents: `Question: ${parsed.data.question}\n\nStructured Project Analytics Snapshot:\n${JSON.stringify(parsed.data.contextSummary, null, 2)}`,
        config: {
          systemInstruction:
            'Answer the user question strictly using the provided ROADSHADOW analytics snapshot. Cite exact numbers from the snapshot. If the data does not contain enough observations to answer, say so honestly. Never treat provisional risk scores as accident probabilities.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              answer: { type: Type.STRING },
              supportingMetrics: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              dataLimitations: { type: Type.STRING },
            },
            required: ['answer', 'supportingMetrics', 'dataLimitations'],
          },
        },
      });
      res.json(JSON.parse((response.text ?? '{}').trim()));
    } catch (err) {
      structuredLog('ERROR', 'gemini_nl_query_error', {
        error: err instanceof Error ? err.message : String(err),
      });
      res.status(502).json({ error: 'Failed to answer analytics query.' });
    }
  });

  app.post('/api/ai/consultant', requireAuth(), async (req, res) => {
    const body = req.body as {
      question?: string;
      deterministicAnswer?: {
        answer?: string;
        groundedFacts?: string[];
        citations?: unknown[];
        unsupportedNotice?: string;
      };
      evidenceSnapshot?: unknown;
    };
    const question = typeof body?.question === 'string' ? body.question.trim() : '';
    if (question.length < 3) {
      res.status(400).json({ error: 'Enter a question (at least 3 characters).' });
      return;
    }
    const base = body?.deterministicAnswer ?? {
      answer: 'No analysis records available.',
      groundedFacts: [],
      citations: [],
    };
    const ai = getGeminiClient();
    if (!ai || base.unsupportedNotice) {
      res.json({
        question,
        answer: base.answer,
        groundedFacts: Array.isArray(base.groundedFacts) ? base.groundedFacts : [],
        citations: Array.isArray(base.citations) ? base.citations : [],
        unsupportedNotice: base.unsupportedNotice,
        generatedBy: 'deterministic_retrieval',
      });
      return;
    }
    try {
      const response = await generateContentWithModelFallback(ai, GEMINI_FAST_SCAN_MODEL, {
        contents: `Question: ${question}\nDeterministic Evidence Summary: ${base.answer}\nGrounded Facts: ${JSON.stringify(base.groundedFacts || [])}\nEvidence Snapshot: ${JSON.stringify(body.evidenceSnapshot || {}).slice(0, 6000)}`,
        config: {
          systemInstruction:
            'You are the ROADSHADOW Road Safety Consultant. Rewrite and clarify the answer strictly from the provided deterministic facts, incident IDs, and timestamps. Never invent incident IDs, timestamps, or metrics, and never call a provisional risk score a crash probability.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              answer: { type: Type.STRING },
              groundedFacts: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['answer', 'groundedFacts'],
          },
        },
      });
      const parsedAi = JSON.parse((response.text ?? '{}').trim()) as {
        answer?: string;
        groundedFacts?: string[];
      };
      res.json({
        question,
        answer: parsedAi.answer || base.answer,
        groundedFacts:
          Array.isArray(parsedAi.groundedFacts) && parsedAi.groundedFacts.length > 0
            ? parsedAi.groundedFacts
            : base.groundedFacts || [],
        citations: Array.isArray(base.citations) ? base.citations : [],
        generatedBy: 'gemini_grounded_retrieval',
      });
    } catch {
      res.json({
        question,
        answer: base.answer,
        groundedFacts: Array.isArray(base.groundedFacts) ? base.groundedFacts : [],
        citations: Array.isArray(base.citations) ? base.citations : [],
        generatedBy: 'deterministic_retrieval',
      });
    }
  });

  // Centralized Express error handler (never leaks internal stack traces)
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({
          error: `Video exceeds maximum upload limit of ${MAX_UPLOAD_MB} MB.`,
        });
        return;
      }
      res.status(400).json({ error: `Upload error: ${err.message}` });
      return;
    }
    const msg = err instanceof Error ? err.message : 'Internal server error.';
    if (msg.startsWith('Unsupported video format')) {
      res.status(400).json({ error: msg });
      return;
    }
    structuredLog('ERROR', 'unhandled_express_error', { error: msg });
    res.status(500).json({ error: 'An unexpected server error occurred. Please try again.' });
  });

  // Ensure unmatched /api/* routes return HTTP 404 JSON instead of falling through to SPA HTML
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // --- Serve Frontend via Vite (dev) or dist/ (prod) ---
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const shutdown = () => {
    backupManager.stopScheduledBackups();
    tunnelManager.stop();
    sqliteDb.close();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  app.listen(PORT, '0.0.0.0', () => {
    structuredLog('INFO', 'server_started', {
      port: PORT,
      mode: isProd ? 'production' : 'development',
      storageMode: runtimeModes.storageMode,
      databaseMode: runtimeModes.databaseMode,
      processingMode: runtimeModes.processingMode,
      dataRoot: storageProvider.getRootDir(),
      maxUploadMb: MAX_UPLOAD_MB,
    });
  });
}

startServer().catch((err) => {
  structuredLog('ERROR', 'server_boot_failed', {
    error: err instanceof Error ? err.message : String(err),
  });
  process.exit(1);
});
