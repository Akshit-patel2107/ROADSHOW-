import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import {
  LocalBackupProvider,
  S3CompatibleBackupProvider,
  readCloudBackupConfigFromEnv,
} from './backupProvider';
import {
  computeFileSha256,
  LocalFilesystemStorageProvider,
  sumDirectoryBytes,
} from './localStorageManager';
import { SqliteDatabaseService, type SqliteBackupRow } from './sqliteDb';

const execFileAsync = promisify(execFile);

export interface BackupManifest {
  backupId: string;
  backupType: 'manual' | 'scheduled' | 'pre_restore';
  provider: string;
  createdAt: string;
  dbSha256: string;
  includesReports: boolean;
  includesEvidence: boolean;
  includesOriginals: boolean;
  excludedOriginalsNote: string;
  sameDriveWarning: string;
  filesCount: number;
  totalBytes: number;
  cloudUploaded?: boolean;
  cloudObjectKey?: string | null;
  cloudError?: string | null;
}

export interface LibraryReconciliationResult {
  checkedAt: string;
  totalVideos: number;
  originalsPresent: number;
  originalsMissing: number;
  processedPresent: number;
  processedMissing: number;
  thumbnailsRebuilt: number;
  missingFiles: Array<{
    videoId: string;
    fileName: string;
    missingOriginal: boolean;
    missingProcessed: boolean;
  }>;
}

export interface BackupProgressState {
  inProgress: boolean;
  backupId: string | null;
  progress: number;
  stage: string;
  lastError: string | null;
}

async function withRetry<T>(fn: () => Promise<T>, maxAttempts = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
      }
    }
  }
  throw lastErr;
}

export class BackupManager {
  private readonly projectRoot: string;
  private readonly storage: LocalFilesystemStorageProvider;
  private readonly dbService: SqliteDatabaseService;
  private autoTimer: ReturnType<typeof setInterval> | null = null;
  private progressState: BackupProgressState = {
    inProgress: false,
    backupId: null,
    progress: 0,
    stage: 'idle',
    lastError: null,
  };

  constructor(
    projectRoot: string,
    storage: LocalFilesystemStorageProvider,
    dbService: SqliteDatabaseService
  ) {
    this.projectRoot = projectRoot;
    this.storage = storage;
    this.dbService = dbService;
  }

  public getProgress(): BackupProgressState {
    return { ...this.progressState };
  }

  public getCloudProvider(): S3CompatibleBackupProvider {
    return new S3CompatibleBackupProvider(readCloudBackupConfigFromEnv());
  }

  public getCloudStatus() {
    const cloud = this.getCloudProvider();
    const safe = cloud.getSafeStatus();
    const history = this.dbService.listBackupsHistory();
    const latestCloud = history.find((b) => b.provider && b.provider !== 'local');
    return {
      ...safe,
      lastCloudBackupAt: latestCloud?.created_at || null,
      lastCloudStatus: latestCloud?.backup_status || latestCloud?.status || null,
      lastCloudError: latestCloud?.error_message || null,
      backedUpRecordCount: history.length,
    };
  }

  public startScheduledBackups(intervalMs = 12 * 60 * 60 * 1000): void {
    if (this.autoTimer) clearInterval(this.autoTimer);
    this.autoTimer = setInterval(() => {
      const existing = this.dbService.listBackupsHistory();
      const latest = existing[0];
      const latestTs = latest ? Date.parse(latest.created_at) : 0;
      if (!latest || Date.now() - latestTs >= intervalMs) {
        void this.createBackup({
          ownerId: 'system_scheduler',
          backupType: 'scheduled',
          includeReports: true,
          includeEvidence: false,
          notes: 'Scheduled automatic SQLite + metadata + reports backup',
        }).catch(() => {});
      }
    }, 60 * 60 * 1000);
    this.autoTimer.unref?.();
  }

  public stopScheduledBackups(): void {
    if (this.autoTimer) {
      clearInterval(this.autoTimer);
      this.autoTimer = null;
    }
  }

