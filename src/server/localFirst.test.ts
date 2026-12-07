import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LocalFilesystemStorageProvider, resolveConfinedPath } from './localStorageManager';
import { SqliteDatabaseService } from './sqliteDb';
import { BackupManager } from './backupManager';
import { LocalBackupProvider, S3CompatibleBackupProvider } from './backupProvider';
import { TunnelManager } from './tunnelManager';

test('LocalFilesystemStorageProvider creates ROADSHADOW_DATA layout, blocks traversal, and prevents overwrites', async () => {
  const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'roadshadow_test_'));
  try {
    const dataDir = path.join(tmpRoot, 'ROADSHADOW_DATA');
    process.env.ROADSHADOW_DATA_DIR = dataDir;
    const storage = new LocalFilesystemStorageProvider(tmpRoot);
    const dirs = storage.getDirs();

    assert.ok(fs.existsSync(dirs.videosOriginals));
    assert.ok(fs.existsSync(dirs.videosTemporary));
    assert.ok(fs.existsSync(dirs.videosProcessed));
    assert.ok(fs.existsSync(dirs.videosThumbnails));
    assert.ok(fs.existsSync(dirs.videosIncidentClips));
    assert.ok(fs.existsSync(dirs.videosArchived));
    assert.ok(fs.existsSync(dirs.reportsPdf));
    assert.ok(fs.existsSync(dirs.reportsCsv));
    assert.ok(fs.existsSync(dirs.reportsJson));
    assert.ok(fs.existsSync(dirs.backupsDatabase));
    assert.ok(fs.existsSync(dirs.backupsMetadata));
    assert.ok(fs.existsSync(dirs.backupsReports));
    assert.ok(fs.existsSync(dirs.evidenceScreenshots));
    assert.ok(fs.existsSync(dirs.evidenceClips));
    assert.ok(fs.existsSync(dirs.database));
    assert.ok(fs.existsSync(dirs.logs));
    assert.ok(fs.existsSync(dirs.backups));
    assert.ok(fs.existsSync(dirs.exports));

    // Directory traversal defense
    assert.equal(resolveConfinedPath(dirs.videosOriginals, '../secret.mp4'), null);
    assert.equal(resolveConfinedPath(dirs.videosOriginals, 'sub/video.mp4'), null);
    assert.equal(resolveConfinedPath(dirs.videosOriginals, 'C:\\evil.mp4'), null);

    // Duplicate filenames do not overwrite existing originals
    const t1 = path.join(dirs.videosTemporary, 'tmp1.mp4');
    const t2 = path.join(dirs.videosTemporary, 'tmp2.mp4');
    await fs.promises.writeFile(t1, 'video-bytes-1');
    await fs.promises.writeFile(t2, 'video-bytes-2');
    const p1 = await storage.promoteTempVideoToOriginal(t1, 'vid_same', 'junction.mp4');
    const p2 = await storage.promoteTempVideoToOriginal(t2, 'vid_same', 'junction.mp4');
    assert.notEqual(p1.storedFilename, p2.storedFilename);
    assert.equal(await fs.promises.readFile(p1.originalPath, 'utf8'), 'video-bytes-1');
    assert.equal(await fs.promises.readFile(p2.originalPath, 'utf8'), 'video-bytes-2');

    // Disk space rejection test for absurd requirement (1000 TB)
    const spaceFail = await storage.hasSufficientSpace(1000 * 1024 * 1024 * 1024 * 1024);
    assert.equal(spaceFail.ok, false);
    assert.match(spaceFail.reason || '', /Insufficient free disk space/i);
  } finally {
    delete process.env.ROADSHADOW_DATA_DIR;
    await fs.promises.rm(tmpRoot, { recursive: true, force: true });
  }
});

