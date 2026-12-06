export type StorageMode = 'local' | 'cloud';
export type DatabaseMode = 'sqlite' | 'firestore';
export type ProcessingMode = 'local' | 'cloud';
export type AuthMode = 'hybrid' | 'local' | 'firebase';

export interface PlatformRuntimeModes {
  storageMode: StorageMode;
  databaseMode: DatabaseMode;
  processingMode: ProcessingMode;
  authMode: AuthMode;
  remoteAccessEnabled: boolean;
}

export interface StorageBreakdown {
  rootDir: string;
  driveRoot: string;
  totalDiskBytes: number;
  freeDiskBytes: number;
  availableDiskBytes: number;
  usedDiskBytes: number;
  diskUsagePercent: number;
  freePercent: number;
  roadshadowTotalBytes: number;
  originalsBytes: number;
  processedBytes: number;
  thumbnailsBytes: number;
  incidentClipsBytes: number;
  temporaryBytes: number;
  archivedBytes: number;
  reportsBytes: number;
  evidenceBytes: number;
  databaseBytes: number;
  backupsBytes: number;
  logsBytes: number;
  exportsBytes: number;
  warningLevel: 'ok' | 'warning' | 'critical';
  warningMessage: string | null;
}

export interface StorageProvider {
  readonly mode: StorageMode;
  getRootDir(): string;
  setRootDir(newRootDir: string): Promise<StorageBreakdown>;
  ensureLayout(): void;
  getStorageTelemetry(): Promise<StorageBreakdown>;
  hasSufficientSpace(requiredBytes: number): Promise<{
    ok: boolean;
    availableBytes: number;
    requiredBytes: number;
    usagePercent: number;
    reason?: string;
  }>;
  promoteTempVideoToOriginal(
    tempFilePath: string,
    videoId: string,
    originalFilename: string
  ): Promise<{ storedFilename: string; originalPath: string; sha256: string; sizeBytes: number }>;
  saveProcessedVideo(videoId: string, bytes: Buffer): Promise<{ fileName: string; fullPath: string }>;
  saveEvidenceScreenshot(fileName: string, bytes: Buffer): Promise<{ fileName: string; fullPath: string }>;
  cleanupTemporaryFiles(): Promise<{ removedFiles: number; freedBytes: number }>;
}

export interface ReportStorageProvider {
  readonly mode: StorageMode;
  saveReportArtifact(
    reportId: string,
    format: 'pdf' | 'csv' | 'json',
    content: Buffer | string
  ): Promise<{ fileName: string; fullPath: string; sizeBytes: number }>;
  resolveReportArtifact(reportId: string, format: 'pdf' | 'csv' | 'json'): string | null;
}

export interface DatabaseProvider {
  readonly mode: DatabaseMode;
  getDatabasePath(): string;
  getHealth(): {
    mode: DatabaseMode;
    status: 'ok' | 'error';
    path: string;
    sizeBytes: number;
    walMode: boolean;
    foreignKeysEnabled: boolean;
    integrityOk: boolean;
    tables: Record<string, number>;
  };
}

export interface ProcessingProvider {
  readonly mode: ProcessingMode;
  getQueueSummary(): {
    mode: ProcessingMode;
    maxConcurrent: number;
    activeJobId: string | null;
    queuedJobIds: string[];
  };
}

export interface AuthProvider {
  readonly mode: AuthMode;
  supportsLocalAuth(): boolean;
  supportsFirebaseAuth(): boolean;
}

export function resolveRuntimeModes(): PlatformRuntimeModes {
  const storageRaw = (process.env.STORAGE_MODE || 'local').toLowerCase();
  const dbRaw = (process.env.DATABASE_MODE || 'sqlite').toLowerCase();
  const procRaw = (process.env.PROCESSING_MODE || 'local').toLowerCase();
  const authRaw = (process.env.AUTH_MODE || 'hybrid').toLowerCase();
  const remoteRaw = (process.env.REMOTE_ACCESS || 'false').toLowerCase();

  return {
    storageMode: storageRaw === 'cloud' ? 'cloud' : 'local',
    databaseMode: dbRaw === 'firestore' ? 'firestore' : 'sqlite',
    processingMode: procRaw === 'cloud' ? 'cloud' : 'local',
    authMode: authRaw === 'local' || authRaw === 'firebase' ? authRaw : 'hybrid',
    remoteAccessEnabled: remoteRaw === 'true' || remoteRaw === '1',
  };
}