  public async createBackup(opts: {
    ownerId: string;
    backupType?: 'manual' | 'scheduled' | 'pre_restore';
    includeReports?: boolean;
    includeEvidence?: boolean;
    includeOriginals?: boolean;
    selectedEvidenceFiles?: string[];
    notes?: string;
    customTargetDir?: string;
  }): Promise<SqliteBackupRow & { manifest: BackupManifest; sameDrive: boolean }> {
    const dirs = this.storage.getDirs();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupId = `bkp_${stamp}`;
    const backupType = opts.backupType || 'manual';
    const baseBackupsDir = opts.customTargetDir ? path.resolve(opts.customTargetDir) : dirs.backups;
    const backupDir = path.join(baseBackupsDir, backupId);
    const localProvider = new LocalBackupProvider(baseBackupsDir);
    const cloudCfg = readCloudBackupConfigFromEnv();
    const cloudProvider = new S3CompatibleBackupProvider(cloudCfg);
    const includeOriginals = Boolean(opts.includeOriginals ?? cloudCfg.includeOriginals);

    this.progressState = {
      inProgress: true,
      backupId,
      progress: 10,
      stage: 'Creating atomic SQLite VACUUM INTO snapshot...',
      lastError: null,
    };

    try {
      await fs.promises.mkdir(backupDir, { recursive: true });

      // 1. Atomic online SQLite snapshot via VACUUM INTO + copy into backups/database/<backupId>/
      const dbSnapPath = path.join(backupDir, 'roadshadow.db');
      this.dbService.checkpointAndVacuumInto(dbSnapPath);
      const dbSha256 = await computeFileSha256(dbSnapPath);
      await localProvider.upload(dbSnapPath, `database/${backupId}/roadshadow.db`, dbSha256);

      let filesCount = 1;
      this.progressState = {
        inProgress: true,
        backupId,
        progress: 35,
        stage: 'Archiving safe configuration and metadata...',
        lastError: null,
      };

      // 2. Configuration files (never copy .env secrets!)
      const cfgDir = path.join(backupDir, 'config');
      const metaSub = path.join(dirs.backupsMetadata, backupId);
      await fs.promises.mkdir(cfgDir, { recursive: true });
      await fs.promises.mkdir(metaSub, { recursive: true });
      for (const cfgName of ['roadshadow-storage.config.json', 'firebase.json', '.firebaserc', '.env.example']) {
        const src = path.join(this.projectRoot, cfgName);
        if (fs.existsSync(src)) {
          await fs.promises.copyFile(src, path.join(cfgDir, cfgName));
          await fs.promises.copyFile(src, path.join(metaSub, cfgName));
          filesCount += 1;
        }
      }

      // 3. Reports
      this.progressState = {
        inProgress: true,
        backupId,
        progress: 55,
        stage: 'Backing up generated reports (PDF / CSV / JSON)...',
        lastError: null,
      };
      const includeReports = opts.includeReports !== false;
      if (includeReports) {
        for (const [sub, folder] of [
          ['pdf', dirs.reportsPdf],
          ['csv', dirs.reportsCsv],
          ['json', dirs.reportsJson],
        ] as const) {
          if (fs.existsSync(folder)) {
            const destSub = path.join(backupDir, 'reports', sub);
            const structuredReportsSub = path.join(dirs.backupsReports, backupId, sub);
            await fs.promises.mkdir(destSub, { recursive: true });
            await fs.promises.mkdir(structuredReportsSub, { recursive: true });
            const files = await fs.promises.readdir(folder).catch(() => []);
            for (const f of files) {
              const fp = path.join(folder, f);
              const st = await fs.promises.stat(fp).catch(() => null);
              if (st?.isFile()) {
                await fs.promises.copyFile(fp, path.join(destSub, f));
                await fs.promises.copyFile(fp, path.join(structuredReportsSub, f));
                filesCount += 1;
              }
            }
          }
        }
      }

      // 4. Optional user-selected important evidence screenshots
      const includeEvidence = Boolean(opts.includeEvidence);
      if (includeEvidence) {
        const evDest = path.join(backupDir, 'evidence', 'screenshots');
        await fs.promises.mkdir(evDest, { recursive: true });
        const selectedSet =
          opts.selectedEvidenceFiles && opts.selectedEvidenceFiles.length > 0
            ? new Set(opts.selectedEvidenceFiles.map((f) => path.basename(f)))
            : null;
        const evFiles = await fs.promises.readdir(dirs.evidenceScreenshots).catch(() => []);
        for (const f of evFiles) {
          if (selectedSet && !selectedSet.has(f)) continue;
          const fp = path.join(dirs.evidenceScreenshots, f);
          const st = await fs.promises.stat(fp).catch(() => null);
          if (st?.isFile()) {
            await fs.promises.copyFile(fp, path.join(evDest, f));
            filesCount += 1;
          }
        }
      }

      // 5. Original videos ONLY if explicitly enabled via option/env (never by default)
      if (includeOriginals && fs.existsSync(dirs.videosOriginals)) {
        const origDest = path.join(backupDir, 'videos', 'originals');
        await fs.promises.mkdir(origDest, { recursive: true });
        const origFiles = await fs.promises.readdir(dirs.videosOriginals).catch(() => []);
        for (const f of origFiles) {
          const fp = path.join(dirs.videosOriginals, f);
          const st = await fs.promises.stat(fp).catch(() => null);
          if (st?.isFile()) {
            await fs.promises.copyFile(fp, path.join(origDest, f));
            filesCount += 1;
          }
        }
      }

      const totalBytes = await sumDirectoryBytes(backupDir);
      const dataDrive = path.parse(dirs.root).root.toLowerCase();
      const backupDrive = path.parse(backupDir).root.toLowerCase();
      const sameDrive = dataDrive === backupDrive;

      const manifest: BackupManifest = {
        backupId,
        backupType,
        provider: 'local',
        createdAt: new Date().toISOString(),
        dbSha256,
        includesReports: includeReports,
        includesEvidence: includeEvidence,
        includesOriginals: includeOriginals,
        excludedOriginalsNote: includeOriginals
          ? 'Original video archive included per explicit configuration.'
          : 'Original and processed video files under ROADSHADOW_DATA/videos/ are intentionally excluded by default to prevent excessive storage consumption.',
        sameDriveWarning: sameDrive
          ? `Backup is stored on ${backupDrive || dirs.root}, the same physical drive as ROADSHADOW_DATA. Copy critical backups to an external USB drive or secondary disk to protect against hardware drive failure.`
          : `Backup stored on separate drive ${backupDrive}.`,
        filesCount,
        totalBytes,
        cloudUploaded: false,
        cloudObjectKey: null,
        cloudError: null,
      };

      const manifestStr = JSON.stringify(manifest, null, 2);
      await fs.promises.writeFile(path.join(backupDir, 'manifest.json'), manifestStr, 'utf8');
      await fs.promises.writeFile(path.join(metaSub, 'manifest.json'), manifestStr, 'utf8');

      // 6. Optional Cloud Backup Sync (ONLY if BACKUP_ENABLED=true and real credentials exist)
      let finalProvider = 'local';
      let finalStatus = 'Verified';
      let cloudError: string | null = null;
      let cloudObjectKey: string | null = null;

      if (cloudCfg.enabled && cloudProvider.isConfigured()) {
        this.progressState = {
          inProgress: true,
          backupId,
          progress: 80,
          stage: `Uploading & verifying snapshot with ${cloudProvider.providerName}...`,
          lastError: null,
        };
        try {
          const uploadedDb = await withRetry(
            () => cloudProvider.upload(dbSnapPath, `${backupId}/roadshadow.db`, dbSha256),
            2
          );
          const manifestSha = await computeFileSha256(path.join(backupDir, 'manifest.json'));
          await withRetry(
            () =>
              cloudProvider.upload(
                path.join(backupDir, 'manifest.json'),
                `${backupId}/manifest.json`,
                manifestSha
              ),
            2
          );
          finalProvider = cloudProvider.providerName;
          cloudObjectKey = uploadedDb.objectKey;
          manifest.provider = finalProvider;
          manifest.cloudUploaded = true;
          manifest.cloudObjectKey = cloudObjectKey;
          await fs.promises.writeFile(
            path.join(backupDir, 'manifest.json'),
            JSON.stringify(manifest, null, 2),
            'utf8'
          );
        } catch (cloudErr) {
          cloudError =
            cloudErr instanceof Error
              ? cloudErr.message
              : 'Cloud backup sync failed; local backup snapshot was preserved safely.';
          manifest.cloudError = cloudError;
          finalProvider = `${cloudProvider.providerName} (cloud failed · local ok)`;
          finalStatus = 'Local Verified · Cloud Failed';
          this.progressState.lastError = cloudError;
        }
      } else if (cloudCfg.enabled && !cloudProvider.isConfigured()) {
        cloudError = 'BACKUP_ENABLED=true but required BACKUP_* credentials/bucket are incomplete.';
        manifest.cloudError = cloudError;
        finalStatus = 'Local Verified · Cloud Unconfigured';
      }

      const row: SqliteBackupRow = {
        id: backupId,
        owner_id: opts.ownerId,
        backup_dir: backupDir,
        db_sha256: dbSha256,
        total_bytes: totalBytes,
        includes_reports: includeReports ? 1 : 0,
        includes_evidence: includeEvidence ? 1 : 0,
        verified: 1,
        status: finalStatus,
        notes: opts.notes || manifest.sameDriveWarning,
        created_at: manifest.createdAt,
        backup_type: backupType,
        provider: finalProvider,
        file_count: filesCount,
        backup_status: finalStatus,
        last_verified_at: manifest.createdAt,
        cloud_object_key: cloudObjectKey,
        error_message: cloudError,
      };
      this.dbService.insertBackupHistory(row);

      this.progressState = {
        inProgress: false,
        backupId,
        progress: 100,
        stage: finalStatus,
        lastError: cloudError,
      };
      return { ...row, manifest, sameDrive };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Backup creation failed';
      this.progressState = {
        inProgress: false,
        backupId,
        progress: 0,
        stage: 'failed',
        lastError: msg,
      };
      throw err;
    }
  }

