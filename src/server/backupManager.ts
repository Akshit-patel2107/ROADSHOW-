import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  computeFileSha256,
  LocalFilesystemStorageProvider,
  sumDirectoryBytes,
} from './localStorageManager';
import { SqliteDatabaseService, type SqliteBackupRow } from './sqliteDb';

export interface BackupManifest {
  backupId: string;
  createdAt: string;
  dbSha256: string;
  includesReports: boolean;
  includesEvidence: boolean;
  excludedOriginalsNote: string;
  sameDriveWarning: string;
  filesCount: number;
  totalBytes: number;
}

export class BackupManager {
  private readonly projectRoot: string;
  private readonly storage: LocalFilesystemStorageProvider;
  private readonly dbService: SqliteDatabaseService;
  private autoTimer: ReturnType<typeof setInterval> | null = null;

  constructor(
    projectRoot: string,
    storage: LocalFilesystemStorageProvider,
    dbService: SqliteDatabaseService
  ) {
    this.projectRoot = projectRoot;
    this.storage = storage;
    this.dbService = dbService;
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
          includeReports: true,
          includeEvidence: false,
          notes: 'Scheduled automatic SQLite + configuration backup',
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
    includeReports?: boolean;
    includeEvidence?: boolean;
    selectedEvidenceFiles?: string[];
    notes?: string;
    customTargetDir?: string;
  }): Promise<SqliteBackupRow & { manifest: BackupManifest; sameDrive: boolean }> {
    const dirs = this.storage.getDirs();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupId = `bkp_${stamp}`;
    const baseBackupsDir = opts.customTargetDir ? path.resolve(opts.customTargetDir) : dirs.backups;
    const backupDir = path.join(baseBackupsDir, backupId);
    await fs.promises.mkdir(backupDir, { recursive: true });

    // 1. Atomic online SQLite snapshot via VACUUM INTO
    const dbSnapPath = path.join(backupDir, 'roadshadow.db');
    this.dbService.checkpointAndVacuumInto(dbSnapPath);
    const dbSha256 = await computeFileSha256(dbSnapPath);

    let filesCount = 1;
    // 2. Configuration files (never copy .env secrets!)
    const cfgDir = path.join(backupDir, 'config');
    await fs.promises.mkdir(cfgDir, { recursive: true });
    for (const cfgName of ['roadshadow-storage.config.json', 'firebase.json', '.firebaserc', '.env.example']) {
      const src = path.join(this.projectRoot, cfgName);
      if (fs.existsSync(src)) {
        await fs.promises.copyFile(src, path.join(cfgDir, cfgName));
        filesCount += 1;
      }
    }

    // 3. Reports
    const includeReports = opts.includeReports !== false;
    if (includeReports) {
      for (const [sub, folder] of [
        ['pdf', dirs.reportsPdf],
        ['csv', dirs.reportsCsv],
        ['json', dirs.reportsJson],
      ] as const) {
        if (fs.existsSync(folder)) {
          const destSub = path.join(backupDir, 'reports', sub);
          await fs.promises.mkdir(destSub, { recursive: true });
          const files = await fs.promises.readdir(folder).catch(() => []);
          for (const f of files) {
            const fp = path.join(folder, f);
            const st = await fs.promises.stat(fp).catch(() => null);
            if (st?.isFile()) {
              await fs.promises.copyFile(fp, path.join(destSub, f));
              filesCount += 1;
            }
          }
        }
      }
    }

    // 4. Optional user-selected important evidence (never bulk-copy original video archive)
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

    const totalBytes = await sumDirectoryBytes(backupDir);
    const dataDrive = path.parse(dirs.root).root.toLowerCase();
    const backupDrive = path.parse(backupDir).root.toLowerCase();
    const sameDrive = dataDrive === backupDrive;

    const manifest: BackupManifest = {
      backupId,
      createdAt: new Date().toISOString(),
      dbSha256,
      includesReports: includeReports,
      includesEvidence: includeEvidence,
      excludedOriginalsNote:
        'Original and processed video files under ROADSHADOW_DATA/videos/ are intentionally excluded from backups to prevent excessive storage consumption.',
      sameDriveWarning: sameDrive
        ? `Backup is stored on ${backupDrive || dirs.root}, the same physical drive as ROADSHADOW_DATA. Copy critical backups to an external USB drive or secondary disk to protect against hardware drive failure.`
        : `Backup stored on separate drive ${backupDrive}.`,
      filesCount,
      totalBytes,
    };

    await fs.promises.writeFile(
      path.join(backupDir, 'manifest.json'),
      JSON.stringify(manifest, null, 2),
      'utf8'
    );

    const row: SqliteBackupRow = {
      id: backupId,
      owner_id: opts.ownerId,
      backup_dir: backupDir,
      db_sha256: dbSha256,
      total_bytes: totalBytes,
      includes_reports: includeReports ? 1 : 0,
      includes_evidence: includeEvidence ? 1 : 0,
      verified: 1,
      status: 'Verified',
      notes: opts.notes || manifest.sameDriveWarning,
      created_at: manifest.createdAt,
    };
    this.dbService.insertBackupHistory(row);

    return { ...row, manifest, sameDrive };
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

    return {
      valid: checksumMatch && sqliteIntegrityOk,
      backupId,
      checksumMatch,
      sqliteIntegrityOk,
      manifest,
      ...(!(checksumMatch && sqliteIntegrityOk)
        ? { error: !checksumMatch ? 'SHA-256 checksum mismatch' : 'SQLite PRAGMA integrity_check failed' }
        : {}),
    };
  }

  public async restoreBackup(backupId: string, actorId: string): Promise<{
    restored: boolean;
    backupId: string;
    restoredReports: number;
    preRestoreBackupId: string;
    warning: string;
  }> {
    const verification = await this.verifyBackup(backupId);
    if (!verification.valid || !verification.manifest) {
      throw new Error(verification.error || 'Backup verification failed; restore aborted.');
    }

    // Create a safety snapshot before overwriting active DB
    const safety = await this.createBackup({
      ownerId: actorId,
      includeReports: true,
      includeEvidence: false,
      notes: `Pre-restore automatic safety snapshot before restoring ${backupId}`,
    });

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

    return {
      restored: true,
      backupId,
      restoredReports,
      preRestoreBackupId: safety.id,
      warning: verification.manifest.sameDriveWarning,
    };
  }
}
