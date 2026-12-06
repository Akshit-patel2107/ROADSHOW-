import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { ReportStorageProvider, StorageBreakdown, StorageProvider } from './providers';

const ALLOWED_VIDEO_EXTS = new Set(['.mp4', '.mov', '.webm', '.avi']);

export interface StorageDirs {
  root: string;
  videosOriginals: string;
  videosTemporary: string;
  videosProcessed: string;
  videosThumbnails: string;
  videosIncidentClips: string;
  videosArchived: string;
  reportsPdf: string;
  reportsCsv: string;
  reportsJson: string;
  evidenceScreenshots: string;
  evidenceClips: string;
  database: string;
  logs: string;
  backups: string;
  backupsDatabase: string;
  backupsMetadata: string;
  backupsReports: string;
  exports: string;
}

export function sanitizeSafeSegment(raw: string, fallback = 'item'): string {
  const base = path.basename(String(raw || '').trim());
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.{2,}/g, '.');
  if (!cleaned || cleaned === '.' || cleaned === '..') return fallback;
  return cleaned.slice(0, 120);
}

export function resolveConfinedPath(baseDir: string, fileName: string): string | null {
  if (!fileName || fileName.includes('\0') || fileName.includes('/') || fileName.includes('\\')) {
    return null;
  }
  const trimmed = fileName.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..' || trimmed.includes('..') || /^[a-zA-Z]:/.test(trimmed)) {
    return null;
  }
  const baseResolved = path.resolve(baseDir);
  const candidate = path.resolve(baseResolved, trimmed);
  if (!candidate.startsWith(baseResolved + path.sep)) {
    return null;
  }
  return candidate;
}

export async function sumDirectoryBytes(dirPath: string): Promise<number> {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  const entries = await fs.promises.readdir(dirPath, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += await sumDirectoryBytes(full);
    } else if (entry.isFile()) {
      const st = await fs.promises.stat(full).catch(() => null);
      if (st) total += st.size;
    }
  }
  return total;
}

export async function moveFileSafely(srcPath: string, destPath: string): Promise<void> {
  await fs.promises.mkdir(path.dirname(destPath), { recursive: true });
  try {
    await fs.promises.rename(srcPath, destPath);
  } catch (err) {
    const code = (err as { code?: string })?.code;
    if (code === 'EXDEV') {
      // Cross-drive move (e.g., C: -> D:): copy, flush/verify size, then remove source temp
      const srcStat = await fs.promises.stat(srcPath);
      await fs.promises.copyFile(srcPath, destPath);
      const dstStat = await fs.promises.stat(destPath);
      if (dstStat.size !== srcStat.size) {
        await fs.promises.unlink(destPath).catch(() => {});
        throw new Error('Cross-drive file copy size verification failed.');
      }
      await fs.promises.unlink(srcPath);
    } else {
      throw err;
    }
  }
}

export async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

export class LocalFilesystemStorageProvider implements StorageProvider, ReportStorageProvider {
  public readonly mode = 'local' as const;
  private rootDir: string;
  private readonly configFilePath: string;
  private readonly legacyUploadsDir: string;

  constructor(projectRootDir: string) {
    this.configFilePath = path.resolve(projectRootDir, 'roadshadow-storage.config.json');
    this.legacyUploadsDir = path.resolve(projectRootDir, 'uploads');
    this.rootDir = this.loadConfiguredRoot(projectRootDir);
    this.ensureLayout();
  }

  private loadConfiguredRoot(projectRootDir: string): string {
    try {
      if (fs.existsSync(this.configFilePath)) {
        const parsed = JSON.parse(fs.readFileSync(this.configFilePath, 'utf8')) as {
          roadshadowDataDir?: string;
        };
        if (parsed.roadshadowDataDir && parsed.roadshadowDataDir.trim()) {
          return path.resolve(parsed.roadshadowDataDir.trim());
        }
      }
    } catch {
      // Fallback below
    }
    if (process.env.ROADSHADOW_DATA_DIR && process.env.ROADSHADOW_DATA_DIR.trim()) {
      return path.resolve(process.env.ROADSHADOW_DATA_DIR.trim());
    }
    return path.resolve(projectRootDir, 'ROADSHADOW_DATA');
  }