  public async verifyBackup(backupId: string): Promise<{
    valid: boolean;
    backupId: string;
    checksumMatch: boolean;
    sqliteIntegrityOk: boolean;
    manifest?: BackupManifest;
    error?: string;
  }> {
    const row = this.dbService.getBackupById(backupId);
    const dir = row ? row.backup_dir : path.join(this.storage.getDirs().backups, path.basename(backupId));
    const manifestPath = path.join(dir, 'manifest.json');
    const dbSnapPath = path.join(dir, 'roadshadow.db');

    if (!fs.existsSync(manifestPath) || !fs.existsSync(dbSnapPath)) {
      if (row) {
        this.dbService.updateBackupVerification(
          backupId,
          false,
          'Verification Failed',
          'Backup snapshot or manifest.json is missing on disk.'
        );
      }
      return {
        valid: false,
        backupId,
        checksumMatch: false,
        sqliteIntegrityOk: false,
        error: 'Backup snapshot or manifest.json is missing on disk.',
      };
    }

    const manifest = JSON.parse(await fs.promises.readFile(manifestPath, 'utf8')) as BackupManifest;
    const actualSha = await computeFileSha256(dbSnapPath);
    const checksumMatch = actualSha === manifest.dbSha256;

    let sqliteIntegrityOk = false;
    let verifyDb: DatabaseSync | null = null;
    try {
      verifyDb = new DatabaseSync(dbSnapPath, { readOnly: true });
      const res = verifyDb.prepare('PRAGMA integrity_check;').get() as { integrity_check?: string };
      sqliteIntegrityOk = res?.integrity_check === 'ok';
    } catch {
      sqliteIntegrityOk = false;
    } finally {
      verifyDb?.close();
    }

    const valid = checksumMatch && sqliteIntegrityOk;
    const errMsg = !checksumMatch
      ? 'SHA-256 checksum mismatch'
      : !sqliteIntegrityOk
        ? 'SQLite PRAGMA integrity_check failed'
        : null;
    if (row) {
      this.dbService.updateBackupVerification(
        backupId,
        valid,
        valid ? 'Verified' : 'Verification Failed',
        errMsg
      );
    }

    return {
      valid,
      backupId,
      checksumMatch,
      sqliteIntegrityOk,
      manifest,
      ...(errMsg ? { error: errMsg } : {}),
    };
  }

