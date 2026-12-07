import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Cpu,
  Database,
  FolderCog,
  Globe,
  HardDrive,
  History,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Wrench,
  XCircle,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { roadshadowFetch } from '../lib/apiClient';
import { ConfirmDialog } from '../components/ToastContainer';

interface StorageTelemetry {
  rootDir: string;
  driveRoot: string;
  totalDiskBytes: number;
  freeDiskBytes: number;
  availableDiskBytes: number;
  usedDiskBytes: number;
  diskUsagePercent: number;
  freePercent?: number;
  roadshadowTotalBytes: number;
  originalsBytes: number;
  processedBytes: number;
  thumbnailsBytes?: number;
  incidentClipsBytes?: number;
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

interface BackupRecord {
  id: string;
  backup_dir: string;
  db_sha256: string;
  total_bytes: number;
  includes_reports: number;
  includes_evidence: number;
  verified: number;
  status: string;
  notes: string | null;
  created_at: string;
  backup_type?: string;
  provider?: string;
  file_count?: number;
  backup_status?: string;
  last_verified_at?: string | null;
  error_message?: string | null;
}

interface CloudBackupStatus {
  enabled: boolean;
  configured: boolean;
  provider: string | null;
  bucket: string | null;
  region: string | null;
  prefix: string;
  endpointConfigured: boolean;
  includeOriginals: boolean;
  lastCloudBackupAt: string | null;
  lastCloudStatus: string | null;
  lastCloudError: string | null;
  backedUpRecordCount: number;
}

interface LibraryReconciliationSummary {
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

interface SystemHealthResponse {
  modes: {
    storageMode: string;
    databaseMode: string;
    processingMode: string;
    authMode: string;
    remoteAccessEnabled: boolean;
  };
  storage: StorageTelemetry;
  database: {
    mode: string;
    status: 'ok' | 'error';
    path: string;
    sizeBytes: number;
    walMode: boolean;
    foreignKeysEnabled: boolean;
    integrityOk: boolean;
    tables: Record<string, number>;
  };
  queue: {
    mode: string;
    maxConcurrent: number;
    activeJobId: string | null;
    queuedJobIds: string[];
  };
  cvWorker: {
    status: string;
    workerReachable: boolean;
    modelVersion: string | null;
    device?: string | null;
    message: string;
  };
  hardware: {
    platform: string;
    arch: string;
    cpuCount: number;
    totalMemoryMb: number;
    freeMemoryMb: number;
    processingDevicePreference: 'auto' | 'cpu' | 'cuda';
  };
  tunnel: {
    enabledByEnv: boolean;
    binaryAvailable: boolean;
    binaryPath: string | null;
    status: 'disabled' | 'starting' | 'connected' | 'unavailable' | 'error';
    publicUrl: string | null;
    lastError: string | null;
    startedAt: string | null;
    limitations: string[];
  };
  backups: {
    history: BackupRecord[];
    lastBackup: BackupRecord | null;
    autoBackupEnabled: boolean;
    progress?: {
      inProgress: boolean;
      backupId: string | null;
      progress: number;
      stage: string;
      lastError: string | null;
    };
  };
  cloudBackup?: CloudBackupStatus;
  reconciliation?: LibraryReconciliationSummary;
  userVideoCount?: number;
  artifacts: {
    processedFiles: string[];
    tempFilesCount: number;
    screenshotFilesCount: number;
  };
  recentErrors: Array<{ timestamp: string; message: string }>;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  return `${val.toFixed(i >= 2 ? 2 : 0)} ${units[i]}`;
}

export function SystemHealthPage() {
  const {
    currentUser,
    isDemoMode,
    videos,
    processingJobs,
    settings,
    refreshWorkspaceFromServer,
    pushToast,
  } = useRoadshadow();

  const [health, setHealth] = useState<SystemHealthResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [customRoot, setCustomRoot] = useState('');
  const [savingRoot, setSavingRoot] = useState(false);
  const [cleaningTemp, setCleaningTemp] = useState(false);
  const [selectedProcessed, setSelectedProcessed] = useState<string[]>([]);
  const [devicePref, setDevicePref] = useState<'auto' | 'cpu' | 'cuda'>('auto');
  const [savingDevice, setSavingDevice] = useState(false);
  const [backupEvidence, setBackupEvidence] = useState(false);
  const [backupBusy, setBackupBusy] = useState(false);
  const [reconcileBusy, setReconcileBusy] = useState(false);
  const [tunnelBusy, setTunnelBusy] = useState(false);
  const [restoreConfirmId, setRestoreConfirmId] = useState<string | null>(null);
  const [opsDiag, setOpsDiag] = useState<{
    checkedAt: string;
    models: { cocoYolov8nAvailable: boolean; rdd2022DamageModelAvailable: boolean; cvWorkerReachable: boolean };
    sourceBreakdown: Record<string, number>;
    geminiConfigured: boolean;
    overview?: { processingJobsRunning: number; openIncidents: number; overdueInspectionTasks: number };
  } | null>(null);

  const loadHealth = useCallback(
    async (force = false) => {
      setLoading(true);
      try {
        const resp = await roadshadowFetch(`/api/system/health${force ? '?refresh=1' : ''}`, {
          isDemoMode,
          demoRole: currentUser?.role,
        });
        if (!resp.ok) {
          throw new Error('Unable to load system health telemetry.');
        }
        const data = (await resp.json()) as SystemHealthResponse;
        setHealth(data);
        setCustomRoot(data.storage.rootDir);
        setDevicePref(data.hardware.processingDevicePreference || 'auto');

        const opsResp = await roadshadowFetch(`/api/phase6/system-health${force ? '?refresh=1' : ''}`, {
          isDemoMode,
          demoRole: currentUser?.role,
        }).catch(() => null);
        if (opsResp && opsResp.ok) {
          setOpsDiag(await opsResp.json());
        }
      } catch (err) {
        pushToast({
          type: 'error',
          title: 'Telemetry Load Error',
          description: err instanceof Error ? err.message : 'Server unreachable.',
        });
      } finally {
        setLoading(false);
      }
    },
    [isDemoMode, currentUser?.role, pushToast]
  );

  useEffect(() => {
    void loadHealth(false);
  }, [loadHealth]);

  const handleSaveRootDir = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customRoot.trim()) return;
    setSavingRoot(true);
    try {
      const resp = await roadshadowFetch('/api/system/storage-root', {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rootDir: customRoot.trim() }),
      });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || 'Could not switch storage directory.');
      pushToast({
        type: 'success',
        title: 'Storage Directory Updated',
        description: body.storage?.rootDir || customRoot,
      });
      await loadHealth(false);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Storage Path Rejected',
        description: err instanceof Error ? err.message : 'Check folder permissions.',
      });
    } finally {
      setSavingRoot(false);
    }
  };

  const handleCleanTemp = async () => {
    setCleaningTemp(true);
    try {
      const resp = await roadshadowFetch('/api/system/cleanup', {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ temporary: true }),
      });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || 'Cleanup failed.');
      pushToast({
        type: 'success',
        title: 'Temporary Storage Cleaned',
        description: `Removed ${body.removedFiles || 0} temp file(s), freed ${formatBytes(body.freedBytes || 0)}. Original videos untouched.`,
      });
      await loadHealth(false);
    } catch (err) {
      pushToast({ type: 'error', title: 'Cleanup Error', description: err instanceof Error ? err.message : 'Failed' });
    } finally {
      setCleaningTemp(false);
    }
  };

  const handleCleanSelectedProcessed = async () => {
    if (selectedProcessed.length === 0) return;
    setCleaningTemp(true);
    try {
      const resp = await roadshadowFetch('/api/system/cleanup', {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ processedFilenames: selectedProcessed }),
      });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || 'Selective cleanup failed.');
      setSelectedProcessed([]);
      pushToast({
        type: 'info',
        title: 'Selected Processed Outputs Removed',
        description: `Freed ${formatBytes(body.freedBytes || 0)}. Original source videos preserved.`,
      });
      await loadHealth(false);
    } catch (err) {
      pushToast({ type: 'error', title: 'Cleanup Error', description: err instanceof Error ? err.message : 'Failed' });
    } finally {
      setCleaningTemp(false);
    }
  };

  const handleSaveDevicePref = async (nextDevice: 'auto' | 'cpu' | 'cuda') => {
    setDevicePref(nextDevice);
    setSavingDevice(true);
    try {
      await roadshadowFetch('/api/workspace/settings', {
        method: 'PUT',
        isDemoMode,
        demoRole: currentUser?.role,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          riskBands: settings.riskBands,
          maxUploadMb: settings.maxUploadMb,
          processingDevice: nextDevice,
        }),
      });
      pushToast({ type: 'success', title: `Processing Device Preference: ${nextDevice.toUpperCase()}` });
      await loadHealth(false);
    } catch {
      pushToast({ type: 'error', title: 'Could not update processing device preference.' });
    } finally {
      setSavingDevice(false);
    }
  };

  const handleCreateBackup = async () => {
    setBackupBusy(true);
    try {
      const resp = await roadshadowFetch('/api/system/backups', {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          includeReports: true,
          includeEvidence: backupEvidence,
        }),
      });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || 'Backup creation failed.');
      pushToast({
        type: 'success',
        title: 'Verified SQLite & Config Backup Created',
        description: `Saved to ${body.backup?.backup_dir || 'backups/'}`,
      });
      await loadHealth(false);
    } catch (err) {
      pushToast({ type: 'error', title: 'Backup Failed', description: err instanceof Error ? err.message : 'Error' });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleVerifyBackup = async (backupId: string) => {
    try {
      const resp = await roadshadowFetch(`/api/system/backups/${encodeURIComponent(backupId)}/verify`, {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
      });
      const res = await resp.json();
      if (res.valid) {
        pushToast({
          type: 'success',
          title: 'Backup Integrity Verified',
          description: 'SHA-256 checksum and SQLite PRAGMA integrity_check both passed.',
        });
      } else {
        pushToast({
          type: 'error',
          title: 'Backup Verification Failed',
          description: res.error || 'Checksum or SQLite integrity failed.',
        });
      }
    } catch {
      pushToast({ type: 'error', title: 'Verification request failed.' });
    }
  };

  const handleConfirmRestore = async () => {
    if (!restoreConfirmId) return;
    const id = restoreConfirmId;
    setRestoreConfirmId(null);
    try {
      const resp = await roadshadowFetch(`/api/system/backups/${encodeURIComponent(id)}/restore`, {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
      });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || 'Restore failed.');
      pushToast({
        type: 'success',
        title: 'Database & Reports Restored',
        description: `Safety snapshot ${body.preRestoreBackupId} saved. Reconciled ${body.reconciliation?.originalsPresent ?? 0} original(s), ${body.reconciliation?.originalsMissing ?? 0} missing, ${body.reconciliation?.thumbnailsRebuilt ?? 0} thumbnail(s) rebuilt.`,
      });
      await refreshWorkspaceFromServer();
      await loadHealth(false);
    } catch (err) {
      pushToast({ type: 'error', title: 'Restore Error', description: err instanceof Error ? err.message : 'Failed' });
    }
  };

  const handleReconcileLibrary = async () => {
    setReconcileBusy(true);
    try {
      const resp = await roadshadowFetch('/api/system/reconcile', {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
      });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || 'Library reconciliation failed.');
      const rec = body.reconciliation as LibraryReconciliationSummary | undefined;
      pushToast({
        type: rec && (rec.originalsMissing > 0 || rec.processedMissing > 0) ? 'warning' : 'success',
        title: 'Library Reconciliation Completed',
        description: rec
          ? `Checked ${rec.totalVideos} video(s): ${rec.originalsPresent} originals present, ${rec.originalsMissing} missing, ${rec.thumbnailsRebuilt} thumbnail(s) rebuilt.`
          : 'Reconciliation completed.',
      });
      await refreshWorkspaceFromServer();
      await loadHealth(false);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Reconciliation Error',
        description: err instanceof Error ? err.message : 'Failed to reconcile files.',
      });
    } finally {
      setReconcileBusy(false);
    }
  };

  const handleTunnelToggle = async (action: 'start' | 'stop') => {
    setTunnelBusy(true);
    try {
      const resp = await roadshadowFetch(`/api/system/tunnel/${action}`, {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
      });
      const body = await resp.json().catch(() => ({}));
      if (!resp.ok) throw new Error(body.error || 'Tunnel command failed.');
      await loadHealth(false);
    } catch (err) {
      pushToast({ type: 'error', title: 'Remote Access Notice', description: err instanceof Error ? err.message : 'Error' });
    } finally {
      setTunnelBusy(false);
    }
  };

  const isAdmin = currentUser?.role === 'ADMINISTRATOR';
  const savedVideoCount = Math.max(videos.length, health?.database.tables.videos || 0);
  const processedVideoCount = Math.max(
    videos.filter((v) => v.status === 'Completed').length,
    health?.artifacts.processedFiles.length || 0
  );
  const jobsCount = Math.max(processingJobs.length, health?.database.tables.processing_jobs || 0);

  return (
    <div className="w-full min-w-0 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[#344B45]">Storage &amp; System Health</h1>
          <p className="text-sm text-[#52645C] mt-1">
            Local-first disk telemetry (<span className="font-mono text-[#344B45]">ROADSHADOW_DATA</span>), SQLite WAL database health, sequential CV queue, verified backups, and optional Quick Tunnel.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadHealth(true)}
          disabled={loading}
          data-testid="refresh-system-health-btn"
          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#FFFFFF] hover:bg-[#D5E0D0] border border-[#DCE5DC] rounded-md text-xs font-medium text-[#344B45] shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#398B78] ${loading ? 'animate-spin' : ''}`} />
          Refresh Storage &amp; Health
        </button>
      </div>

      {/* Warning Banners (Disk <10%, Disk <20%, DB errors, Missing Files, Backup Failures, Cloud Unavailable) */}
      {health && !health.database.integrityOk && (
        <div role="alert" className="p-4 rounded-xl bg-[#D97868]/12 border border-[#D97868]/50 flex items-start gap-3">
          <XCircle className="w-5 h-5 text-[#D97868] shrink-0 mt-0.5" />
          <div className="text-xs text-[#344B45]">
            <p className="font-semibold text-[#D97868]">SQLite Database Integrity Error</p>
            <p className="mt-0.5">Active database failed integrity check or is unavailable. Use Database Backup &amp; Recovery below to restore a verified snapshot.</p>
          </div>
        </div>
      )}
      {health?.storage.warningLevel === 'critical' && (
        <div role="alert" className="p-4 rounded-xl bg-[#D97868]/10 border border-[#D97868]/50 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-[#D97868] shrink-0 mt-0.5" />
          <div className="text-xs text-[#344B45]">
            <p className="font-semibold text-[#D97868]">Critical Storage Warning (Below 10% Free Space)</p>
            <p className="mt-0.5">{health.storage.warningMessage}</p>
          </div>
        </div>
      )}
      {health?.storage.warningLevel === 'warning' && (
        <div role="alert" className="p-4 rounded-xl bg-[#E9B94D]/15 border border-[#E9B94D]/50 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-[#E9B94D] shrink-0 mt-0.5" />
          <div className="text-xs text-[#344B45]">
            <p className="font-semibold text-[#344B45]">Low Disk Space Warning (Below 20% Free Space)</p>
            <p className="mt-0.5">{health.storage.warningMessage}</p>
          </div>
        </div>
      )}
      {health?.reconciliation &&
        (health.reconciliation.originalsMissing > 0 || health.reconciliation.processedMissing > 0) && (
          <div role="alert" className="p-4 rounded-xl bg-[#E9B94D]/15 border border-[#E9B94D]/50 flex items-start justify-between gap-3">
            <div className="flex items-start gap-3 text-xs text-[#344B45]">
              <AlertTriangle className="w-5 h-5 text-[#E9B94D] shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-[#344B45]">
                  Missing Video File(s) Detected ({health.reconciliation.originalsMissing} original, {health.reconciliation.processedMissing} processed)
                </p>
                <p className="mt-0.5">
                  SQLite references media not present on disk: {health.reconciliation.missingFiles.map((f) => f.fileName).slice(0, 5).join(', ')}. Missing files are never fabricated or silently erased.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleReconcileLibrary()}
              disabled={reconcileBusy}
              className="px-3 py-1.5 rounded bg-[#FFFFFF] border border-[#DCE5DC] text-xs font-semibold text-[#344B45] shrink-0"
            >
              Reconcile
            </button>
          </div>
        )}
      {health?.backups.lastBackup &&
        (health.backups.lastBackup.status.toLowerCase().includes('fail') ||
          Boolean(health.backups.lastBackup.error_message)) && (
          <div role="alert" className="p-4 rounded-xl bg-[#D97868]/10 border border-[#D97868]/40 flex items-start gap-3 text-xs text-[#344B45]">
            <ShieldAlert className="w-5 h-5 text-[#D97868] shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-[#D97868]">Latest Backup Notice ({health.backups.lastBackup.status})</p>
              <p className="mt-0.5">{health.backups.lastBackup.error_message || 'Verify disk and cloud target health.'}</p>
            </div>
          </div>
        )}
      {health?.cloudBackup?.enabled && !health.cloudBackup.configured && (
        <div role="alert" className="p-4 rounded-xl bg-[#E9B94D]/15 border border-[#E9B94D]/50 flex items-start gap-3 text-xs text-[#344B45]">
          <Cloud className="w-5 h-5 text-[#E9B94D] shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold text-[#344B45]">Cloud Backup Provider Unavailable / Incomplete Configuration</p>
            <p className="mt-0.5">BACKUP_ENABLED=true is set, but BACKUP_PROVIDER, BACKUP_BUCKET, or credentials are incomplete. Local storage and SQLite backups continue normally.</p>
          </div>
        </div>
      )}

      {/* Top Real Filesystem KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-4">
          <div className="flex items-center justify-between text-xs text-[#52645C]">
            <span>Drive Capacity ({health?.storage.driveRoot || 'Local'})</span>
            <HardDrive className="w-4 h-4 text-[#398B78]" />
          </div>
          <p className="text-xl font-bold font-mono text-[#344B45] mt-2">
            {health ? formatBytes(health.storage.totalDiskBytes) : '—'}
          </p>
          <p className="text-xs text-[#52645C] mt-1">
            Available: <strong className="text-[#398B78] font-mono">{health ? formatBytes(health.storage.availableDiskBytes) : '—'}</strong> ({health?.storage.diskUsagePercent ?? 0}% used)
          </p>
          <div className="w-full h-2 rounded-full bg-[#EDF4EC] overflow-hidden mt-2.5">
            <div
              className={`h-full ${
                (health?.storage.diskUsagePercent ?? 0) >= 90
                  ? 'bg-[#D97868]'
                  : (health?.storage.diskUsagePercent ?? 0) >= 80
                    ? 'bg-[#E9B94D]'
                    : 'bg-[#398B78]'
              }`}
              style={{ width: `${Math.min(100, health?.storage.diskUsagePercent ?? 0)}%` }}
            />
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-4">
          <div className="flex items-center justify-between text-xs text-[#52645C]">
            <span>ROADSHOW Storage Consumption</span>
            <FolderCog className="w-4 h-4 text-[#398B78]" />
          </div>
          <p className="text-xl font-bold font-mono text-[#344B45] mt-2">
            {health ? formatBytes(health.storage.roadshadowTotalBytes) : '—'}
          </p>
          <p className="text-xs text-[#52645C] mt-1">
            Originals: <strong className="text-[#344B45] font-mono">{health ? formatBytes(health.storage.originalsBytes) : '—'}</strong> · Processed: <strong className="text-[#344B45] font-mono">{health ? formatBytes(health.storage.processedBytes) : '—'}</strong>
          </p>
          <p className="text-[11px] text-[#52645C] mt-1">
            Reports &amp; Evidence: {health ? formatBytes(health.storage.reportsBytes + health.storage.evidenceBytes) : '—'} · Temp: {health ? formatBytes(health.storage.temporaryBytes) : '—'}
          </p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-4">
          <div className="flex items-center justify-between text-xs text-[#52645C]">
            <span>Library &amp; Jobs</span>
            <Activity className="w-4 h-4 text-[#398B78]" />
          </div>
          <p className="text-xl font-bold font-mono text-[#344B45] mt-2">
            {savedVideoCount} Video(s)
          </p>
          <p className="text-xs text-[#52645C] mt-1">
            Processed Annotated: <strong className="font-mono text-[#344B45]">{processedVideoCount}</strong>
          </p>
          <p className="text-[11px] text-[#52645C] mt-1">
            Analysis Jobs: <strong className="font-mono text-[#344B45]">{jobsCount}</strong> · Queue Active: <strong className="font-mono text-[#398B78]">{health?.queue.activeJobId ? '1' : '0'}</strong>
          </p>
        </div>

        <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-4">
          <div className="flex items-center justify-between text-xs text-[#52645C]">
            <span>SQLite Database</span>
            <Database className="w-4 h-4 text-[#398B78]" />
          </div>
          <p className="text-xl font-bold text-[#344B45] mt-2 flex items-center gap-1.5">
            {health?.database.integrityOk ? (
              <CheckCircle2 className="w-5 h-5 text-[#398B78]" />
            ) : (
              <XCircle className="w-5 h-5 text-[#D97868]" />
            )}
            <span>{health?.database.integrityOk ? 'Healthy (WAL)' : 'Check Failed'}</span>
          </p>
          <p className="text-xs text-[#52645C] mt-1 font-mono">
            Size: {health ? formatBytes(health.database.sizeBytes) : '—'} · FK: {health?.database.foreignKeysEnabled ? 'ON' : 'OFF'}
          </p>
          <p className="text-[11px] text-[#52645C] mt-1 truncate" title={health?.database.path}>
            {health?.database.path || '—'}
          </p>
        </div>
      </div>

      {/* Storage Location + Manual Cleanup + Processing Queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-6 bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#344B45]">Storage Directory &amp; Safe Cleanup</h2>
          <form onSubmit={handleSaveRootDir} className="space-y-2.5">
            <label htmlFor="storage-root-input" className="block text-xs text-[#52645C]">
              Active <span className="font-mono text-[#344B45]">ROADSHADOW_DATA</span> Folder (supports secondary drives e.g. <span className="font-mono">D:\ROADSHADOW_DATA</span>)
            </label>
            <div className="flex gap-2">
              <input
                id="storage-root-input"
                type="text"
                value={customRoot}
                onChange={(e) => setCustomRoot(e.target.value)}
                className="flex-1 bg-[#F5F8F2] border border-[#DCE5DC] rounded-md px-3 py-2 text-xs font-mono text-[#344B45]"
              />
              <button
                type="submit"
                disabled={savingRoot}
                className="px-3.5 py-2 bg-[#E9B94D] hover:bg-[#DBA738] disabled:opacity-50 text-[#344B45] border border-[#CFA032] text-xs font-medium rounded-full shrink-0"
              >
                {savingRoot ? 'Applying...' : 'Apply Path'}
              </button>
            </div>
          </form>

          <div className="pt-3 border-t border-[#DCE5DC] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-[#344B45]">Temporary Upload Staging</p>
                <p className="text-[11px] text-[#52645C]">
                  {health?.artifacts.tempFilesCount ?? 0} temp file(s) ({health ? formatBytes(health.storage.temporaryBytes) : '0 B'}). Original videos are never auto-deleted.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCleanTemp}
                disabled={cleaningTemp}
                className="px-3 py-1.5 bg-[#EDF4EC] hover:bg-[#D5E0D0] border border-[#DCE5DC] text-xs font-medium text-[#344B45] rounded-md shrink-0"
              >
                Clean Temp Files
              </button>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <p className="text-xs font-semibold text-[#344B45]">
                  Processed Annotated Outputs ({health?.artifacts.processedFiles.length ?? 0})
                </p>
                {selectedProcessed.length > 0 && (
                  <button
                    type="button"
                    onClick={handleCleanSelectedProcessed}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#D97868] hover:underline"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Delete Selected ({selectedProcessed.length})
                  </button>
                )}
              </div>
              <div className="max-h-36 overflow-y-auto rounded-md border border-[#DCE5DC] bg-[#F5F8F2] p-2 space-y-1 text-xs">
                {!health || health.artifacts.processedFiles.length === 0 ? (
                  <p className="text-[#52645C] text-[11px]">No processed annotated videos currently stored.</p>
                ) : (
                  health.artifacts.processedFiles.map((f) => (
                    <label key={f} className="flex items-center gap-2 text-[#344B45] font-mono text-[11px] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedProcessed.includes(f)}
                        onChange={(e) =>
                          setSelectedProcessed((prev) =>
                            e.target.checked ? [...prev, f] : prev.filter((x) => x !== f)
                          )
                        }
                      />
                      <span className="truncate">{f}</span>
                    </label>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>

        {/* CV Worker, Hardware & Sequential Queue */}
        <div className="lg:col-span-6 bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#344B45]">Processing Queue &amp; Hardware Engine</h2>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
              <p className="text-[#52645C]">YOLOv8 + ByteTrack Worker</p>
              <p className="font-semibold text-[#344B45] mt-1 flex items-center gap-1.5">
                {health?.cvWorker.workerReachable ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#398B78]" />
                ) : (
                  <AlertTriangle className="w-3.5 h-3.5 text-[#E9B94D]" />
                )}
                <span>{health?.cvWorker.workerReachable ? 'Connected' : 'Offline'}</span>
              </p>
              <p className="text-[11px] text-[#52645C] mt-0.5 truncate">
                {health?.cvWorker.modelVersion || 'Unconfigured'} · {health?.cvWorker.device || 'cpu'}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
              <p className="text-[#52645C]">Sequential Queue</p>
              <p className="font-semibold font-mono text-[#344B45] mt-1">
                Active: {health?.queue.activeJobId ? health.queue.activeJobId.slice(0, 14) : 'Idle'}
              </p>
              <p className="text-[11px] text-[#52645C] mt-0.5">
                Waiting: {health?.queue.queuedJobIds.length ?? 0} · Concurrency: {health?.queue.maxConcurrent ?? 1}
              </p>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC] space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-medium text-[#344B45] flex items-center gap-1.5">
                <Cpu className="w-4 h-4 text-[#398B78]" />
                Compute Device Preference ({health?.hardware.cpuCount ?? 0} CPU cores, {Math.round((health?.hardware.totalMemoryMb ?? 0) / 1024)} GB RAM)
              </span>
              {savingDevice && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#398B78]" />}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {(['auto', 'cpu', 'cuda'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => void handleSaveDevicePref(mode)}
                  className={`py-1.5 rounded-md border text-xs font-medium uppercase ${
                    devicePref === mode
                      ? 'bg-[#398B78] border-[#398B78] text-white'
                      : 'bg-[#FFFFFF] border-[#DCE5DC] text-[#344B45] hover:border-[#B9D9CC]'
                  }`}
                >
                  {mode === 'auto' ? 'Auto Detect' : mode}
                </button>
              ))}
            </div>
          </div>

          <div className="text-xs text-[#52645C] space-y-1">
            <p className="font-semibold text-[#344B45]">Modular Cloud-Ready Provider Modes</p>
            <p className="font-mono text-[11px]">
              STORAGE_MODE={health?.modes.storageMode || 'local'} · DATABASE_MODE={health?.modes.databaseMode || 'sqlite'} · PROCESSING_MODE={health?.modes.processingMode || 'local'} · REMOTE_ACCESS={String(health?.modes.remoteAccessEnabled ?? false)}
            </p>
          </div>
        </div>
      </div>

      {/* Backups & Recovery + Optional Cloudflare Quick Tunnel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#344B45] flex items-center gap-2">
                <History className="w-4 h-4 text-[#398B78]" />
                Database Backup &amp; Recovery
              </h2>
              <p className="text-xs text-[#52645C]">
                Backs up SQLite database (<span className="font-mono">VACUUM INTO</span>), configuration, and reports. Never duplicates bulky original videos.
              </p>
            </div>
            <button
              type="button"
              disabled={backupBusy}
              onClick={handleCreateBackup}
              data-testid="create-backup-btn"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-[#E9B94D] hover:bg-[#DBA738] disabled:opacity-50 text-[#344B45] border border-[#CFA032] text-xs font-medium rounded-full"
            >
              {backupBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              Create Backup Now
            </button>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[#344B45] cursor-pointer">
            <input
              type="checkbox"
              checked={backupEvidence}
              onChange={(e) => setBackupEvidence(e.target.checked)}
            />
            <span>Include incident evidence screenshots in backup</span>
          </label>

          <div className="p-3 rounded-lg bg-[#E9B94D]/15 border border-[#E9B94D]/40 text-xs text-[#344B45] flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-[#E9B94D] shrink-0 mt-0.5" />
            <span>
              <strong>Same-Drive Warning:</strong> Backups saved inside <span className="font-mono">{health?.storage.rootDir}\backups</span> sit on drive <span className="font-mono">{health?.storage.driveRoot}</span>. Copy critical backups to an external drive to protect against physical disk failure.
            </span>
          </div>

          <div className="space-y-2 max-h-56 overflow-y-auto">
            {!health || health.backups.history.length === 0 ? (
              <p className="text-xs text-[#52645C]">No backups created yet. Click &ldquo;Create Backup Now&rdquo; to create your first verified snapshot.</p>
            ) : (
              health.backups.history.map((b) => (
                <div key={b.id} className="p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-mono font-semibold text-[#344B45] truncate">
                      {b.id} · <span className="text-[#398B78]">{b.provider || 'local'}</span> ({b.backup_type || 'manual'})
                    </p>
                    <p className="text-[11px] text-[#52645C] truncate">
                      {new Date(b.created_at).toLocaleString()} · {formatBytes(b.total_bytes)} · {b.file_count ?? 1} file(s) · {b.backup_status || b.status} · SHA-256: <span className="font-mono">{b.db_sha256.slice(0, 12)}...</span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleVerifyBackup(b.id)}
                      className="px-2.5 py-1 bg-[#FFFFFF] border border-[#DCE5DC] hover:border-[#398B78] text-[#344B45] rounded"
                    >
                      Verify
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setRestoreConfirmId(b.id)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#FFFFFF] border border-[#DCE5DC] hover:border-[#B9D9CC] text-[#344B45] rounded"
                      >
                        <RotateCcw className="w-3 h-3" />
                        Restore
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="lg:col-span-5 space-y-6">
          {/* Cloud Backup Status & Library Reconciliation */}
          <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#344B45] flex items-center gap-2">
                <Cloud className="w-4 h-4 text-[#398B78]" />
                Optional Cloud Backup &amp; Recovery
              </h2>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                  health?.cloudBackup?.configured
                    ? 'bg-[#398B78]/15 text-[#398B78]'
                    : 'bg-[#EDF4EC] text-[#52645C]'
                }`}
              >
                {health?.cloudBackup?.enabled
                  ? health.cloudBackup.configured
                    ? `Enabled (${health.cloudBackup.provider})`
                    : 'Enabled (Incomplete)'
                  : 'Disabled (Local Only)'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div className="p-2.5 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
                <p className="text-[11px] text-[#52645C]">Provider / Bucket</p>
                <p className="font-mono font-semibold text-[#344B45] mt-0.5 truncate">
                  {health?.cloudBackup?.provider || 'local'} · {health?.cloudBackup?.bucket || 'none'}
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
                <p className="text-[11px] text-[#52645C]">Last Backup &amp; Size</p>
                <p className="font-mono font-semibold text-[#344B45] mt-0.5 truncate">
                  {health?.backups.lastBackup
                    ? `${formatBytes(health.backups.lastBackup.total_bytes)} (${health.backups.lastBackup.status})`
                    : 'No backup yet'}
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
                <p className="text-[11px] text-[#52645C]">Backed-Up Records</p>
                <p className="font-mono font-semibold text-[#344B45] mt-0.5">
                  {health?.backups.history.length ?? 0} snapshot(s) ·{' '}
                  {health?.backups.lastBackup?.verified ? 'SHA-256 Verified' : 'Unverified'}
                </p>
              </div>
              <div className="p-2.5 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
                <p className="text-[11px] text-[#52645C]">Originals Backup Policy</p>
                <p className="font-mono font-semibold text-[#344B45] mt-0.5">
                  {health?.cloudBackup?.includeOriginals ? 'Explicitly Enabled' : 'Excluded (Safe Default)'}
                </p>
              </div>
            </div>

            <div className="pt-2 border-t border-[#DCE5DC] flex flex-wrap items-center justify-between gap-2">
              <div className="text-[11px] text-[#52645C]">
                {health?.reconciliation ? (
                  <span>
                    Reconciled {health.reconciliation.totalVideos} video(s):{' '}
                    <strong className="text-[#344B45]">{health.reconciliation.originalsPresent}</strong> OK,{' '}
                    <strong className={health.reconciliation.originalsMissing > 0 ? 'text-[#D97868]' : 'text-[#398B78]'}>
                      {health.reconciliation.originalsMissing}
                    </strong>{' '}
                    missing.
                  </span>
                ) : (
                  <span>Check SQLite video rows against disk files.</span>
                )}
              </div>
              <button
                type="button"
                onClick={() => void handleReconcileLibrary()}
                disabled={reconcileBusy}
                data-testid="reconcile-library-btn"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#FFFFFF] hover:bg-[#EDF4EC] border border-[#DCE5DC] text-xs font-medium text-[#344B45] rounded-md disabled:opacity-50"
              >
                <Wrench className="w-3.5 h-3.5 text-[#398B78]" />
                {reconcileBusy ? 'Reconciling...' : 'Reconcile Files & Rebuild Thumbnails'}
              </button>
            </div>
          </div>

          <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#344B45] flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#398B78]" />
              Optional Remote Access
            </h2>
            <span
              className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                health?.tunnel.status === 'connected'
                  ? 'bg-[#398B78]/15 text-[#398B78]'
                  : health?.tunnel.status === 'unavailable'
                    ? 'bg-[#EDF4EC] text-[#52645C]'
                    : 'bg-[#E9B94D]/15 text-[#344B45]'
              }`}
            >
              {health?.tunnel.status || 'disabled'}
            </span>
          </div>

          <p className="text-xs text-[#52645C] leading-relaxed">
            Optional Cloudflare Quick Tunnel allows temporary authenticated demonstrations from another device without paid hosting or opening router ports. Local mode always works without Cloudflare.
          </p>

          {health?.tunnel.publicUrl && (
            <div className="p-3 rounded-lg bg-[#398B78]/10 border border-[#398B78]/30 text-xs">
              <p className="text-[#52645C]">Active Temporary Demo URL (Auth Required):</p>
              <a
                href={health.tunnel.publicUrl}
                target="_blank"
                rel="noreferrer"
                className="font-mono font-semibold text-[#398B78] break-all hover:underline"
              >
                {health.tunnel.publicUrl}
              </a>
            </div>
          )}

          {health?.tunnel.lastError && (
            <div className="p-3 rounded-lg bg-[#EDF4EC] border border-[#DCE5DC] text-xs text-[#52645C]">
              {health.tunnel.lastError}
            </div>
          )}

          {!health?.tunnel.binaryAvailable && (
            <div className="p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC] text-xs text-[#52645C] space-y-1">
              <p className="font-semibold text-[#344B45]">cloudflared CLI not detected on this laptop</p>
              <p>
                Local mode is active. To enable Quick Tunnels later, install Cloudflare CLI:{' '}
                <code className="font-mono text-[#344B45]">winget install Cloudflare.cloudflared</code>
              </p>
            </div>
          )}

          {isAdmin && (
            <div className="flex items-center gap-2">
              {health?.tunnel.status === 'connected' || health?.tunnel.status === 'starting' ? (
                <button
                  type="button"
                  disabled={tunnelBusy}
                  onClick={() => void handleTunnelToggle('stop')}
                  className="px-3.5 py-2 bg-[#D97868] hover:bg-[#b83f3f] text-white text-xs font-medium rounded-full"
                >
                  Stop Quick Tunnel
                </button>
              ) : (
                <button
                  type="button"
                  disabled={tunnelBusy || !health?.tunnel.binaryAvailable}
                  onClick={() => void handleTunnelToggle('start')}
                  className="px-3.5 py-2 bg-[#398B78] hover:bg-[#2F7565] disabled:opacity-50 text-white text-xs font-medium rounded-full"
                >
                  {tunnelBusy ? 'Starting...' : 'Start Cloudflare Quick Tunnel'}
                </button>
              )}
            </div>
          )}

          <div className="pt-2 border-t border-[#DCE5DC] space-y-1 text-[11px] text-[#52645C]">
            <p className="font-semibold text-[#344B45]">Quick Tunnel Limitations:</p>
            {(health?.tunnel.limitations || []).map((lim, idx) => (
              <p key={idx}>• {lim}</p>
            ))}
          </div>
          </div>
        </div>
      </div>

      {/* Phase 6 Operational Diagnostics (Admin-Only) */}
      {opsDiag && (
        <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#344B45] flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#398B78]" />
              Phase 6 Model Weights, Queue &amp; Stream Source Readiness
            </h2>
            <span className="text-[11px] font-mono text-[#52645C]">
              Checked {new Date(opsDiag.checkedAt).toLocaleTimeString()}
            </span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
              <p className="text-[#52645C]">YOLOv8 COCO Weights</p>
              <p className="font-mono font-bold text-[#344B45]">
                {opsDiag.models.cocoYolov8nAvailable ? 'PRESENT' : 'MISSING'}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
              <p className="text-[#52645C]">RDD2022 Damage Weights</p>
              <p className="font-mono font-bold text-[#344B45]">
                {opsDiag.models.rdd2022DamageModelAvailable ? 'PRESENT' : 'MISSING'}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
              <p className="text-[#52645C]">Open Incidents / Overdue Tasks</p>
              <p className="font-mono font-bold text-[#344B45]">
                {opsDiag.overview?.openIncidents ?? 0} / {opsDiag.overview?.overdueInspectionTasks ?? 0}
              </p>
            </div>
            <div className="p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
              <p className="text-[#52645C]">Gemini Narrative API</p>
              <p className="font-mono font-bold text-[#344B45]">
                {opsDiag.geminiConfigured ? 'CONFIGURED' : 'LOCAL FALLBACK'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* System Errors Log */}
      {health && health.recentErrors.length > 0 && (
        <div className="bg-[#FFFFFF] border border-[#D97868]/40 rounded-xl p-5 space-y-2">
          <h2 className="text-sm font-semibold text-[#D97868] flex items-center gap-2">
            <ShieldAlert className="w-4 h-4" />
            Recent System Errors
          </h2>
          <div className="space-y-1.5 text-xs font-mono text-[#344B45]">
            {health.recentErrors.map((e, i) => (
              <p key={i}>
                [{new Date(e.timestamp).toLocaleTimeString()}] {e.message}
              </p>
            ))}
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(restoreConfirmId)}
        title="Restore SQLite Database from Backup?"
        description={`A safety backup of your current SQLite state will be created automatically before restoring snapshot "${restoreConfirmId}".`}
        confirmLabel="Verify & Restore"
        onConfirm={() => void handleConfirmRestore()}
        onCancel={() => setRestoreConfirmId(null)}
      />
    </div>
  );
}