  public getRootDir(): string {
    return this.rootDir;
  }

  public getDirs(): StorageDirs {
    const r = this.rootDir;
    return {
      root: r,
      videosOriginals: path.join(r, 'videos', 'originals'),
      videosTemporary: path.join(r, 'videos', 'temporary'),
      videosProcessed: path.join(r, 'videos', 'processed'),
      videosThumbnails: path.join(r, 'videos', 'thumbnails'),
      videosIncidentClips: path.join(r, 'videos', 'incident_clips'),
      videosArchived: path.join(r, 'videos', 'archived'),
      reportsPdf: path.join(r, 'reports', 'pdf'),
      reportsCsv: path.join(r, 'reports', 'csv'),
      reportsJson: path.join(r, 'reports', 'json'),
      evidenceScreenshots: path.join(r, 'evidence', 'screenshots'),
      evidenceClips: path.join(r, 'evidence', 'incident_clips'),
      database: path.join(r, 'database'),
      logs: path.join(r, 'logs'),
      backups: path.join(r, 'backups'),
      backupsDatabase: path.join(r, 'backups', 'database'),
      backupsMetadata: path.join(r, 'backups', 'metadata'),
      backupsReports: path.join(r, 'backups', 'reports'),
      exports: path.join(r, 'exports'),
    };
  }