  /** Reconciles SQLite video/report records against disk files & rebuilds missing thumbnails cleanly. */
  public async reconcileLibraryWithDisk(ffmpegExecutable?: string | null): Promise<LibraryReconciliationResult> {
    const videos = this.dbService.listAllVideosForReconciliation();
    const dirs = this.storage.getDirs();
    let originalsPresent = 0;
    let originalsMissing = 0;
    let processedPresent = 0;
    let processedMissing = 0;
    let thumbnailsRebuilt = 0;
    const missingFiles: LibraryReconciliationResult['missingFiles'] = [];

    for (const v of videos) {
      const origResolved = v.stored_filename
        ? this.storage.resolveOriginalVideo(v.stored_filename)
        : v.storage_path && fs.existsSync(v.storage_path)
          ? v.storage_path
          : null;
      const missingOriginal = !origResolved;
      if (missingOriginal) {
        originalsMissing += 1;
      } else {
        originalsPresent += 1;
      }

      const expectedProcessed = Boolean(v.annotated_video_path);
      const processedResolved = v.annotated_video_path
        ? fs.existsSync(v.annotated_video_path)
          ? v.annotated_video_path
          : this.storage.resolveProcessedVideo(path.basename(v.annotated_video_path))
        : null;
      const missingProcessed = expectedProcessed && !processedResolved;
      if (missingProcessed) {
        processedMissing += 1;
      } else if (processedResolved) {
        processedPresent += 1;
      }

      if (missingOriginal || missingProcessed) {
        missingFiles.push({
          videoId: v.id,
          fileName: v.file_name,
          missingOriginal,
          missingProcessed,
        });
        this.dbService.updateVideoMediaRecovery(v.id, {
          errorMessage: missingOriginal
            ? 'Original local video file missing from persistent storage (available backups did not contain bulky media).'
            : 'Processed annotated MP4 missing from disk; re-run local CV analysis from preserved original.',
        });
      }

      // Rebuild thumbnail if original exists on disk and thumbnail is missing
      const hasThumb =
        (v.poster_path && fs.existsSync(v.poster_path)) ||
        (v.poster_url && this.storage.resolveScreenshotOrThumbnail(path.basename(v.poster_url.split('?')[0])));

      if (origResolved && !hasThumb && ffmpegExecutable) {
        const thumbName = `${v.id}_thumb.jpg`;
        const outPath = path.join(dirs.videosThumbnails, thumbName);
        try {
          await execFileAsync(
            ffmpegExecutable,
            ['-y', '-ss', '0.3', '-i', origResolved, '-frames:v', '1', '-vf', 'scale=640:-2', '-q:v', '4', outPath],
            { timeout: 12000 }
          );
          if (fs.existsSync(outPath) && fs.statSync(outPath).size > 0) {
            this.dbService.updateVideoMediaRecovery(v.id, {
              posterPath: outPath,
              posterUrl: `/api/uploads/thumbnails/${encodeURIComponent(thumbName)}`,
              errorMessage: missingOriginal ? undefined : null,
            });
            thumbnailsRebuilt += 1;
          }
        } catch {
          // Leave missing thumbnail cleanly without aborting reconciliation
        }
      }
    }

    return {
      checkedAt: new Date().toISOString(),
      totalVideos: videos.length,
      originalsPresent,
      originalsMissing,
      processedPresent,
      processedMissing,
      thumbnailsRebuilt,
      missingFiles,
    };
  }