test('SQLite DB enforces FKs, recovers interrupted jobs, deduplicates retries, and verifies/restores backups', async () => {
  const tmpRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'roadshadow_db_test_'));
  let db: SqliteDatabaseService | null = null;
  try {
    process.env.ROADSHADOW_DATA_DIR = path.join(tmpRoot, 'ROADSHADOW_DATA');
    const storage = new LocalFilesystemStorageProvider(tmpRoot);
    const dirs = storage.getDirs();
    db = new SqliteDatabaseService(path.join(dirs.database, 'roadshadow.db'));
    const backups = new BackupManager(tmpRoot, storage, db);

    const reg = db.registerLocalUser({
      displayName: 'Test Engineer',
      email: 'eng@roadshadow.local',
      password: 'StrongPassword123',
    });
    assert.equal(reg.user.role, 'ADMINISTRATOR');
    assert.ok(db.verifyLocalSession(reg.token));

    db.ensureStarterWorkspaceForUser(reg.user.uid);
    const snap = db.getWorkspaceSnapshot(reg.user.uid, true);
    assert.equal(snap.projects.length, 1);

    const proj = snap.projects[0];
    const loc = snap.locations[0];
    const cam = snap.cameras[0];

    db.upsertVideoRecord({
      id: 'vid_test_1',
      projectId: proj.id,
      locationId: loc.id,
      cameraId: cam.id,
      ownerId: reg.user.uid,
      title: 'Junction Clip',
      fileName: 'junction.mp4',
      storedFilename: 'vid_test_1_junction.mp4',
      storagePath: path.join(dirs.videosOriginals, 'vid_test_1_junction.mp4'),
      mimeType: 'video/mp4',
      fileSizeBytes: 12345,
      fileUrl: '/api/uploads/files/vid_test_1_junction.mp4',
      recordingDate: '2026-12-06',
      recordingTime: '10:00',
      roadType: 'Intersection',
      description: 'Test',
      durationSec: 6,
      status: 'Processing',
    });

    db.upsertProcessingJob({
      id: 'job_crash_1',
      videoId: 'vid_test_1',
      projectId: proj.id,
      ownerId: reg.user.uid,
      fileUrl: '/api/uploads/files/vid_test_1_junction.mp4',
      durationSec: 6,
      status: 'Processing',
      progress: 45,
      engineMode: 'CV_SERVICE',
      modelVersion: 'YOLOv8 + ByteTrack',
    });

    // Crash recovery resets Processing -> Queued
    const recovered = db.recoverInterruptedJobs();
    assert.equal(recovered.length, 1);
    assert.equal(String(recovered[0].status), 'Queued');

    // Retry deduplication keeps exact conflict count (no duplicates)
    const sampleEv = {
      id: 'ev_1',
      projectId: proj.id,
      locationId: loc.id,
      timestampSec: 1.5,
      frameNumber: 37,
      conflictType: 'Near miss',
      originalConflictType: 'Near miss',
      severity: 'high',
      riskScore: 72,
      riskCategory: 'High',
      detectionConfidence: 0.88,
    };
    db.saveVideoAnalysisAndConflicts({
      videoId: 'vid_test_1',
      jobId: 'job_crash_1',
      projectId: proj.id,
      ownerId: reg.user.uid,
      modelVersion: 'YOLOv8',
      engineMode: 'CV_SERVICE',
      tracks: [],
      detections: [],
      trajectories: [],
      events: [sampleEv],
    });
    db.saveVideoAnalysisAndConflicts({
      videoId: 'vid_test_1',
      jobId: 'job_retry_2',
      projectId: proj.id,
      ownerId: reg.user.uid,
      modelVersion: 'YOLOv8',
      engineMode: 'CV_SERVICE',
      tracks: [],
      detections: [],
      trajectories: [],
      events: [sampleEv],
    });
    assert.equal(db.getWorkspaceSnapshot(reg.user.uid, true).conflictEvents.length, 1);

    // Backup creation, verification, and restore
    await storage.saveReportArtifact('rep_1', 'json', '{"ok":true}');
    const bkp = await backups.createBackup({
      ownerId: reg.user.uid,
      includeReports: true,
      includeEvidence: false,
    });
    const verified = await backups.verifyBackup(bkp.id);
    assert.equal(verified.valid, true);
    assert.equal(verified.checksumMatch, true);
    assert.equal(verified.sqliteIntegrityOk, true);

    // Deleting analysis ONLY preserves original video row
    await fs.promises.writeFile(path.join(dirs.videosOriginals, 'vid_test_1_junction.mp4'), 'orig');
    db.deleteAnalysisOnly('vid_test_1', reg.user.uid, true);
    assert.ok(db.getVideoById('vid_test_1'));
    assert.ok(fs.existsSync(path.join(dirs.videosOriginals, 'vid_test_1_junction.mp4')));

    // Restore brings analysis & event back + reconciles disk files!
    const restored = await backups.restoreBackup(bkp.id, reg.user.uid);
    assert.equal(restored.restored, true);
    assert.equal(restored.reconciliation.originalsPresent, 1);
    assert.equal(restored.reconciliation.originalsMissing, 0);
    assert.equal(db.getWorkspaceSnapshot(reg.user.uid, true).conflictEvents.length, 1);

    // Simulate missing original file on disk -> reconcile flags missingOriginal honestly without deleting DB row
    await fs.promises.unlink(path.join(dirs.videosOriginals, 'vid_test_1_junction.mp4'));
    const recMissing = await backups.reconcileLibraryWithDisk(null);
    assert.equal(recMissing.originalsMissing, 1);
    assert.equal(recMissing.missingFiles[0]?.videoId, 'vid_test_1');

    // LocalBackupProvider lists backups & refuses to delete the last remaining valid backup
    const localProv = new LocalBackupProvider(dirs.backups);
    const listed = await localProv.listBackups();
    assert.ok(listed.length >= 1);
    if (listed.length === 1) {
      await assert.rejects(() => localProv.deleteBackup(listed[0].objectKey), /latest remaining valid backup/);
    }

    // S3CompatibleBackupProvider defaults off and safely refuses unconfigured/offline uploads without touching local files
    const s3Off = new S3CompatibleBackupProvider({
      enabled: false,
      provider: '',
      bucket: '',
      region: 'us-east-1',
      prefix: 'roadshadow/',
      endpoint: '',
      accessKey: '',
      secretKey: '',
      includeOriginals: false,
    });
    assert.equal(s3Off.isConfigured(), false);
    const s3Verify = await s3Off.verify('bkp_x/roadshadow.db', 'abc');
    assert.equal(s3Verify.valid, false);

    // Duplicate save on vid_test_1 cleans previous rows; also verify Phase 2-4 Migration v4 persistence
    db.saveVideoAnalysisAndConflicts({
      videoId: 'vid_test_1',
      jobId: 'job_retry_2',
      projectId: proj.id,
      ownerId: reg.user.uid,
      modelVersion: 'YOLOv8 + RDD2022',
      engineMode: 'CV_SERVICE',
      tracks: [],
      detections: [],
      trajectories: [],
      roadDamage: {
        summary: {
          enabled: true,
          modelName: 'rdd2022_yolov8n',
          modelLoaded: true,
          inspectionStatus: 'COMPLETED',
          uniqueDefects: 1,
        },
        defects: [
          {
            id: 'def_db_1',
            defectId: 'DEF-001',
            videoId: 'vid_test_1',
            projectId: proj.id,
            locationId: loc.id,
            ownerId: reg.user.uid,
            category: 'pothole',
            rddCode: 'D40',
            displayLabel: 'Pothole',
            firstTimestampSec: 1.0,
            lastTimestampSec: 2.0,
            bestTimestampSec: 1.5,
            bestFrameNumber: 37,
            observationCount: 3,
            peakConfidence: 0.79,
            meanConfidence: 0.72,
            bbox: { x: 0.4, y: 0.6, w: 0.12, h: 0.08 },
            areaRatio: 0.015,
            inDrivingPath: true,
            severity: 'HIGH',
            severityReason: 'Located in central driving path',
            verificationStatus: 'DETECTED',
            qualityFlags: [],
            evidenceFrameNumbers: [37],
            requiresHumanInspection: true,
          },
        ],
      },
      trafficIntelligence: {
        videoId: 'vid_test_1',
        totalUniqueVehicles: 7,
        totalUniquePedestrians: 2,
        overallDensityLevel: 'MODERATE',
        wrongWayStatus: 'DIRECTION_NOT_CONFIGURED',
      },
      experimentalRisk: {
        id: 'risk_video_vid_test_1',
        scopeType: 'video',
        scopeId: 'vid_test_1',
        scopeName: 'Junction Clip',
        projectId: proj.id,
        locationId: loc.id,
        videoId: 'vid_test_1',
        isExperimentalModel: true,
        riskCategory: 'MODERATE',
        riskScore: 42,
      },
      events: [sampleEv],
    });

    const defects = db.listRoadDefectsForUser(reg.user.uid, true, 'vid_test_1');
    assert.equal(defects.length, 1);
    assert.equal(defects[0].defectId, 'DEF-001');
    const updatedOk = db.inspectRoadDefect('def_db_1', reg.user.uid, true, {
      verificationStatus: 'VERIFIED',
      severity: 'CRITICAL',
      analystNotes: 'Confirmed field repair needed',
      reviewedBy: 'Test Engineer',
    });
    assert.equal(updatedOk, true);
    const updatedDefects = db.listRoadDefectsForUser(reg.user.uid, true, 'vid_test_1');
    assert.equal(updatedDefects[0].verificationStatus, 'VERIFIED');
    assert.equal(updatedDefects[0].severity, 'CRITICAL');

    const trList = db.listTrafficAnalyticsForUser(reg.user.uid, true, 'vid_test_1');
    assert.equal(trList.length, 1);
    assert.equal(trList[0].totalUniqueVehicles, 7);

    const rkList = db.listRiskAssessmentsForUser(reg.user.uid, true);
    assert.equal(rkList.length, 1);
    assert.equal(rkList[0].riskCategory, 'MODERATE');

    // Users table records last_login cleanly after local login
    const loggedIn = db.loginLocalUser('eng@roadshadow.local', 'StrongPassword123');
    assert.ok(Boolean(loggedIn.user.last_login));

    // TunnelManager cleanly reports binary status without crashing
    const tm = new TunnelManager(3000);
    const tStat = await tm.getStatus();
    assert.ok(['disabled', 'unavailable'].includes(tStat.status));
  } finally {
    db?.close();
    delete process.env.ROADSHADOW_DATA_DIR;
    await fs.promises.rm(tmpRoot, { recursive: true, force: true });
  }
});