  public ensureLayout(): void {
    const dirs = this.getDirs();
    for (const dir of Object.values(dirs)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  public async setRootDir(newRootDir: string): Promise<StorageBreakdown> {
    const trimmed = String(newRootDir || '').trim();
    if (!trimmed) {
      throw new Error('Storage directory path cannot be empty.');
    }
    const candidate = path.resolve(trimmed);
    // Validate directory is creatable & writable before switching
    await fs.promises.mkdir(candidate, { recursive: true });
    const probeFile = path.join(candidate, `.roadshadow_write_test_${Date.now()}.tmp`);
    await fs.promises.writeFile(probeFile, 'ok', 'utf8');
    await fs.promises.unlink(probeFile);

    this.rootDir = candidate;
    this.ensureLayout();
    await fs.promises.writeFile(
      this.configFilePath,
      JSON.stringify({ roadshadowDataDir: candidate, updatedAt: new Date().toISOString() }, null, 2),
      'utf8'
    );
    return this.getStorageTelemetry();
  }

  public async getStorageTelemetry(): Promise<StorageBreakdown> {
    this.ensureLayout();
    const dirs = this.getDirs();

    let totalDiskBytes = 0;
    let freeDiskBytes = 0;
    let availableDiskBytes = 0;
    try {
      const stats = await fs.promises.statfs(this.rootDir);
      const bsize = Number(stats.bsize || 4096);
      totalDiskBytes = Number(stats.blocks || 0) * bsize;
      freeDiskBytes = Number(stats.bfree || 0) * bsize;
      availableDiskBytes = Number(stats.bavail ?? stats.bfree ?? 0) * bsize;
    } catch {
      totalDiskBytes = 0;
      freeDiskBytes = 0;
      availableDiskBytes = 0;
    }

    const usedDiskBytes = Math.max(0, totalDiskBytes - availableDiskBytes);
    const diskUsagePercent =
      totalDiskBytes > 0 ? Number(((usedDiskBytes / totalDiskBytes) * 100).toFixed(2)) : 0;
    const freePercent =
      totalDiskBytes > 0 ? Number(Math.max(0, 100 - diskUsagePercent).toFixed(2)) : 100;

    const [
      originalsBytes,
      processedBytes,
      thumbnailsBytes,
      videosIncidentClipsBytes,
      temporaryBytes,
      archivedBytes,
      pdfBytes,
      csvBytes,
      jsonBytes,
      evidenceScreenshotsBytes,
      evidenceClipsBytes,
      databaseBytes,
      backupsBytes,
      logsBytes,
      exportsBytes,
    ] = await Promise.all([
      sumDirectoryBytes(dirs.videosOriginals),
      sumDirectoryBytes(dirs.videosProcessed),
      sumDirectoryBytes(dirs.videosThumbnails),
      sumDirectoryBytes(dirs.videosIncidentClips),
      sumDirectoryBytes(dirs.videosTemporary),
      sumDirectoryBytes(dirs.videosArchived),
      sumDirectoryBytes(dirs.reportsPdf),
      sumDirectoryBytes(dirs.reportsCsv),
      sumDirectoryBytes(dirs.reportsJson),
      sumDirectoryBytes(dirs.evidenceScreenshots),
      sumDirectoryBytes(dirs.evidenceClips),
      sumDirectoryBytes(dirs.database),
      sumDirectoryBytes(dirs.backups),
      sumDirectoryBytes(dirs.logs),
      sumDirectoryBytes(dirs.exports),
    ]);

    const reportsBytes = pdfBytes + csvBytes + jsonBytes;
    const incidentClipsBytes = videosIncidentClipsBytes + evidenceClipsBytes;
    const evidenceBytes = evidenceScreenshotsBytes + thumbnailsBytes + incidentClipsBytes;
    const roadshadowTotalBytes =
      originalsBytes +
      processedBytes +
      temporaryBytes +
      archivedBytes +
      reportsBytes +
      evidenceBytes +
      databaseBytes +
      backupsBytes +
      logsBytes +
      exportsBytes;

    let warningLevel: 'ok' | 'warning' | 'critical' = 'ok';
    let warningMessage: string | null = null;
    if (diskUsagePercent >= 90 || freePercent < 10) {
      warningLevel = 'critical';
      warningMessage = `Critical disk space: only ${freePercent}% free (${diskUsagePercent}% used). Clear temporary files or move ROADSHADOW_DATA to another drive.`;
    } else if (diskUsagePercent >= 80 || freePercent < 20) {
      warningLevel = 'warning';
      warningMessage = `Low disk space warning: below 20% free (${freePercent}% free, ${diskUsagePercent}% used). Consider archiving old footage or cleaning temporary files.`;
    }

    return {
      rootDir: this.rootDir,
      driveRoot: path.parse(this.rootDir).root || this.rootDir,
      totalDiskBytes,
      freeDiskBytes,
      availableDiskBytes,
      usedDiskBytes,
      diskUsagePercent,
      freePercent,
      roadshadowTotalBytes,
      originalsBytes,
      processedBytes,
      thumbnailsBytes,
      incidentClipsBytes,
      temporaryBytes,
      archivedBytes,
      reportsBytes,
      evidenceBytes,
      databaseBytes,
      backupsBytes,
      logsBytes,
      exportsBytes,
      warningLevel,
      warningMessage,
    };
  }

  public async hasSufficientSpace(requiredBytes: number): Promise<{
    ok: boolean;
    availableBytes: number;
    requiredBytes: number;
    usagePercent: number;
    reason?: string;
  }> {
    const telemetry = await this.getStorageTelemetry();
    if (telemetry.totalDiskBytes === 0) {
      return {
        ok: true,
        availableBytes: telemetry.availableDiskBytes,
        requiredBytes,
        usagePercent: telemetry.diskUsagePercent,
      };
    }
    const minSafetyBuffer = 200 * 1024 * 1024; // Keep at least 200 MB OS headroom
    const needed = Math.max(0, requiredBytes) + minSafetyBuffer;
    if (telemetry.availableDiskBytes < needed) {
      return {
        ok: false,
        availableBytes: telemetry.availableDiskBytes,
        requiredBytes: needed,
        usagePercent: telemetry.diskUsagePercent,
        reason: `Insufficient free disk space on ${telemetry.driveRoot}. Available: ${(
          telemetry.availableDiskBytes /
          (1024 * 1024)
        ).toFixed(1)} MB; needed with safety reserve: ${(needed / (1024 * 1024)).toFixed(1)} MB.`,
      };
    }
    return {
      ok: true,
      availableBytes: telemetry.availableDiskBytes,
      requiredBytes: needed,
      usagePercent: telemetry.diskUsagePercent,
    };
  }

  public async promoteTempVideoToOriginal(
    tempFilePath: string,
    videoId: string,
    originalFilename: string
  ): Promise<{ storedFilename: string; originalPath: string; sha256: string; sizeBytes: number }> {
    const dirs = this.getDirs();
    const ext = path.extname(originalFilename || tempFilePath).toLowerCase();
    const safeExt = ALLOWED_VIDEO_EXTS.has(ext) ? ext : '.mp4';
    const rawStem = path.basename(originalFilename || 'video', path.extname(originalFilename || ''));
    const safeStem = sanitizeSafeSegment(rawStem, 'video').slice(0, 48);
    const safeVid = sanitizeSafeSegment(videoId, `vid_${Date.now()}`);

    let storedFilename = `${safeVid}_${safeStem}${safeExt}`;
    let destPath = path.join(dirs.videosOriginals, storedFilename);
    let collisionCounter = 1;
    while (fs.existsSync(destPath)) {
      storedFilename = `${safeVid}_${safeStem}_${collisionCounter}${safeExt}`;
      destPath = path.join(dirs.videosOriginals, storedFilename);
      collisionCounter += 1;
    }

    await moveFileSafely(tempFilePath, destPath);
    const stat = await fs.promises.stat(destPath);
    if (stat.size <= 0) {
      await fs.promises.unlink(destPath).catch(() => {});
      throw new Error('Saved original video verification failed (0 bytes).');
    }
    const sha256 = await computeFileSha256(destPath);
    return {
      storedFilename,
      originalPath: destPath,
      sha256,
      sizeBytes: stat.size,
    };
  }

  public async saveProcessedVideo(
    videoId: string,
    bytes: Buffer
  ): Promise<{ fileName: string; fullPath: string }> {
    const dirs = this.getDirs();
    const safeVid = sanitizeSafeSegment(videoId, `vid_${Date.now()}`);
    const fileName = `ann_${safeVid}.mp4`;
    const fullPath = path.join(dirs.videosProcessed, fileName);
    const tempPath = path.join(dirs.videosTemporary, `${fileName}.${Date.now()}.tmp`);
    await fs.promises.writeFile(tempPath, bytes);
    await moveFileSafely(tempPath, fullPath);
    return { fileName, fullPath };
  }

  public async saveEvidenceScreenshot(
    fileName: string,
    bytes: Buffer
  ): Promise<{ fileName: string; fullPath: string }> {
    const dirs = this.getDirs();
    const safeName = sanitizeSafeSegment(fileName, `ev_${Date.now()}.jpg`);
    const finalName = safeName.endsWith('.jpg') ? safeName : `${safeName}.jpg`;
    const fullPath = path.join(dirs.evidenceScreenshots, finalName);
    await fs.promises.writeFile(fullPath, bytes);
    return { fileName: finalName, fullPath };
  }

  public async saveThumbnail(fileName: string, bytes: Buffer): Promise<string> {
    const dirs = this.getDirs();
    const safeName = sanitizeSafeSegment(fileName, `thumb_${Date.now()}.jpg`);
    const fullPath = path.join(dirs.evidenceScreenshots, safeName);
    await fs.promises.writeFile(fullPath, bytes);
    return fullPath;
  }

  public async saveReportArtifact(
    reportId: string,
    format: 'pdf' | 'csv' | 'json',
    content: Buffer | string
  ): Promise<{ fileName: string; fullPath: string; sizeBytes: number }> {
    const dirs = this.getDirs();
    const safeId = sanitizeSafeSegment(reportId, `rep_${Date.now()}`);
    const folder =
      format === 'pdf' ? dirs.reportsPdf : format === 'csv' ? dirs.reportsCsv : dirs.reportsJson;
    const fileName = `${safeId}.${format}`;
    const fullPath = path.join(folder, fileName);
    const buf = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
    await fs.promises.writeFile(fullPath, buf);
    return { fileName, fullPath, sizeBytes: buf.length };
  }

  public resolveReportArtifact(reportId: string, format: 'pdf' | 'csv' | 'json'): string | null {
    const dirs = this.getDirs();
    const safeId = sanitizeSafeSegment(reportId, '');
    if (!safeId) return null;
    const folder =
      format === 'pdf' ? dirs.reportsPdf : format === 'csv' ? dirs.reportsCsv : dirs.reportsJson;
    const candidate = resolveConfinedPath(folder, `${safeId}.${format}`);
    if (candidate && fs.existsSync(candidate)) return candidate;
    return null;
  }

  public resolveOriginalVideo(fileName: string): string | null {
    const dirs = this.getDirs();
    const candidate = resolveConfinedPath(dirs.videosOriginals, fileName);
    if (candidate && fs.existsSync(candidate)) return candidate;
    const archived = resolveConfinedPath(dirs.videosArchived, fileName);
    if (archived && fs.existsSync(archived)) return archived;
    const legacy = resolveConfinedPath(this.legacyUploadsDir, fileName);
    if (legacy && fs.existsSync(legacy)) return legacy;
    return null;
  }

  public resolveProcessedVideo(fileName: string): string | null {
    const dirs = this.getDirs();
    const candidate = resolveConfinedPath(dirs.videosProcessed, fileName);
    if (candidate && fs.existsSync(candidate)) return candidate;
    const legacy = resolveConfinedPath(path.join(this.legacyUploadsDir, 'annotated'), fileName);
    if (legacy && fs.existsSync(legacy)) return legacy;
    return null;
  }

  public resolveScreenshotOrThumbnail(fileName: string): string | null {
    const dirs = this.getDirs();
    const thumbCandidate = resolveConfinedPath(dirs.videosThumbnails, fileName);
    if (thumbCandidate && fs.existsSync(thumbCandidate)) return thumbCandidate;
    const candidate = resolveConfinedPath(dirs.evidenceScreenshots, fileName);
    if (candidate && fs.existsSync(candidate)) return candidate;
    const legacy = resolveConfinedPath(path.join(this.legacyUploadsDir, 'thumbnails'), fileName);
    if (legacy && fs.existsSync(legacy)) return legacy;
    return null;
  }

  public async cleanupTemporaryFiles(): Promise<{ removedFiles: number; freedBytes: number }> {
    const dirs = this.getDirs();
    let removedFiles = 0;
    let freedBytes = 0;
    const entries = await fs.promises.readdir(dirs.videosTemporary, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isFile()) {
        const full = path.join(dirs.videosTemporary, entry.name);
        const st = await fs.promises.stat(full).catch(() => null);
        await fs.promises.unlink(full).catch(() => {});
        removedFiles += 1;
        freedBytes += st?.size || 0;
      }
    }
    return { removedFiles, freedBytes };
  }

  public async cleanupSelectiveArtifacts(options: {
    temporary?: boolean;
    processedFilenames?: string[];
    screenshotFilenames?: string[];
    reportIds?: string[];
    archiveOriginalFilename?: string;
  }): Promise<{ removedFiles: number; freedBytes: number }> {
    const dirs = this.getDirs();
    let removedFiles = 0;
    let freedBytes = 0;

    if (options.temporary) {
      const res = await this.cleanupTemporaryFiles();
      removedFiles += res.removedFiles;
      freedBytes += res.freedBytes;
    }

    for (const f of options.processedFilenames || []) {
      const p = resolveConfinedPath(dirs.videosProcessed, f);
      if (p && fs.existsSync(p)) {
        const st = await fs.promises.stat(p).catch(() => null);
        await fs.promises.unlink(p).catch(() => {});
        removedFiles += 1;
        freedBytes += st?.size || 0;
      }
    }

    for (const s of options.screenshotFilenames || []) {
      const p = resolveConfinedPath(dirs.evidenceScreenshots, s);
      if (p && fs.existsSync(p)) {
        const st = await fs.promises.stat(p).catch(() => null);
        await fs.promises.unlink(p).catch(() => {});
        removedFiles += 1;
        freedBytes += st?.size || 0;
      }
    }

    for (const rid of options.reportIds || []) {
      for (const fmt of ['pdf', 'csv', 'json'] as const) {
        const rp = this.resolveReportArtifact(rid, fmt);
        if (rp && fs.existsSync(rp)) {
          const st = await fs.promises.stat(rp).catch(() => null);
          await fs.promises.unlink(rp).catch(() => {});
          removedFiles += 1;
          freedBytes += st?.size || 0;
        }
      }
    }

    if (options.archiveOriginalFilename) {
      const src = resolveConfinedPath(dirs.videosOriginals, options.archiveOriginalFilename);
      if (src && fs.existsSync(src)) {
        const dest = path.join(dirs.videosArchived, path.basename(src));
        await moveFileSafely(src, dest);
      }
    }

    return { removedFiles, freedBytes };
  }
}