  public async restoreBackup(
    backupId: string,
    actorId: string,
    ffmpegExecutable?: string | null
  ): Promise<{
    restored: boolean;
    backupId: string;
    restoredReports: number;
    preRestoreBackupId: string;
    warning: string;
    reconciliation: LibraryReconciliationResult;
  }> {
    const verification = await this.verifyBackup(backupId);
    if (!verification.valid || !verification.manifest) {
      throw new Error(verification.error || 'Backup verification failed; restore aborted.');
    }

    // Create a safety snapshot before overwriting active DB (only if active DB passes basic readability)
    let preRestoreBackupId = 'skipped_corrupt_source';
    try {
      const health = this.dbService.getHealth();
      if (health.integrityOk) {
        const safety = await this.createBackup({
          ownerId: actorId,
          backupType: 'pre_restore',
          includeReports: true,
          includeEvidence: false,
          notes: `Pre-restore automatic safety snapshot before restoring ${backupId}`,
        });
        preRestoreBackupId = safety.id;
      }
    } catch {
      preRestoreBackupId = 'skipped_corrupt_source';
    }

    const row = this.dbService.getBackupById(backupId);
    const backupDir = row ? row.backup_dir : path.join(this.storage.getDirs().backups, path.basename(backupId));
    const snapDb = path.join(backupDir, 'roadshadow.db');
    const activeDbPath = this.dbService.getDatabasePath();

    // Close DB handle, swap main file + clear WAL/SHM, reopen safely
    this.dbService.close();
    try {
      await fs.promises.unlink(`${activeDbPath}-wal`).catch(() => {});
      await fs.promises.unlink(`${activeDbPath}-shm`).catch(() => {});
      await fs.promises.copyFile(snapDb, activeDbPath);
    } finally {
      this.dbService.reopenAt(activeDbPath);
    }

    // Restore reports artifacts if present
    let restoredReports = 0;
    const dirs = this.storage.getDirs();
    for (const [sub, targetDir] of [
      ['pdf', dirs.reportsPdf],
      ['csv', dirs.reportsCsv],
      ['json', dirs.reportsJson],
    ] as const) {
      const srcSub = path.join(backupDir, 'reports', sub);
      if (fs.existsSync(srcSub)) {
        const files = await fs.promises.readdir(srcSub).catch(() => []);
        for (const f of files) {
          await fs.promises.copyFile(path.join(srcSub, f), path.join(targetDir, f));
          restoredReports += 1;
        }
      }
    }

    const reconciliation = await this.reconcileLibraryWithDisk(ffmpegExecutable);

    return {
      restored: true,
      backupId,
      restoredReports,
      preRestoreBackupId,
      warning: verification.manifest.sameDriveWarning,
      reconciliation,
    };
  }
}
