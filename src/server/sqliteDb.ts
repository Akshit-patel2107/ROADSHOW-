import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { DatabaseProvider } from './providers';
import { Phase6Store } from './phase6Store';

export interface SqliteUserRow {
  uid: string;
  email: string;
  display_name: string;
  password_hash: string | null;
  role: 'ADMINISTRATOR' | 'ANALYST' | 'VIEWER';
  auth_provider: 'local' | 'firebase';
  email_verified: number;
  photo_url: string | null;
  notify_critical_events: number;
  notify_job_completion: number;
  notify_weekly_summary: number;
  last_login?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SqliteBackupRow {
  id: string;
  owner_id: string;
  backup_dir: string;
  db_sha256: string;
  total_bytes: number;
  includes_reports: number;
  includes_evidence: number;
  verified: number;
  status: string;
  notes: string | null;
  created_at: string;
  backup_type?: 'manual' | 'scheduled' | 'pre_restore';
  provider?: string;
  file_count?: number;
  backup_status?: string;
  last_verified_at?: string | null;
  cloud_object_key?: string | null;
  error_message?: string | null;
}

export function hashPasswordScrypt(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export function verifyPasswordScrypt(password: string, storedHash: string | null): boolean {
  if (!storedHash || !storedHash.startsWith('scrypt$')) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  const actual = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export class SqliteDatabaseService implements DatabaseProvider {
  public readonly mode = 'sqlite' as const;
  private dbPath: string;
  private db!: DatabaseSync;
  public phase6!: Phase6Store;

  constructor(dbPath: string) {
    this.dbPath = path.resolve(dbPath);
    this.open();
  }

  public getDatabasePath(): string {
    return this.dbPath;
  }

  public reopenAt(newDbPath: string): void {
    this.close();
    this.dbPath = path.resolve(newDbPath);
    this.open();
  }

  public close(): void {
    try {
      this.db?.close();
    } catch {
      // Ignore already-closed handle
    }
  }

  private open(): void {
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.phase6 = new Phase6Store(this.db, (fn) => this.runInTransaction(fn));
    this.runMigrations();
  }

  public runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const result = fn();
      this.db.exec('COMMIT;');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback error if connection closed
      }
      throw err;
    }
  }

  private runMigrations(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY,
        name TEXT NOT NULL,
        applied_at TEXT NOT NULL
      );
    `);

    const applied = new Set<number>(
      this.db
        .prepare('SELECT version FROM schema_migrations')
        .all()
        .map((r) => Number(r.version))
    );

    if (!applied.has(1)) {
      this.runInTransaction(() => {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS users (
            uid TEXT PRIMARY KEY,
            email TEXT NOT NULL UNIQUE,
            display_name TEXT NOT NULL,
            password_hash TEXT,
            role TEXT NOT NULL CHECK(role IN ('ADMINISTRATOR', 'ANALYST', 'VIEWER')),
            auth_provider TEXT NOT NULL DEFAULT 'local' CHECK(auth_provider IN ('local', 'firebase')),
            email_verified INTEGER NOT NULL DEFAULT 1,
            photo_url TEXT,
            notify_critical_events INTEGER NOT NULL DEFAULT 1,
            notify_job_completion INTEGER NOT NULL DEFAULT 1,
            notify_weekly_summary INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS local_sessions (
            token_hash TEXT PRIMARY KEY,
            uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
            expires_at TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_local_sessions_uid ON local_sessions(uid);

          CREATE TABLE IF NOT EXISTS projects (
            id TEXT PRIMARY KEY,
            owner_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
            name TEXT NOT NULL,
            location_summary TEXT,
            selected_camera_id TEXT,
            description TEXT NOT NULL DEFAULT '',
            start_date TEXT NOT NULL,
            end_date TEXT,
            status TEXT NOT NULL DEFAULT 'Active',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(owner_id);

          CREATE TABLE IF NOT EXISTS locations (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            owner_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
            name TEXT NOT NULL,
            address TEXT NOT NULL DEFAULT '',
            city TEXT NOT NULL DEFAULT '',
            state TEXT NOT NULL DEFAULT '',
            country TEXT NOT NULL DEFAULT 'India',
            latitude REAL NOT NULL DEFAULT 0,
            longitude REAL NOT NULL DEFAULT 0,
            location_type TEXT NOT NULL DEFAULT 'Intersection',
            description TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_locations_project ON locations(project_id);
          CREATE INDEX IF NOT EXISTS idx_locations_owner ON locations(owner_id);

          CREATE TABLE IF NOT EXISTS cameras (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
            owner_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
            name TEXT NOT NULL,
            camera_type TEXT NOT NULL,
            direction TEXT NOT NULL,
            resolution TEXT NOT NULL,
            frame_rate REAL,
            installation_date TEXT,
            status TEXT NOT NULL DEFAULT 'Active',
            description TEXT NOT NULL DEFAULT '',
            rtsp_adapter_enabled INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_cameras_project ON cameras(project_id);
          CREATE INDEX IF NOT EXISTS idx_cameras_location ON cameras(location_id);

          CREATE TABLE IF NOT EXISTS videos (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
            camera_id TEXT NOT NULL REFERENCES cameras(id) ON DELETE CASCADE,
            owner_id TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
            title TEXT NOT NULL,
            file_name TEXT NOT NULL,
            stored_filename TEXT,
            storage_path TEXT,
            sha256 TEXT,
            mime_type TEXT NOT NULL,
            file_size_bytes INTEGER NOT NULL DEFAULT 0,
            file_url TEXT NOT NULL,
            annotated_video_path TEXT,
            annotated_video_url TEXT,
            poster_path TEXT,
            poster_url TEXT,
            recording_date TEXT NOT NULL,
            recording_time TEXT NOT NULL,
            latitude REAL,
            longitude REAL,
            road_type TEXT NOT NULL,
            description TEXT NOT NULL DEFAULT '',
            duration_sec REAL NOT NULL DEFAULT 0,
            width INTEGER,
            height INTEGER,
            fps REAL,
            status TEXT NOT NULL,
            error_message TEXT,
            is_archived INTEGER NOT NULL DEFAULT 0,
            is_demonstration INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_videos_owner ON videos(owner_id);
          CREATE INDEX IF NOT EXISTS idx_videos_project ON videos(project_id);
          CREATE INDEX IF NOT EXISTS idx_videos_sha256 ON videos(sha256);

          CREATE TABLE IF NOT EXISTS upload_history (
            id TEXT PRIMARY KEY,
            video_id TEXT REFERENCES videos(id) ON DELETE SET NULL,
            owner_id TEXT NOT NULL,
            original_filename TEXT NOT NULL,
            stored_filename TEXT,
            file_size_bytes INTEGER NOT NULL DEFAULT 0,
            sha256 TEXT,
            status TEXT NOT NULL,
            storage_root TEXT NOT NULL,
            error_message TEXT,
            created_at TEXT NOT NULL,
            completed_at TEXT
          );
          CREATE INDEX IF NOT EXISTS idx_upload_history_owner ON upload_history(owner_id);

          CREATE TABLE IF NOT EXISTS processing_jobs (
            id TEXT PRIMARY KEY,
            video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
            project_id TEXT NOT NULL,
            location_id TEXT,
            owner_id TEXT NOT NULL,
            file_url TEXT NOT NULL,
            duration_sec REAL NOT NULL DEFAULT 0,
            occurred_at_iso TEXT,
            status TEXT NOT NULL,
            progress REAL NOT NULL DEFAULT 0,
            stage_message TEXT,
            engine_mode TEXT NOT NULL,
            analysis_quality TEXT NOT NULL DEFAULT 'balanced',
            model_version TEXT NOT NULL,
            device_mode TEXT NOT NULL DEFAULT 'auto',
            queue_position INTEGER NOT NULL DEFAULT 0,
            analyzed_frames INTEGER NOT NULL DEFAULT 0,
            processing_time_ms INTEGER NOT NULL DEFAULT 0,
            detected_object_count INTEGER NOT NULL DEFAULT 0,
            tracking_count INTEGER NOT NULL DEFAULT 0,
            conflict_count INTEGER NOT NULL DEFAULT 0,
            warnings_json TEXT NOT NULL DEFAULT '[]',
            config_json TEXT,
            calibration_json TEXT,
            timings_json TEXT,
            include_gemini_summary INTEGER NOT NULL DEFAULT 1,
            error_message TEXT,
            retry_count INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            started_at TEXT,
            completed_at TEXT,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_jobs_owner ON processing_jobs(owner_id);
          CREATE INDEX IF NOT EXISTS idx_jobs_video ON processing_jobs(video_id);
          CREATE INDEX IF NOT EXISTS idx_jobs_status ON processing_jobs(status);

          CREATE TABLE IF NOT EXISTS video_analyses (
            video_id TEXT PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
            job_id TEXT NOT NULL,
            project_id TEXT NOT NULL,
            owner_id TEXT NOT NULL,
            model_version TEXT NOT NULL,
            engine_mode TEXT NOT NULL,
            calibration_json TEXT,
            cv_config_json TEXT,
            thresholds_json TEXT,
            detections_summary_json TEXT,
            tracks_json TEXT NOT NULL DEFAULT '[]',
            detections_json TEXT NOT NULL DEFAULT '[]',
            trajectories_json TEXT NOT NULL DEFAULT '[]',
            gemini_analysis_json TEXT,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_video_analyses_owner ON video_analyses(owner_id);

          CREATE TABLE IF NOT EXISTS calibration_settings (
            id TEXT PRIMARY KEY,
            video_id TEXT,
            camera_id TEXT,
            owner_id TEXT NOT NULL,
            mode TEXT NOT NULL,
            point_pairs_json TEXT NOT NULL DEFAULT '[]',
            quality_label TEXT,
            reprojection_error_m REAL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS conflict_events (
            id TEXT PRIMARY KEY,
            video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            location_id TEXT NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
            owner_id TEXT NOT NULL,
            job_id TEXT,
            timestamp_sec REAL NOT NULL,
            frame_number INTEGER NOT NULL,
            conflict_type TEXT NOT NULL,
            original_conflict_type TEXT NOT NULL,
            severity TEXT NOT NULL,
            interaction_tier TEXT,
            risk_score REAL NOT NULL,
            risk_category TEXT NOT NULL,
            detection_confidence REAL NOT NULL,
            measurement_quality TEXT NOT NULL DEFAULT 'Moderate confidence',
            involved_track_ids_json TEXT NOT NULL DEFAULT '[]',
            road_users_json TEXT NOT NULL DEFAULT '[]',
            estimated_ttc_sec REAL,
            estimated_pet_sec REAL,
            min_separation_m REAL,
            min_separation_px REAL,
            closing_speed_m_per_s REAL,
            closing_speed_px_per_s REAL,
            heading_convergence_deg REAL,
            evasive_maneuver_detected INTEGER NOT NULL DEFAULT 0,
            movement_direction TEXT,
            contributing_factors_json TEXT NOT NULL DEFAULT '[]',
            measurement_limitations_json TEXT NOT NULL DEFAULT '[]',
            location_xy_json TEXT,
            location_world_m_json TEXT,
            evidence_screenshot_path TEXT,
            evidence_screenshot_url TEXT,
            evidence_summary TEXT NOT NULL DEFAULT '',
            validation_status TEXT NOT NULL DEFAULT 'Pending review',
            reviewed_by TEXT,
            analyst_notes TEXT,
            ai_explanation TEXT,
            occurred_at TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_conflicts_video ON conflict_events(video_id);
          CREATE INDEX IF NOT EXISTS idx_conflicts_project ON conflict_events(project_id);
          CREATE INDEX IF NOT EXISTS idx_conflicts_owner ON conflict_events(owner_id);

          CREATE TABLE IF NOT EXISTS reports (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            owner_id TEXT NOT NULL,
            video_id TEXT,
            title TEXT NOT NULL,
            report_type TEXT NOT NULL,
            date_range_start TEXT NOT NULL,
            date_range_end TEXT NOT NULL,
            summary TEXT NOT NULL,
            ai_executive_summary TEXT,
            metrics_snapshot_json TEXT NOT NULL,
            included_location_ids_json TEXT NOT NULL DEFAULT '[]',
            pdf_path TEXT,
            csv_path TEXT,
            json_path TEXT,
            created_by_name TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_reports_owner ON reports(owner_id);

          CREATE TABLE IF NOT EXISTS recommendations (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            location_id TEXT NOT NULL,
            fingerprint_id TEXT,
            owner_id TEXT NOT NULL,
            title TEXT NOT NULL,
            category TEXT NOT NULL,
            priority TEXT NOT NULL,
            rationale TEXT NOT NULL DEFAULT '',
            evidence_summary TEXT NOT NULL DEFAULT '',
            implementation_steps_json TEXT NOT NULL DEFAULT '[]',
            status TEXT NOT NULL DEFAULT 'Proposed',
            generated_by_ai INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_recommendations_owner ON recommendations(owner_id);

          CREATE TABLE IF NOT EXISTS notifications (
            id TEXT PRIMARY KEY,
            user_id TEXT NOT NULL,
            title TEXT NOT NULL,
            message TEXT NOT NULL,
            severity TEXT NOT NULL,
            read INTEGER NOT NULL DEFAULT 0,
            link_path TEXT,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);

          CREATE TABLE IF NOT EXISTS storage_metadata (
            key TEXT PRIMARY KEY,
            value_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS app_settings (
            owner_id TEXT PRIMARY KEY,
            low_max INTEGER NOT NULL DEFAULT 25,
            medium_max INTEGER NOT NULL DEFAULT 50,
            high_max INTEGER NOT NULL DEFAULT 75,
            max_upload_mb INTEGER NOT NULL DEFAULT 250,
            processing_device TEXT NOT NULL DEFAULT 'auto',
            auto_backup_enabled INTEGER NOT NULL DEFAULT 1,
            storage_root TEXT,
            updated_at TEXT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS audit_logs (
            id TEXT PRIMARY KEY,
            actor_id TEXT NOT NULL,
            actor_name TEXT NOT NULL,
            actor_role TEXT NOT NULL,
            action TEXT NOT NULL,
            target_type TEXT NOT NULL,
            target_id TEXT NOT NULL,
            details TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_audit_actor ON audit_logs(actor_id);

          CREATE TABLE IF NOT EXISTS backups_history (
            id TEXT PRIMARY KEY,
            owner_id TEXT NOT NULL,
            backup_dir TEXT NOT NULL,
            db_sha256 TEXT NOT NULL,
            total_bytes INTEGER NOT NULL DEFAULT 0,
            includes_reports INTEGER NOT NULL DEFAULT 1,
            includes_evidence INTEGER NOT NULL DEFAULT 0,
            verified INTEGER NOT NULL DEFAULT 1,
            status TEXT NOT NULL,
            notes TEXT,
            created_at TEXT NOT NULL
          );
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(1, 'initial_local_first_schema', new Date().toISOString());
      });
    }

    if (!applied.has(2)) {
      this.runInTransaction(() => {
        const existingCols = new Set(
          (this.db.prepare(`PRAGMA table_info(video_analyses)`).all() as Array<{ name?: string }>).map((c) =>
            String(c.name || '')
          )
        );
        const addCol = (colName: string, ddl: string) => {
          if (!existingCols.has(colName)) {
            this.db.exec(`ALTER TABLE video_analyses ADD COLUMN ${colName} ${ddl};`);
          }
        };
        addCol('unusual_activities_json', `TEXT NOT NULL DEFAULT '[]'`);
        addCol('traffic_intervals_json', `TEXT NOT NULL DEFAULT '[]'`);
        addCol('coverage_json', 'TEXT');
        addCol('ai_summary_json', 'TEXT');

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(2, 'video_intelligence_summary_columns', new Date().toISOString());
      });
    }

    if (!applied.has(3)) {
      this.runInTransaction(() => {
        const ensureCol = (table: string, col: string, ddl: string) => {
          const cols = new Set(
            (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>).map((c) =>
              String(c.name || '')
            )
          );
          if (!cols.has(col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl};`);
          }
        };

        ensureCol('users', 'last_login', 'TEXT');
        ensureCol('reports', 'report_path', 'TEXT');
        ensureCol('backups_history', 'backup_type', `TEXT NOT NULL DEFAULT 'manual'`);
        ensureCol('backups_history', 'provider', `TEXT NOT NULL DEFAULT 'local'`);
        ensureCol('backups_history', 'file_count', 'INTEGER NOT NULL DEFAULT 1');
        ensureCol('backups_history', 'backup_status', `TEXT NOT NULL DEFAULT 'Verified'`);
        ensureCol('backups_history', 'last_verified_at', 'TEXT');
        ensureCol('backups_history', 'cloud_object_key', 'TEXT');
        ensureCol('backups_history', 'error_message', 'TEXT');

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(3, 'hybrid_storage_and_backup_tracking', new Date().toISOString());
      });
    }

    if (!applied.has(4)) {
      this.runInTransaction(() => {
        const ensureCol = (table: string, col: string, ddl: string) => {
          const cols = new Set(
            (this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>).map((c) =>
              String(c.name || '')
            )
          );
          if (!cols.has(col)) {
            this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl};`);
          }
        };

        ensureCol('video_analyses', 'road_damage_json', 'TEXT');
        ensureCol('video_analyses', 'traffic_intelligence_json', 'TEXT');
        ensureCol('video_analyses', 'experimental_risk_json', 'TEXT');

        this.db.exec(`
          CREATE TABLE IF NOT EXISTS road_defects (
            id TEXT PRIMARY KEY,
            defect_id TEXT NOT NULL,
            video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
            project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            location_id TEXT NOT NULL,
            owner_id TEXT NOT NULL,
            category TEXT NOT NULL,
            rdd_code TEXT NOT NULL,
            display_label TEXT NOT NULL,
            first_timestamp_sec REAL NOT NULL,
            last_timestamp_sec REAL NOT NULL,
            best_timestamp_sec REAL NOT NULL,
            best_frame_number INTEGER NOT NULL,
            observation_count INTEGER NOT NULL DEFAULT 1,
            peak_confidence REAL NOT NULL,
            mean_confidence REAL NOT NULL,
            bbox_json TEXT NOT NULL,
            area_ratio REAL NOT NULL DEFAULT 0,
            in_driving_path INTEGER NOT NULL DEFAULT 0,
            severity TEXT NOT NULL,
            severity_reason TEXT NOT NULL DEFAULT '',
            verification_status TEXT NOT NULL,
            quality_flags_json TEXT NOT NULL DEFAULT '[]',
            evidence_frame_numbers_json TEXT NOT NULL DEFAULT '[]',
            evidence_screenshot_path TEXT,
            evidence_screenshot_url TEXT,
            requires_human_inspection INTEGER NOT NULL DEFAULT 1,
            analyst_notes TEXT,
            reviewed_by TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_road_defects_video ON road_defects(video_id);
          CREATE INDEX IF NOT EXISTS idx_road_defects_project ON road_defects(project_id);
          CREATE INDEX IF NOT EXISTS idx_road_defects_owner ON road_defects(owner_id);

          CREATE TABLE IF NOT EXISTS traffic_analytics (
            video_id TEXT PRIMARY KEY REFERENCES videos(id) ON DELETE CASCADE,
            project_id TEXT NOT NULL,
            location_id TEXT NOT NULL,
            owner_id TEXT NOT NULL,
            total_unique_vehicles INTEGER NOT NULL DEFAULT 0,
            total_unique_pedestrians INTEGER NOT NULL DEFAULT 0,
            overall_density_level TEXT NOT NULL DEFAULT 'LOW',
            peak_concurrent_vehicles INTEGER NOT NULL DEFAULT 0,
            wrong_way_status TEXT NOT NULL DEFAULT 'REQUIRES_DIRECTION_CONFIG',
            wrong_way_count INTEGER NOT NULL DEFAULT 0,
            congestion_count INTEGER NOT NULL DEFAULT 0,
            sudden_braking_count INTEGER NOT NULL DEFAULT 0,
            payload_json TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_traffic_analytics_owner ON traffic_analytics(owner_id);

          CREATE TABLE IF NOT EXISTS risk_assessments (
            id TEXT PRIMARY KEY,
            scope_type TEXT NOT NULL,
            scope_id TEXT NOT NULL,
            scope_name TEXT NOT NULL,
            project_id TEXT NOT NULL,
            location_id TEXT,
            video_id TEXT,
            owner_id TEXT NOT NULL,
            risk_category TEXT NOT NULL,
            risk_score REAL,
            data_completeness_pct INTEGER NOT NULL DEFAULT 0,
            evidence_quality TEXT NOT NULL,
            location_available INTEGER NOT NULL DEFAULT 0,
            inspection_priority_rank TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            computed_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_risk_assessments_owner ON risk_assessments(owner_id);
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(4, 'phase2_to_5_road_damage_traffic_risk_tables', new Date().toISOString());
      });
    }

    if (!applied.has(5)) {
      this.runInTransaction(() => {
        Phase6Store.applyMigrationV5(this.db);
        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(5, 'phase6_operations_command_centre', new Date().toISOString());
      });
    }

    if (!applied.has(6)) {
      this.runInTransaction(() => {
        this.db.exec(`
          CREATE TABLE IF NOT EXISTS road_3d_scenes (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            location_id TEXT,
            video_id TEXT,
            owner_id TEXT NOT NULL,
            title TEXT NOT NULL,
            input_type TEXT NOT NULL,
            reliability TEXT NOT NULL,
            topology TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_road_3d_scenes_owner ON road_3d_scenes(owner_id);
          CREATE INDEX IF NOT EXISTS idx_road_3d_scenes_project ON road_3d_scenes(project_id);

          CREATE TABLE IF NOT EXISTS missed_events (
            id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            video_id TEXT NOT NULL,
            location_id TEXT NOT NULL,
            owner_id TEXT NOT NULL,
            timestamp_sec REAL NOT NULL,
            road_users_json TEXT NOT NULL,
            conflict_type TEXT NOT NULL,
            lighting_condition TEXT NOT NULL,
            description TEXT NOT NULL,
            logged_by_uid TEXT NOT NULL,
            logged_by_name TEXT NOT NULL,
            created_at TEXT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS idx_missed_events_project ON missed_events(project_id);
          CREATE INDEX IF NOT EXISTS idx_missed_events_owner ON missed_events(owner_id);
        `);

        this.db
          .prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(6, 'roadshow_3_0_3d_scenes_and_validation_lab', new Date().toISOString());
      });
    }
  }

  public getHealth() {
    let integrityOk = false;
    try {
      const row = this.db.prepare('PRAGMA integrity_check;').get() as
        | { integrity_check?: string }
        | undefined;
      integrityOk = row?.integrity_check === 'ok';
    } catch {
      integrityOk = false;
    }

    const fkRow = this.db.prepare('PRAGMA foreign_keys;').get() as { foreign_keys?: number } | undefined;
    const jmRow = this.db.prepare('PRAGMA journal_mode;').get() as { journal_mode?: string } | undefined;
    const sizeBytes = fs.existsSync(this.dbPath) ? fs.statSync(this.dbPath).size : 0;

    const tableNames = [
      'users',
      'projects',
      'locations',
      'cameras',
      'videos',
      'processing_jobs',
      'conflict_events',
      'reports',
      'backups_history',
    ];
    const tables: Record<string, number> = {};
    for (const tbl of tableNames) {
      const cnt = this.db.prepare(`SELECT COUNT(*) AS cnt FROM ${tbl}`).get() as { cnt?: number };
      tables[tbl] = Number(cnt?.cnt || 0);
    }

    return {
      mode: 'sqlite' as const,
      status: integrityOk ? ('ok' as const) : ('error' as const),
      path: this.dbPath,
      sizeBytes,
      walMode: String(jmRow?.journal_mode || '').toLowerCase() === 'wal',
      foreignKeysEnabled: Number(fkRow?.foreign_keys || 0) === 1,
      integrityOk,
      tables,
    };
  }

  public checkpointAndVacuumInto(destDbPath: string): void {
    fs.mkdirSync(path.dirname(destDbPath), { recursive: true });
    if (fs.existsSync(destDbPath)) {
      fs.unlinkSync(destDbPath);
    }
    this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    const escaped = destDbPath.replace(/'/g, "''");
    this.db.exec(`VACUUM INTO '${escaped}';`);
  }

  // --- Users & Local Sessions ---
  public countUsers(): number {
    const r = this.db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt?: number };
    return Number(r?.cnt || 0);
  }

  public getUserByEmail(email: string): SqliteUserRow | null {
    const normalized = email.trim().toLowerCase();
    const row = this.db.prepare('SELECT * FROM users WHERE email = ?').get(normalized);
    return (row as unknown as SqliteUserRow) || null;
  }

  public getUserByUid(uid: string): SqliteUserRow | null {
    const row = this.db.prepare('SELECT * FROM users WHERE uid = ?').get(uid);
    return (row as unknown as SqliteUserRow) || null;
  }

  public registerLocalUser(input: {
    displayName: string;
    email: string;
    password: string;
  }): { user: SqliteUserRow; token: string; expiresAt: string } {
    const normalized = input.email.trim().toLowerCase();
    const existing = this.getUserByEmail(normalized);
    if (existing) {
      throw new Error('An account with this email address already exists locally.');
    }
    const isFirstUser = this.countUsers() === 0;
    const role: SqliteUserRow['role'] = isFirstUser ? 'ADMINISTRATOR' : 'ANALYST';
    const uid = `loc_${crypto.randomBytes(8).toString('hex')}`;
    const now = new Date().toISOString();
    const pwHash = hashPasswordScrypt(input.password);

    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO users (
            uid, email, display_name, password_hash, role, auth_provider, email_verified,
            notify_critical_events, notify_job_completion, notify_weekly_summary, last_login, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, 'local', 1, 1, 1, 0, ?, ?, ?)`
        )
        .run(uid, normalized, input.displayName.trim().slice(0, 120), pwHash, role, now, now, now);
    });

    const user = this.getUserByUid(uid)!;
    const session = this.createLocalSession(uid);
    return { user, ...session };
  }

  public loginLocalUser(email: string, password: string): { user: SqliteUserRow; token: string; expiresAt: string } {
    const normalized = email.trim().toLowerCase();
    const user = this.getUserByEmail(normalized);
    if (!user || user.auth_provider !== 'local' || !verifyPasswordScrypt(password, user.password_hash)) {
      throw new Error('Invalid email or password.');
    }
    const now = new Date().toISOString();
    this.db.prepare('UPDATE users SET last_login = ?, updated_at = ? WHERE uid = ?').run(now, now, user.uid);
    const session = this.createLocalSession(user.uid);
    return { user: this.getUserByUid(user.uid) || user, ...session };
  }

  public createLocalSession(uid: string): { token: string; expiresAt: string } {
    const token = `rs_loc_${crypto.randomBytes(32).toString('hex')}`;
    const tokenHash = hashSessionToken(token);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 14 * 24 * 60 * 60 * 1000).toISOString();
    this.db
      .prepare('INSERT INTO local_sessions (token_hash, uid, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(tokenHash, uid, expiresAt, now.toISOString());
    return { token, expiresAt };
  }

  public verifyLocalSession(token: string): SqliteUserRow | null {
    if (!token.startsWith('rs_loc_')) return null;
    const tokenHash = hashSessionToken(token);
    const session = this.db
      .prepare('SELECT uid, expires_at FROM local_sessions WHERE token_hash = ?')
      .get(tokenHash) as { uid?: string; expires_at?: string } | undefined;
    if (!session?.uid || !session.expires_at) return null;
    if (Date.parse(session.expires_at) <= Date.now()) {
      this.db.prepare('DELETE FROM local_sessions WHERE token_hash = ?').run(tokenHash);
      return null;
    }
    return this.getUserByUid(session.uid);
  }

  public revokeLocalSession(token: string): void {
    const tokenHash = hashSessionToken(token);
    this.db.prepare('DELETE FROM local_sessions WHERE token_hash = ?').run(tokenHash);
  }

  public ensureUserRecord(input: {
    uid: string;
    email: string;
    displayName: string;
    role?: SqliteUserRow['role'];
    authProvider?: 'local' | 'firebase';
    emailVerified?: boolean;
    photoUrl?: string | null;
  }): SqliteUserRow {
    const existing = this.getUserByUid(input.uid);
    const now = new Date().toISOString();
    if (existing) {
      this.db
        .prepare(
          `UPDATE users SET display_name = ?, photo_url = ?, email_verified = ?, last_login = ?, updated_at = ? WHERE uid = ?`
        )
        .run(
          input.displayName || existing.display_name,
          input.photoUrl ?? existing.photo_url,
          input.emailVerified ? 1 : existing.email_verified,
          now,
          now,
          input.uid
        );
      return this.getUserByUid(input.uid)!;
    }

    const safeEmail = input.email.trim().toLowerCase() || `${input.uid}@local.roadshadow`;
    const byEmail = this.getUserByEmail(safeEmail);
    const finalEmail = byEmail ? `${input.uid}_${safeEmail}` : safeEmail;
    const role = input.role || (this.countUsers() === 0 ? 'ADMINISTRATOR' : 'ANALYST');

    this.db
      .prepare(
        `INSERT INTO users (
          uid, email, display_name, password_hash, role, auth_provider, email_verified, photo_url,
          notify_critical_events, notify_job_completion, notify_weekly_summary, last_login, created_at, updated_at
        ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, 1, 1, 0, ?, ?, ?)`
      )
      .run(
        input.uid,
        finalEmail,
        input.displayName.slice(0, 120),
        role,
        input.authProvider || 'firebase',
        input.emailVerified === false ? 0 : 1,
        input.photoUrl ?? null,
        now,
        now,
        now
      );
    return this.getUserByUid(input.uid)!;
  }

  public updateUserProfile(
    uid: string,
    updates: {
      displayName?: string;
      photoURL?: string;
      notifyCriticalEvents?: boolean;
      notifyJobCompletion?: boolean;
      notifyWeeklySummary?: boolean;
    }
  ): SqliteUserRow | null {
    const existing = this.getUserByUid(uid);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE users SET
          display_name = ?,
          photo_url = ?,
          notify_critical_events = ?,
          notify_job_completion = ?,
          notify_weekly_summary = ?,
          updated_at = ?
        WHERE uid = ?`
      )
      .run(
        updates.displayName ?? existing.display_name,
        updates.photoURL !== undefined ? updates.photoURL : existing.photo_url,
        updates.notifyCriticalEvents !== undefined
          ? updates.notifyCriticalEvents
            ? 1
            : 0
          : existing.notify_critical_events,
        updates.notifyJobCompletion !== undefined
          ? updates.notifyJobCompletion
            ? 1
            : 0
          : existing.notify_job_completion,
        updates.notifyWeeklySummary !== undefined
          ? updates.notifyWeeklySummary
            ? 1
            : 0
          : existing.notify_weekly_summary,
        now,
        uid
      );
    return this.getUserByUid(uid);
  }

  public updateUserRole(targetUid: string, role: SqliteUserRow['role']): void {
    this.db
      .prepare('UPDATE users SET role = ?, updated_at = ? WHERE uid = ?')
      .run(role, new Date().toISOString(), targetUid);
  }

  // --- Workspace Hydration (SQLite-backed) ---
  public ensureStarterWorkspaceForUser(uid: string): void {
    this.phase6.ensureUserOrganisation(uid);
    const count = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM projects WHERE owner_id = ?')
      .get(uid) as { cnt?: number };
    if (Number(count?.cnt || 0) > 0) return;

    const now = new Date().toISOString();
    const projId = `proj_${uid.slice(0, 8)}_default`;
    const locId = `loc_${uid.slice(0, 8)}_default`;
    const camId = `cam_${uid.slice(0, 8)}_default`;

    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO projects (id, owner_id, name, location_summary, selected_camera_id, description, start_date, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?)`
        )
        .run(
          projId,
          uid,
          'Primary Local Road Safety Corridor',
          'Main Intersection / Local CCTV',
          camId,
          'Default local-first project workspace for CCTV and dashcam traffic safety analysis.',
          now.slice(0, 10),
          now,
          now
        );
      this.db
        .prepare(
          `INSERT INTO locations (id, project_id, owner_id, name, address, city, state, country, latitude, longitude, location_type, description, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 22.5594, 72.9562, 'Intersection', ?, ?, ?)`
        )
        .run(
          locId,
          projId,
          uid,
          'Primary Signalized Junction',
          'Station Road Corridor A',
          'Anand',
          'Gujarat',
          'India',
          'Default monitored corridor intersection.',
          now,
          now
        );
      this.db
        .prepare(
          `INSERT INTO cameras (id, project_id, location_id, owner_id, name, camera_type, direction, resolution, frame_rate, installation_date, status, description, rtsp_adapter_enabled, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'Elevated Pole CCTV', 'North-South Approach', '1920x1080', 25, ?, 'Active', ?, 0, ?, ?)`
        )
        .run(
          camId,
          projId,
          locId,
          uid,
          'CAM-LOCAL-01',
          now.slice(0, 10),
          'Default local upload & analysis camera reference.',
          now,
          now
        );
    });
  }

  public getWorkspaceSnapshot(uid: string, isAdmin: boolean) {
    const scopeSql = isAdmin ? '' : 'WHERE owner_id = ?';
    const scopeParam = isAdmin ? [] : [uid];

    const projects = this.db
      .prepare(`SELECT * FROM projects ${scopeSql} ORDER BY created_at DESC`)
      .all(...scopeParam)
      .map((r) => ({
        id: String(r.id),
        ownerId: String(r.owner_id),
        name: String(r.name),
        locationSummary: r.location_summary ? String(r.location_summary) : undefined,
        selectedCameraId: r.selected_camera_id ? String(r.selected_camera_id) : undefined,
        description: String(r.description || ''),
        startDate: String(r.start_date),
        endDate: r.end_date ? String(r.end_date) : undefined,
        status: String(r.status),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));

    const locations = this.db
      .prepare(`SELECT * FROM locations ${scopeSql} ORDER BY created_at DESC`)
      .all(...scopeParam)
      .map((r) => ({
        id: String(r.id),
        projectId: String(r.project_id),
        ownerId: String(r.owner_id),
        name: String(r.name),
        address: String(r.address || ''),
        city: String(r.city || ''),
        state: String(r.state || ''),
        country: String(r.country || ''),
        latitude: Number(r.latitude ?? 0),
        longitude: Number(r.longitude ?? 0),
        locationType: String(r.location_type || 'Intersection'),
        description: String(r.description || ''),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));

    const cameras = this.db
      .prepare(`SELECT * FROM cameras ${scopeSql} ORDER BY created_at DESC`)
      .all(...scopeParam)
      .map((r) => ({
        id: String(r.id),
        projectId: String(r.project_id),
        locationId: String(r.location_id),
        ownerId: String(r.owner_id),
        name: String(r.name),
        cameraType: String(r.camera_type),
        direction: String(r.direction),
        resolution: String(r.resolution),
        frameRate: r.frame_rate !== null ? Number(r.frame_rate) : undefined,
        installationDate: r.installation_date ? String(r.installation_date) : undefined,
        status: String(r.status),
        description: String(r.description || ''),
        rtspAdapterEnabled: Boolean(r.rtsp_adapter_enabled),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));

    const analysesByVideo = new Map<string, Record<string, unknown>>();
    for (const a of this.db.prepare(`SELECT * FROM video_analyses ${scopeSql}`).all(...scopeParam)) {
      analysesByVideo.set(String(a.video_id), a);
    }

    const videos = this.db
      .prepare(`SELECT * FROM videos ${scopeSql} ORDER BY created_at DESC`)
      .all(...scopeParam)
      .map((r) => {
        const vidId = String(r.id);
        const analysis = analysesByVideo.get(vidId);
        return {
          id: vidId,
          projectId: String(r.project_id),
          locationId: String(r.location_id),
          cameraId: String(r.camera_id),
          ownerId: String(r.owner_id),
          title: String(r.title),
          fileName: String(r.file_name),
          mimeType: String(r.mime_type),
          fileSizeBytes: Number(r.file_size_bytes || 0),
          fileUrl: String(r.file_url),
          storagePath: r.storage_path ? String(r.storage_path) : undefined,
          annotatedVideoUrl: r.annotated_video_url ? String(r.annotated_video_url) : undefined,
          posterUrl: r.poster_url ? String(r.poster_url) : undefined,
          recordingDate: String(r.recording_date),
          recordingTime: String(r.recording_time),
          latitude: r.latitude !== null ? Number(r.latitude) : undefined,
          longitude: r.longitude !== null ? Number(r.longitude) : undefined,
          roadType: String(r.road_type),
          description: String(r.description || ''),
          durationSec: Number(r.duration_sec || 0),
          width: r.width !== null ? Number(r.width) : undefined,
          height: r.height !== null ? Number(r.height) : undefined,
          fps: r.fps !== null ? Number(r.fps) : undefined,
          status: String(r.status),
          errorMessage: r.error_message ? String(r.error_message) : undefined,
          isDemonstration: Boolean(r.is_demonstration),
          calibration: analysis ? safeJsonParse(analysis.calibration_json, undefined) : undefined,
          cvConfig: analysis ? safeJsonParse(analysis.cv_config_json, undefined) : undefined,
          thresholds: analysis ? safeJsonParse(analysis.thresholds_json, undefined) : undefined,
          detectionsSummary: analysis ? safeJsonParse(analysis.detections_summary_json, undefined) : undefined,
          tracks: analysis ? safeJsonParse(analysis.tracks_json, []) : [],
          detections: analysis ? safeJsonParse(analysis.detections_json, []) : [],
          trajectories: analysis ? safeJsonParse(analysis.trajectories_json, []) : [],
          unusualActivities: analysis ? safeJsonParse(analysis.unusual_activities_json, []) : [],
          trafficIntervals: analysis ? safeJsonParse(analysis.traffic_intervals_json, []) : [],
          coverage: analysis ? safeJsonParse(analysis.coverage_json, undefined) : undefined,
          aiSummary: analysis ? safeJsonParse(analysis.ai_summary_json, undefined) : undefined,
          roadDamage: analysis ? safeJsonParse(analysis.road_damage_json, undefined) : undefined,
          trafficIntelligence: analysis ? safeJsonParse(analysis.traffic_intelligence_json, undefined) : undefined,
          geminiAnalysis: analysis ? safeJsonParse(analysis.gemini_analysis_json, undefined) : undefined,
          createdAt: String(r.created_at),
          updatedAt: String(r.updated_at),
        };
      });

    const processingJobs = this.db
      .prepare(`SELECT * FROM processing_jobs ${scopeSql} ORDER BY created_at DESC LIMIT 120`)
      .all(...scopeParam)
      .map((r) => ({
        id: String(r.id),
        videoId: String(r.video_id),
        projectId: String(r.project_id),
        ownerId: String(r.owner_id),
        status: String(r.status),
        progress: Number(r.progress || 0),
        stageMessage: r.stage_message ? String(r.stage_message) : undefined,
        analysisQuality: String(r.analysis_quality || 'balanced'),
        engineMode: String(r.engine_mode),
        modelVersion: String(r.model_version),
        analyzedFrames: Number(r.analyzed_frames || 0),
        processingTimeMs: Number(r.processing_time_ms || 0),
        detectedObjectCount: Number(r.detected_object_count || 0),
        trackingCount: Number(r.tracking_count || 0),
        conflictCount: Number(r.conflict_count || 0),
        warnings: safeJsonParse<string[]>(r.warnings_json, []),
        timings: safeJsonParse(r.timings_json, undefined),
        errorMessage: r.error_message ? String(r.error_message) : undefined,
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));

    const conflictEvents = this.db
      .prepare(`SELECT * FROM conflict_events ${scopeSql} ORDER BY timestamp_sec ASC`)
      .all(...scopeParam)
      .map((r) => ({
        id: String(r.id),
        videoId: String(r.video_id),
        projectId: String(r.project_id),
        locationId: String(r.location_id),
        ownerId: String(r.owner_id),
        timestampSec: Number(r.timestamp_sec),
        frameNumber: Number(r.frame_number),
        conflictType: String(r.conflict_type),
        originalConflictType: String(r.original_conflict_type),
        severity: String(r.severity),
        interactionTier: r.interaction_tier ? String(r.interaction_tier) : undefined,
        riskScore: Number(r.risk_score),
        riskCategory: String(r.risk_category),
        detectionConfidence: Number(r.detection_confidence),
        measurementQuality: String(r.measurement_quality || 'Moderate confidence'),
        involvedTrackIds: safeJsonParse<string[]>(r.involved_track_ids_json, []),
        roadUsers: safeJsonParse<string[]>(r.road_users_json, []),
        estimatedTtcSec: r.estimated_ttc_sec !== null ? Number(r.estimated_ttc_sec) : null,
        estimatedPetSec: r.estimated_pet_sec !== null ? Number(r.estimated_pet_sec) : null,
        estimatedMinSeparationMeters: r.min_separation_m !== null ? Number(r.min_separation_m) : null,
        estimatedMinSeparationPx: r.min_separation_px !== null ? Number(r.min_separation_px) : null,
        relativeSpeedMps: r.closing_speed_m_per_s !== null ? Number(r.closing_speed_m_per_s) : null,
        relativeSpeedPxPerSec: r.closing_speed_px_per_s !== null ? Number(r.closing_speed_px_per_s) : null,
        trajectoryConvergenceDeg:
          r.heading_convergence_deg !== null ? Number(r.heading_convergence_deg) : null,
        evasiveManeuverDetected: Boolean(r.evasive_maneuver_detected),
        movementDirection: String(r.movement_direction || ''),
        contributingFactors: safeJsonParse<string[]>(r.contributing_factors_json, []),
        measurementLimitations: safeJsonParse<string[]>(r.measurement_limitations_json, []),
        locationXy: safeJsonParse(r.location_xy_json, undefined),
        locationWorldM: safeJsonParse(r.location_world_m_json, undefined),
        evidenceScreenshotUrl: r.evidence_screenshot_url ? String(r.evidence_screenshot_url) : undefined,
        evidenceSummary: String(r.evidence_summary || ''),
        validationStatus: String(r.validation_status || 'Pending review'),
        reviewedBy: r.reviewed_by ? String(r.reviewed_by) : undefined,
        analystNotes: r.analyst_notes ? String(r.analyst_notes) : undefined,
        aiExplanation: r.ai_explanation ? String(r.ai_explanation) : undefined,
        isDemonstration: false,
        occurredAt: String(r.occurred_at),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));

    const reports = this.db
      .prepare(`SELECT * FROM reports ${scopeSql} ORDER BY created_at DESC`)
      .all(...scopeParam)
      .map((r) => ({
        id: String(r.id),
        projectId: String(r.project_id),
        ownerId: String(r.owner_id),
        title: String(r.title),
        reportType: String(r.report_type),
        dateRangeStart: String(r.date_range_start),
        dateRangeEnd: String(r.date_range_end),
        summary: String(r.summary),
        aiExecutiveSummary: r.ai_executive_summary ? String(r.ai_executive_summary) : undefined,
        metricsSnapshot: safeJsonParse(r.metrics_snapshot_json, {
          videosAnalyzed: 0,
          totalEvents: 0,
          criticalEvents: 0,
          highEvents: 0,
          verifiedEvents: 0,
          fingerprintsIdentified: 0,
        }),
        includedLocationIds: safeJsonParse<string[]>(r.included_location_ids_json, []),
        pdfAvailable: Boolean(r.pdf_path && fs.existsSync(String(r.pdf_path))),
        csvAvailable: Boolean(r.csv_path && fs.existsSync(String(r.csv_path))),
        jsonAvailable: Boolean(r.json_path && fs.existsSync(String(r.json_path))),
        createdByName: String(r.created_by_name),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));

    const recommendations = this.db
      .prepare(`SELECT * FROM recommendations ${scopeSql} ORDER BY created_at DESC`)
      .all(...scopeParam)
      .map((r) => ({
        id: String(r.id),
        projectId: String(r.project_id),
        locationId: String(r.location_id),
        fingerprintId: r.fingerprint_id ? String(r.fingerprint_id) : undefined,
        ownerId: String(r.owner_id),
        title: String(r.title),
        category: String(r.category),
        priority: String(r.priority),
        rationale: String(r.rationale || ''),
        evidenceSummary: String(r.evidence_summary || ''),
        implementationSteps: safeJsonParse<string[]>(r.implementation_steps_json, []),
        status: String(r.status || 'Proposed'),
        generatedByAi: Boolean(r.generated_by_ai),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
      }));

    const notifications = this.db
      .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 80')
      .all(uid)
      .map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        title: String(r.title),
        message: String(r.message),
        severity: String(r.severity),
        read: Boolean(r.read),
        linkPath: r.link_path ? String(r.link_path) : undefined,
        createdAt: String(r.created_at),
      }));

    const users = (
      isAdmin
        ? this.db.prepare('SELECT * FROM users ORDER BY created_at DESC').all()
        : this.db.prepare('SELECT * FROM users WHERE uid = ?').all(uid)
    ).map((r) => ({
      uid: String(r.uid),
      displayName: String(r.display_name),
      email: String(r.email),
      photoURL: r.photo_url ? String(r.photo_url) : undefined,
      role: String(r.role),
      notifyCriticalEvents: Boolean(r.notify_critical_events),
      notifyJobCompletion: Boolean(r.notify_job_completion),
      notifyWeeklySummary: Boolean(r.notify_weekly_summary),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));

    const auditLogs = (
      isAdmin
        ? this.db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200').all()
        : this.db
            .prepare('SELECT * FROM audit_logs WHERE actor_id = ? ORDER BY created_at DESC LIMIT 120')
            .all(uid)
    ).map((r) => ({
      id: String(r.id),
      actorId: String(r.actor_id),
      actorName: String(r.actor_name),
      actorRole: String(r.actor_role),
      action: String(r.action),
      targetType: String(r.target_type),
      targetId: String(r.target_id),
      details: String(r.details),
      createdAt: String(r.created_at),
    }));

    const settingsRow = this.db.prepare('SELECT * FROM app_settings WHERE owner_id = ?').get(uid) as
      | Record<string, unknown>
      | undefined;

    return {
      projects,
      locations,
      cameras,
      videos,
      processingJobs,
      conflictEvents,
      reports,
      recommendations,
      notifications,
      users,
      auditLogs,
      road3dScenes: this.listRoad3DScenesForUser(uid, isAdmin),
      missedEvents: this.listMissedEventsForUser(uid, isAdmin),
      settings: settingsRow
        ? {
            riskBands: {
              lowMax: Number(settingsRow.low_max),
              mediumMax: Number(settingsRow.medium_max),
              highMax: Number(settingsRow.high_max),
            },
            maxUploadMb: Number(settingsRow.max_upload_mb),
            processingDevice: String(settingsRow.processing_device || 'auto'),
            autoBackupEnabled: Boolean(settingsRow.auto_backup_enabled),
          }
        : null,
    };
  }

  // --- CRUD Mutations ---
  public upsertProject(p: {
    id: string;
    ownerId: string;
    name: string;
    locationSummary?: string;
    selectedCameraId?: string;
    description: string;
    startDate: string;
    endDate?: string;
    status: string;
    createdAt?: string;
    updatedAt?: string;
  }) {
    const now = p.updatedAt || new Date().toISOString();
    const created = p.createdAt || now;
    this.db
      .prepare(
        `INSERT INTO projects (id, owner_id, name, location_summary, selected_camera_id, description, start_date, end_date, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name,
           location_summary=excluded.location_summary,
           selected_camera_id=excluded.selected_camera_id,
           description=excluded.description,
           start_date=excluded.start_date,
           end_date=excluded.end_date,
           status=excluded.status,
           updated_at=excluded.updated_at`
      )
      .run(
        p.id,
        p.ownerId,
        p.name,
        p.locationSummary ?? null,
        p.selectedCameraId ?? null,
        p.description || '',
        p.startDate,
        p.endDate ?? null,
        p.status,
        created,
        now
      );
  }

  public deleteProject(id: string, callerUid: string, isAdmin: boolean): boolean {
    const row = this.db.prepare('SELECT owner_id FROM projects WHERE id = ?').get(id) as
      | { owner_id?: string }
      | undefined;
    if (!row) return false;
    if (!isAdmin && row.owner_id !== callerUid) {
      throw new Error('FORBIDDEN');
    }
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id);
    return true;
  }

  public upsertLocation(l: {
    id: string;
    projectId: string;
    ownerId: string;
    name: string;
    address?: string;
    city?: string;
    state?: string;
    country?: string;
    latitude?: number;
    longitude?: number;
    locationType?: string;
    description?: string;
    createdAt?: string;
    updatedAt?: string;
  }) {
    const now = l.updatedAt || new Date().toISOString();
    const created = l.createdAt || now;
    this.db
      .prepare(
        `INSERT INTO locations (id, project_id, owner_id, name, address, city, state, country, latitude, longitude, location_type, description, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name,
           address=excluded.address,
           city=excluded.city,
           state=excluded.state,
           country=excluded.country,
           latitude=excluded.latitude,
           longitude=excluded.longitude,
           location_type=excluded.location_type,
           description=excluded.description,
           updated_at=excluded.updated_at`
      )
      .run(
        l.id,
        l.projectId,
        l.ownerId,
        l.name,
        l.address || '',
        l.city || '',
        l.state || '',
        l.country || 'India',
        Number(l.latitude ?? 0),
        Number(l.longitude ?? 0),
        l.locationType || 'Intersection',
        l.description || '',
        created,
        now
      );
  }

  public deleteLocation(id: string, callerUid: string, isAdmin: boolean): boolean {
    const row = this.db.prepare('SELECT owner_id FROM locations WHERE id = ?').get(id) as
      | { owner_id?: string }
      | undefined;
    if (!row) return false;
    if (!isAdmin && row.owner_id !== callerUid) throw new Error('FORBIDDEN');
    this.db.prepare('DELETE FROM locations WHERE id = ?').run(id);
    return true;
  }

  public upsertCamera(c: {
    id: string;
    projectId: string;
    locationId: string;
    ownerId: string;
    name: string;
    cameraType: string;
    direction: string;
    resolution: string;
    frameRate?: number;
    installationDate?: string;
    status: string;
    description: string;
    rtspAdapterEnabled?: boolean;
    createdAt?: string;
    updatedAt?: string;
  }) {
    const now = c.updatedAt || new Date().toISOString();
    const created = c.createdAt || now;
    this.db
      .prepare(
        `INSERT INTO cameras (id, project_id, location_id, owner_id, name, camera_type, direction, resolution, frame_rate, installation_date, status, description, rtsp_adapter_enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           location_id=excluded.location_id,
           name=excluded.name,
           camera_type=excluded.camera_type,
           direction=excluded.direction,
           resolution=excluded.resolution,
           frame_rate=excluded.frame_rate,
           installation_date=excluded.installation_date,
           status=excluded.status,
           description=excluded.description,
           rtsp_adapter_enabled=excluded.rtsp_adapter_enabled,
           updated_at=excluded.updated_at`
      )
      .run(
        c.id,
        c.projectId,
        c.locationId,
        c.ownerId,
        c.name,
        c.cameraType,
        c.direction,
        c.resolution,
        c.frameRate ?? null,
        c.installationDate ?? null,
        c.status,
        c.description || '',
        c.rtspAdapterEnabled ? 1 : 0,
        created,
        now
      );
  }

  public deleteCamera(id: string, callerUid: string, isAdmin: boolean): boolean {
    const row = this.db.prepare('SELECT owner_id FROM cameras WHERE id = ?').get(id) as
      | { owner_id?: string }
      | undefined;
    if (!row) return false;
    if (!isAdmin && row.owner_id !== callerUid) throw new Error('FORBIDDEN');
    this.db.prepare('DELETE FROM cameras WHERE id = ?').run(id);
    return true;
  }

  public logUploadHistory(entry: {
    id: string;
    videoId?: string | null;
    ownerId: string;
    originalFilename: string;
    storedFilename?: string | null;
    fileSizeBytes: number;
    sha256?: string | null;
    status: string;
    storageRoot: string;
    errorMessage?: string | null;
  }) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO upload_history (id, video_id, owner_id, original_filename, stored_filename, file_size_bytes, sha256, status, storage_root, error_message, created_at, completed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.id,
        entry.videoId ?? null,
        entry.ownerId,
        entry.originalFilename,
        entry.storedFilename ?? null,
        entry.fileSizeBytes,
        entry.sha256 ?? null,
        entry.status,
        entry.storageRoot,
        entry.errorMessage ?? null,
        now,
        entry.status === 'Completed' ? now : null
      );
  }

  public findDuplicateBySha256(ownerId: string, sha256: string): { id: string; title: string; fileName: string } | null {
    const row = this.db
      .prepare('SELECT id, title, file_name FROM videos WHERE owner_id = ? AND sha256 = ? LIMIT 1')
      .get(ownerId, sha256) as { id?: string; title?: string; file_name?: string } | undefined;
    if (!row?.id) return null;
    return { id: row.id, title: String(row.title || ''), fileName: String(row.file_name || '') };
  }

  public getVideoById(videoId: string): Record<string, unknown> | null {
    return (this.db.prepare('SELECT * FROM videos WHERE id = ?').get(videoId) as Record<string, unknown>) || null;
  }

  public getVideoByStoredFilename(storedFilename: string): Record<string, unknown> | null {
    const byStored = this.db
      .prepare('SELECT * FROM videos WHERE stored_filename = ? LIMIT 1')
      .get(storedFilename) as Record<string, unknown> | undefined;
    if (byStored) return byStored;
    const byUrl = this.db
      .prepare('SELECT * FROM videos WHERE file_url LIKE ? LIMIT 1')
      .get(`%${storedFilename}%`) as Record<string, unknown> | undefined;
    return byUrl || null;
  }

  public getVideoByPosterFileName(posterFileName: string): Record<string, unknown> | null {
    const clean = path.basename(posterFileName);
    const byUrl = this.db
      .prepare('SELECT * FROM videos WHERE poster_url LIKE ? OR poster_path LIKE ? LIMIT 1')
      .get(`%${clean}%`, `%${clean}%`) as Record<string, unknown> | undefined;
    return byUrl || null;
  }

  public upsertVideoRecord(v: {
    id: string;
    projectId: string;
    locationId: string;
    cameraId: string;
    ownerId: string;
    title: string;
    fileName: string;
    storedFilename?: string;
    storagePath?: string;
    sha256?: string;
    mimeType: string;
    fileSizeBytes: number;
    fileUrl: string;
    annotatedVideoPath?: string;
    annotatedVideoUrl?: string;
    posterPath?: string;
    posterUrl?: string;
    recordingDate: string;
    recordingTime: string;
    latitude?: number;
    longitude?: number;
    roadType: string;
    description: string;
    durationSec: number;
    width?: number;
    height?: number;
    fps?: number;
    status: string;
    errorMessage?: string;
    isDemonstration?: boolean;
    createdAt?: string;
    updatedAt?: string;
  }) {
    const now = v.updatedAt || new Date().toISOString();
    const created = v.createdAt || now;
    this.db
      .prepare(
        `INSERT INTO videos (
          id, project_id, location_id, camera_id, owner_id, title, file_name, stored_filename, storage_path, sha256,
          mime_type, file_size_bytes, file_url, annotated_video_path, annotated_video_url, poster_path, poster_url,
          recording_date, recording_time, latitude, longitude, road_type, description, duration_sec, width, height, fps,
          status, error_message, is_archived, is_demonstration, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title=excluded.title,
          annotated_video_path=COALESCE(excluded.annotated_video_path, videos.annotated_video_path),
          annotated_video_url=COALESCE(excluded.annotated_video_url, videos.annotated_video_url),
          poster_path=COALESCE(excluded.poster_path, videos.poster_path),
          poster_url=COALESCE(excluded.poster_url, videos.poster_url),
          duration_sec=CASE WHEN excluded.duration_sec > 0 THEN excluded.duration_sec ELSE videos.duration_sec END,
          width=COALESCE(excluded.width, videos.width),
          height=COALESCE(excluded.height, videos.height),
          fps=COALESCE(excluded.fps, videos.fps),
          status=excluded.status,
          error_message=excluded.error_message,
          updated_at=excluded.updated_at`
      )
      .run(
        v.id,
        v.projectId,
        v.locationId,
        v.cameraId,
        v.ownerId,
        v.title,
        v.fileName,
        v.storedFilename ?? null,
        v.storagePath ?? null,
        v.sha256 ?? null,
        v.mimeType,
        v.fileSizeBytes,
        v.fileUrl,
        v.annotatedVideoPath ?? null,
        v.annotatedVideoUrl ?? null,
        v.posterPath ?? null,
        v.posterUrl ?? null,
        v.recordingDate,
        v.recordingTime,
        v.latitude ?? null,
        v.longitude ?? null,
        v.roadType,
        v.description || '',
        v.durationSec,
        v.width ?? null,
        v.height ?? null,
        v.fps ?? null,
        v.status,
        v.errorMessage ?? null,
        v.isDemonstration ? 1 : 0,
        created,
        now
      );
  }

  public updateVideoStatusAndMedia(
    videoId: string,
    updates: {
      status: string;
      annotatedVideoPath?: string;
      annotatedVideoUrl?: string;
      durationSec?: number;
      width?: number;
      height?: number;
      fps?: number;
      errorMessage?: string | null;
    }
  ) {
    this.db
      .prepare(
        `UPDATE videos SET
          status = ?,
          annotated_video_path = COALESCE(?, annotated_video_path),
          annotated_video_url = COALESCE(?, annotated_video_url),
          duration_sec = COALESCE(?, duration_sec),
          width = COALESCE(?, width),
          height = COALESCE(?, height),
          fps = COALESCE(?, fps),
          error_message = ?,
          updated_at = ?
        WHERE id = ?`
      )
      .run(
        updates.status,
        updates.annotatedVideoPath ?? null,
        updates.annotatedVideoUrl ?? null,
        updates.durationSec ?? null,
        updates.width ?? null,
        updates.height ?? null,
        updates.fps ?? null,
        updates.errorMessage ?? null,
        new Date().toISOString(),
        videoId
      );
  }

  /** Deletes ONLY analysis, conflict events, and annotated metadata — NEVER touches original video row or file! */
  public deleteAnalysisOnly(videoId: string, callerUid: string, isAdmin: boolean): { annotatedPath: string | null } {
    const row = this.getVideoById(videoId);
    if (!row) throw new Error('NOT_FOUND');
    if (!isAdmin && String(row.owner_id) !== callerUid) throw new Error('FORBIDDEN');

    const annotatedPath = row.annotated_video_path ? String(row.annotated_video_path) : null;
    this.runInTransaction(() => {
      this.db.prepare('DELETE FROM video_analyses WHERE video_id = ?').run(videoId);
      this.db.prepare('DELETE FROM conflict_events WHERE video_id = ?').run(videoId);
      this.db
        .prepare(
          `UPDATE videos SET status = 'Uploaded', annotated_video_path = NULL, annotated_video_url = NULL, error_message = NULL, updated_at = ? WHERE id = ?`
        )
        .run(new Date().toISOString(), videoId);
    });
    return { annotatedPath };
  }

  /** Deletes video database record and returns disk paths so caller can remove approved files after user confirmation. */
  public listAllVideosForReconciliation(): Array<{
    id: string;
    owner_id: string;
    file_name: string;
    stored_filename: string | null;
    storage_path: string | null;
    annotated_video_path: string | null;
    poster_path: string | null;
    poster_url: string | null;
    status: string;
    is_demonstration: number;
  }> {
    return this.db
      .prepare(
        `SELECT id, owner_id, file_name, stored_filename, storage_path, annotated_video_path, poster_path, poster_url, status, is_demonstration
         FROM videos WHERE is_demonstration = 0`
      )
      .all() as Array<{
      id: string;
      owner_id: string;
      file_name: string;
      stored_filename: string | null;
      storage_path: string | null;
      annotated_video_path: string | null;
      poster_path: string | null;
      poster_url: string | null;
      status: string;
      is_demonstration: number;
    }>;
  }

  public updateVideoMediaRecovery(
    videoId: string,
    updates: { posterPath?: string | null; posterUrl?: string | null; errorMessage?: string | null }
  ) {
    this.db
      .prepare(
        `UPDATE videos SET
          poster_path = COALESCE(?, poster_path),
          poster_url = COALESCE(?, poster_url),
          error_message = ?,
          updated_at = ?
         WHERE id = ?`
      )
      .run(
        updates.posterPath ?? null,
        updates.posterUrl ?? null,
        updates.errorMessage ?? null,
        new Date().toISOString(),
        videoId
      );
  }

  public deleteVideoAndMetadata(
    videoId: string,
    callerUid: string,
    isAdmin: boolean
  ): { storagePath: string | null; annotatedPath: string | null; posterPath: string | null } {
    const row = this.getVideoById(videoId);
    if (!row) throw new Error('NOT_FOUND');
    if (!isAdmin && String(row.owner_id) !== callerUid) throw new Error('FORBIDDEN');
    const paths = {
      storagePath: row.storage_path ? String(row.storage_path) : null,
      annotatedPath: row.annotated_video_path ? String(row.annotated_video_path) : null,
      posterPath: row.poster_path ? String(row.poster_path) : null,
    };
    this.db.prepare('DELETE FROM videos WHERE id = ?').run(videoId);
    return paths;
  }

  // --- Processing Jobs & Queue Recovery ---
  public upsertProcessingJob(j: {
    id: string;
    videoId: string;
    projectId: string;
    locationId?: string;
    ownerId: string;
    fileUrl: string;
    durationSec: number;
    occurredAtIso?: string;
    status: string;
    progress: number;
    stageMessage?: string;
    engineMode: string;
    analysisQuality?: string;
    modelVersion: string;
    deviceMode?: string;
    queuePosition?: number;
    analyzedFrames?: number;
    processingTimeMs?: number;
    detectedObjectCount?: number;
    trackingCount?: number;
    conflictCount?: number;
    warnings?: string[];
    configJson?: unknown;
    calibrationJson?: unknown;
    timingsJson?: unknown;
    includeGeminiSummary?: boolean;
    errorMessage?: string;
    retryCount?: number;
    createdAt?: string;
    startedAt?: string;
    completedAt?: string;
    updatedAt?: string;
  }) {
    const now = j.updatedAt || new Date().toISOString();
    const created = j.createdAt || now;
    this.db
      .prepare(
        `INSERT INTO processing_jobs (
          id, video_id, project_id, location_id, owner_id, file_url, duration_sec, occurred_at_iso,
          status, progress, stage_message, engine_mode, analysis_quality, model_version, device_mode, queue_position,
          analyzed_frames, processing_time_ms, detected_object_count, tracking_count, conflict_count,
          warnings_json, config_json, calibration_json, timings_json, include_gemini_summary, error_message, retry_count,
          created_at, started_at, completed_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status=excluded.status,
          progress=excluded.progress,
          stage_message=excluded.stage_message,
          engine_mode=excluded.engine_mode,
          model_version=excluded.model_version,
          device_mode=excluded.device_mode,
          queue_position=excluded.queue_position,
          analyzed_frames=excluded.analyzed_frames,
          processing_time_ms=excluded.processing_time_ms,
          detected_object_count=excluded.detected_object_count,
          tracking_count=excluded.tracking_count,
          conflict_count=excluded.conflict_count,
          warnings_json=excluded.warnings_json,
          timings_json=excluded.timings_json,
          error_message=excluded.error_message,
          retry_count=excluded.retry_count,
          started_at=COALESCE(excluded.started_at, processing_jobs.started_at),
          completed_at=COALESCE(excluded.completed_at, processing_jobs.completed_at),
          updated_at=excluded.updated_at`
      )
      .run(
        j.id,
        j.videoId,
        j.projectId,
        j.locationId ?? null,
        j.ownerId,
        j.fileUrl,
        j.durationSec || 0,
        j.occurredAtIso ?? null,
        j.status,
        j.progress ?? 0,
        j.stageMessage ?? null,
        j.engineMode,
        j.analysisQuality || 'balanced',
        j.modelVersion,
        j.deviceMode || 'auto',
        j.queuePosition ?? 0,
        j.analyzedFrames ?? 0,
        j.processingTimeMs ?? 0,
        j.detectedObjectCount ?? 0,
        j.trackingCount ?? 0,
        j.conflictCount ?? 0,
        JSON.stringify(j.warnings || []),
        j.configJson ? JSON.stringify(j.configJson) : null,
        j.calibrationJson ? JSON.stringify(j.calibrationJson) : null,
        j.timingsJson ? JSON.stringify(j.timingsJson) : null,
        j.includeGeminiSummary === false ? 0 : 1,
        j.errorMessage ?? null,
        j.retryCount ?? 0,
        created,
        j.startedAt ?? null,
        j.completedAt ?? null,
        now
      );
  }

  public getJobRow(jobId: string): Record<string, unknown> | null {
    return (
      (this.db.prepare('SELECT * FROM processing_jobs WHERE id = ?').get(jobId) as Record<string, unknown>) ||
      null
    );
  }

  public listJobRows(limit = 80): Array<Record<string, unknown>> {
    return this.db
      .prepare('SELECT * FROM processing_jobs ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
  }

  public recoverInterruptedJobs(): Array<Record<string, unknown>> {
    const activeStatuses = [
      'Queued',
      'Preparing Video',
      'Fast Scan',
      'Detailed Analysis',
      'Analyzing',
      'Processing',
      'AI Analysis',
      'Saving Results',
    ];
    const placeholders = activeStatuses.map(() => '?').join(', ');
    const rows = this.db
      .prepare(`SELECT * FROM processing_jobs WHERE status IN (${placeholders}) ORDER BY created_at ASC`)
      .all(...activeStatuses) as Array<Record<string, unknown>>;
    const now = new Date().toISOString();
    this.runInTransaction(() => {
      for (const r of rows) {
        this.db
          .prepare(
            `UPDATE processing_jobs SET status = 'Queued', progress = 5, stage_message = 'Recovered after unexpected restart; waiting in queue...', updated_at = ? WHERE id = ?`
          )
          .run(now, String(r.id));
      }
    });
    return this.db
      .prepare(`SELECT * FROM processing_jobs WHERE status = 'Queued' ORDER BY created_at ASC`)
      .all() as Array<Record<string, unknown>>;
  }

  /** Transactionally persist completed CV/AI analysis + replace video conflicts without duplicating on retry! */
  public saveVideoAnalysisAndConflicts(input: {
    videoId: string;
    jobId: string;
    projectId: string;
    ownerId: string;
    modelVersion: string;
    engineMode: string;
    calibration?: unknown;
    cvConfig?: unknown;
    thresholds?: unknown;
    detectionsSummary?: unknown;
    tracks: unknown[];
    detections: unknown[];
    trajectories: unknown[];
    unusualActivities?: unknown[];
    trafficIntervals?: unknown[];
    coverage?: unknown;
    aiSummary?: unknown;
    geminiAnalysis?: unknown;
    roadDamage?: {
      summary: Record<string, unknown>;
      defects: Array<Record<string, unknown>>;
    };
    trafficIntelligence?: Record<string, unknown>;
    experimentalRisk?: Record<string, unknown>;
    events: Array<Record<string, unknown>>;
  }) {
    const now = new Date().toISOString();
    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO video_analyses (
            video_id, job_id, project_id, owner_id, model_version, engine_mode,
            calibration_json, cv_config_json, thresholds_json, detections_summary_json,
            tracks_json, detections_json, trajectories_json,
            unusual_activities_json, traffic_intervals_json, coverage_json, ai_summary_json,
            gemini_analysis_json, road_damage_json, traffic_intelligence_json, experimental_risk_json, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(video_id) DO UPDATE SET
            job_id=excluded.job_id,
            model_version=excluded.model_version,
            engine_mode=excluded.engine_mode,
            calibration_json=excluded.calibration_json,
            cv_config_json=excluded.cv_config_json,
            thresholds_json=excluded.thresholds_json,
            detections_summary_json=excluded.detections_summary_json,
            tracks_json=excluded.tracks_json,
            detections_json=excluded.detections_json,
            trajectories_json=excluded.trajectories_json,
            unusual_activities_json=excluded.unusual_activities_json,
            traffic_intervals_json=excluded.traffic_intervals_json,
            coverage_json=excluded.coverage_json,
            ai_summary_json=excluded.ai_summary_json,
            gemini_analysis_json=excluded.gemini_analysis_json,
            road_damage_json=excluded.road_damage_json,
            traffic_intelligence_json=excluded.traffic_intelligence_json,
            experimental_risk_json=excluded.experimental_risk_json,
            updated_at=excluded.updated_at`
        )
        .run(
          input.videoId,
          input.jobId,
          input.projectId,
          input.ownerId,
          input.modelVersion,
          input.engineMode,
          input.calibration ? JSON.stringify(input.calibration) : null,
          input.cvConfig ? JSON.stringify(input.cvConfig) : null,
          input.thresholds ? JSON.stringify(input.thresholds) : null,
          input.detectionsSummary ? JSON.stringify(input.detectionsSummary) : null,
          JSON.stringify(input.tracks || []),
          JSON.stringify(input.detections || []),
          JSON.stringify(input.trajectories || []),
          JSON.stringify(input.unusualActivities || []),
          JSON.stringify(input.trafficIntervals || []),
          input.coverage ? JSON.stringify(input.coverage) : null,
          input.aiSummary ? JSON.stringify(input.aiSummary) : null,
          input.geminiAnalysis ? JSON.stringify(input.geminiAnalysis) : null,
          input.roadDamage ? JSON.stringify(input.roadDamage.summary) : null,
          input.trafficIntelligence ? JSON.stringify(input.trafficIntelligence) : null,
          input.experimentalRisk ? JSON.stringify(input.experimentalRisk) : null,
          now
        );

      if (input.roadDamage) {
        this.db.prepare('DELETE FROM road_defects WHERE video_id = ?').run(input.videoId);
        const insDef = this.db.prepare(`
          INSERT INTO road_defects (
            id, defect_id, video_id, project_id, location_id, owner_id, category, rdd_code, display_label,
            first_timestamp_sec, last_timestamp_sec, best_timestamp_sec, best_frame_number,
            observation_count, peak_confidence, mean_confidence, bbox_json, area_ratio, in_driving_path,
            severity, severity_reason, verification_status, quality_flags_json, evidence_frame_numbers_json,
            evidence_screenshot_path, evidence_screenshot_url, requires_human_inspection, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);
        for (const d of input.roadDamage.defects) {
          insDef.run(
            String(d.id),
            String(d.defectId || d.defect_id || 'DEF-0001'),
            input.videoId,
            String(d.projectId || input.projectId),
            String(d.locationId || ''),
            input.ownerId,
            String(d.category || 'pothole'),
            String(d.rddCode || d.rdd_code || 'D40'),
            String(d.displayLabel || d.display_label || 'Road defect'),
            Number(d.firstTimestampSec ?? d.first_timestamp_sec ?? 0),
            Number(d.lastTimestampSec ?? d.last_timestamp_sec ?? 0),
            Number(d.bestTimestampSec ?? d.best_timestamp_sec ?? 0),
            Number(d.bestFrameNumber ?? d.best_frame_number ?? 0),
            Number(d.observationCount ?? d.observation_count ?? 1),
            Number(d.peakConfidence ?? d.peak_confidence ?? 0.5),
            Number(d.meanConfidence ?? d.mean_confidence ?? 0.5),
            JSON.stringify(d.bbox || { x: 0, y: 0, w: 0, h: 0 }),
            Number(d.areaRatio ?? d.area_ratio ?? 0),
            d.inDrivingPath || d.in_driving_path ? 1 : 0,
            String(d.severity || 'UNKNOWN'),
            String(d.severityReason || d.severity_reason || ''),
            String(d.verificationStatus || d.verification_status || 'Candidate - Requires Inspection'),
            JSON.stringify(d.qualityFlags || d.quality_flags || []),
            JSON.stringify(d.evidenceFrameNumbers || d.evidence_frame_numbers || []),
            d.evidenceScreenshotPath ? String(d.evidenceScreenshotPath) : null,
            d.evidenceScreenshotUrl ? String(d.evidenceScreenshotUrl) : null,
            1,
            now,
            now
          );
        }
      }

      if (input.trafficIntelligence) {
        const ti = input.trafficIntelligence;
        this.db
          .prepare(
            `INSERT INTO traffic_analytics (
              video_id, project_id, location_id, owner_id, total_unique_vehicles, total_unique_pedestrians,
              overall_density_level, peak_concurrent_vehicles, wrong_way_status, wrong_way_count,
              congestion_count, sudden_braking_count, payload_json, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(video_id) DO UPDATE SET
              total_unique_vehicles=excluded.total_unique_vehicles,
              total_unique_pedestrians=excluded.total_unique_pedestrians,
              overall_density_level=excluded.overall_density_level,
              peak_concurrent_vehicles=excluded.peak_concurrent_vehicles,
              wrong_way_status=excluded.wrong_way_status,
              wrong_way_count=excluded.wrong_way_count,
              congestion_count=excluded.congestion_count,
              sudden_braking_count=excluded.sudden_braking_count,
              payload_json=excluded.payload_json,
              updated_at=excluded.updated_at`
          )
          .run(
            input.videoId,
            input.projectId,
            String(ti.locationId || ''),
            input.ownerId,
            Number(ti.totalUniqueVehicles ?? 0),
            Number(ti.totalUniquePedestrians ?? 0),
            String(ti.overallDensityLevel ?? 'LOW'),
            Number(ti.peakConcurrentVehicles ?? 0),
            String(ti.wrongWayStatus ?? 'REQUIRES_DIRECTION_CONFIG'),
            Array.isArray(ti.wrongWayEvents) ? ti.wrongWayEvents.length : 0,
            Array.isArray(ti.congestionEvents) ? ti.congestionEvents.length : 0,
            Array.isArray(ti.suddenBrakingEvents) ? ti.suddenBrakingEvents.length : 0,
            JSON.stringify(ti),
            now
          );
      }

      if (input.experimentalRisk) {
        const rk = input.experimentalRisk;
        this.db
          .prepare(
            `INSERT INTO risk_assessments (
              id, scope_type, scope_id, scope_name, project_id, location_id, video_id, owner_id,
              risk_category, risk_score, data_completeness_pct, evidence_quality, location_available,
              inspection_priority_rank, payload_json, computed_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
              risk_category=excluded.risk_category,
              risk_score=excluded.risk_score,
              data_completeness_pct=excluded.data_completeness_pct,
              evidence_quality=excluded.evidence_quality,
              location_available=excluded.location_available,
              inspection_priority_rank=excluded.inspection_priority_rank,
              payload_json=excluded.payload_json,
              computed_at=excluded.computed_at`
          )
          .run(
            String(rk.id || `risk_video_${input.videoId}`),
            String(rk.scopeType || 'video'),
            String(rk.scopeId || input.videoId),
            String(rk.scopeName || input.videoId),
            input.projectId,
            rk.locationId ? String(rk.locationId) : null,
            input.videoId,
            input.ownerId,
            String(rk.riskCategory || 'INSUFFICIENT DATA'),
            typeof rk.riskScore === 'number' ? rk.riskScore : null,
            Number(rk.dataCompletenessPct ?? 0),
            String(rk.evidenceQuality || 'INSUFFICIENT'),
            rk.locationAvailable ? 1 : 0,
            String(rk.inspectionPriorityRank || 'INSPECTION_NEEDED_POOR_EVIDENCE'),
            JSON.stringify(rk),
            String(rk.computedAt || now)
          );
      }

      if (input.calibration) {
        const cal = input.calibration as {
          mode?: string;
          quality_label?: string;
          reprojection_error_m?: number;
        };
        this.db
          .prepare(
            `INSERT INTO calibration_settings (id, video_id, owner_id, mode, point_pairs_json, quality_label, reprojection_error_m, created_at, updated_at)
             VALUES (?, ?, ?, ?, '[]', ?, ?, ?, ?)
             ON CONFLICT(id) DO UPDATE SET mode=excluded.mode, quality_label=excluded.quality_label, reprojection_error_m=excluded.reprojection_error_m, updated_at=excluded.updated_at`
          )
          .run(
            `cal_${input.videoId}`,
            input.videoId,
            input.ownerId,
            cal.mode || 'uncalibrated_pixel',
            cal.quality_label ?? null,
            cal.reprojection_error_m ?? null,
            now,
            now
          );
      }

      // Deduplicate on retry: remove older events for this videoId before inserting fresh ones
      this.db.prepare('DELETE FROM conflict_events WHERE video_id = ?').run(input.videoId);

      const insertEvt = this.db.prepare(`
        INSERT INTO conflict_events (
          id, video_id, project_id, location_id, owner_id, job_id, timestamp_sec, frame_number,
          conflict_type, original_conflict_type, severity, interaction_tier, risk_score, risk_category,
          detection_confidence, measurement_quality, involved_track_ids_json, road_users_json,
          estimated_ttc_sec, estimated_pet_sec, min_separation_m, min_separation_px,
          closing_speed_m_per_s, closing_speed_px_per_s, heading_convergence_deg,
          evasive_maneuver_detected, movement_direction, contributing_factors_json,
          measurement_limitations_json, location_xy_json, location_world_m_json,
          evidence_screenshot_path, evidence_screenshot_url, evidence_summary, validation_status,
          reviewed_by, analyst_notes, ai_explanation, occurred_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const ev of input.events) {
        insertEvt.run(
          String(ev.id),
          input.videoId,
          String(ev.projectId || input.projectId),
          String(ev.locationId || ''),
          input.ownerId,
          input.jobId,
          Number(ev.timestampSec || 0),
          Number(ev.frameNumber || 0),
          String(ev.conflictType || 'Other potential conflict'),
          String(ev.originalConflictType || ev.conflictType || 'Other potential conflict'),
          String(ev.severity || 'medium'),
          ev.interactionTier ? String(ev.interactionTier) : null,
          Number(ev.riskScore || 0),
          String(ev.riskCategory || 'Medium'),
          Number(ev.detectionConfidence ?? 0.5),
          String(ev.measurementQuality || 'Moderate confidence'),
          JSON.stringify(ev.involvedTrackIds || []),
          JSON.stringify(ev.roadUsers || []),
          typeof ev.estimatedTtcSec === 'number' ? ev.estimatedTtcSec : null,
          typeof ev.estimatedPetSec === 'number' ? ev.estimatedPetSec : null,
          typeof ev.estimatedMinSeparationMeters === 'number' ? ev.estimatedMinSeparationMeters : null,
          typeof ev.estimatedMinSeparationPx === 'number' ? ev.estimatedMinSeparationPx : null,
          typeof ev.relativeSpeedMps === 'number' ? ev.relativeSpeedMps : null,
          typeof ev.relativeSpeedPxPerSec === 'number' ? ev.relativeSpeedPxPerSec : null,
          typeof ev.trajectoryConvergenceDeg === 'number' ? ev.trajectoryConvergenceDeg : null,
          ev.evasiveManeuverDetected ? 1 : 0,
          ev.movementDirection ? String(ev.movementDirection) : null,
          JSON.stringify(ev.contributingFactors || []),
          JSON.stringify(ev.measurementLimitations || []),
          ev.locationXy ? JSON.stringify(ev.locationXy) : null,
          ev.locationWorldM ? JSON.stringify(ev.locationWorldM) : null,
          ev.evidenceScreenshotPath ? String(ev.evidenceScreenshotPath) : null,
          ev.evidenceScreenshotUrl ? String(ev.evidenceScreenshotUrl) : null,
          String(ev.evidenceSummary || ''),
          String(ev.validationStatus || 'Pending review'),
          ev.reviewedBy ? String(ev.reviewedBy) : null,
          ev.analystNotes ? String(ev.analystNotes) : null,
          ev.aiExplanation ? String(ev.aiExplanation) : null,
          String(ev.occurredAt || now),
          String(ev.createdAt || now),
          now
        );
      }
    });
  }

  public reviewConflictEvent(
    eventId: string,
    callerUid: string,
    isAdmin: boolean,
    updates: { validationStatus: string; conflictType: string; analystNotes?: string; reviewedBy: string }
  ): boolean {
    const row = this.db.prepare('SELECT owner_id FROM conflict_events WHERE id = ?').get(eventId) as
      | { owner_id?: string }
      | undefined;
    if (!row) return false;
    if (!isAdmin && row.owner_id !== callerUid) throw new Error('FORBIDDEN');
    this.db
      .prepare(
        `UPDATE conflict_events SET validation_status = ?, conflict_type = ?, analyst_notes = ?, reviewed_by = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        updates.validationStatus,
        updates.conflictType,
        updates.analystNotes ?? null,
        updates.reviewedBy,
        new Date().toISOString(),
        eventId
      );
    return true;
  }

  public upsertReport(r: {
    id: string;
    projectId: string;
    ownerId: string;
    videoId?: string;
    title: string;
    reportType: string;
    dateRangeStart: string;
    dateRangeEnd: string;
    summary: string;
    aiExecutiveSummary?: string;
    metricsSnapshot: unknown;
    includedLocationIds: string[];
    pdfPath?: string;
    csvPath?: string;
    jsonPath?: string;
    createdByName: string;
    createdAt?: string;
  }) {
    const now = new Date().toISOString();
    const created = r.createdAt || now;
    const primaryReportPath = r.pdfPath ?? r.csvPath ?? r.jsonPath ?? null;
    this.db
      .prepare(
        `INSERT INTO reports (
          id, project_id, owner_id, video_id, title, report_type, date_range_start, date_range_end,
          summary, ai_executive_summary, metrics_snapshot_json, included_location_ids_json,
          pdf_path, csv_path, json_path, report_path, created_by_name, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          title=excluded.title,
          summary=excluded.summary,
          ai_executive_summary=excluded.ai_executive_summary,
          metrics_snapshot_json=excluded.metrics_snapshot_json,
          included_location_ids_json=excluded.included_location_ids_json,
          pdf_path=COALESCE(excluded.pdf_path, reports.pdf_path),
          csv_path=COALESCE(excluded.csv_path, reports.csv_path),
          json_path=COALESCE(excluded.json_path, reports.json_path),
          report_path=COALESCE(excluded.report_path, reports.report_path),
          updated_at=excluded.updated_at`
      )
      .run(
        r.id,
        r.projectId,
        r.ownerId,
        r.videoId ?? null,
        r.title,
        r.reportType,
        r.dateRangeStart,
        r.dateRangeEnd,
        r.summary,
        r.aiExecutiveSummary ?? null,
        JSON.stringify(r.metricsSnapshot || {}),
        JSON.stringify(r.includedLocationIds || []),
        r.pdfPath ?? null,
        r.csvPath ?? null,
        r.jsonPath ?? null,
        primaryReportPath,
        r.createdByName,
        created,
        now
      );
  }

  public getReportRow(reportId: string): Record<string, unknown> | null {
    return (
      (this.db.prepare('SELECT * FROM reports WHERE id = ?').get(reportId) as Record<string, unknown>) ||
      null
    );
  }

  public updateReportArtifactPath(reportId: string, format: 'pdf' | 'csv' | 'json', fullPath: string) {
    const col = format === 'pdf' ? 'pdf_path' : format === 'csv' ? 'csv_path' : 'json_path';
    this.db
      .prepare(`UPDATE reports SET ${col} = ?, report_path = COALESCE(?, report_path), updated_at = ? WHERE id = ?`)
      .run(fullPath, fullPath, new Date().toISOString(), reportId);
  }

  public deleteReport(reportId: string, callerUid: string, isAdmin: boolean): boolean {
    const row = this.getReportRow(reportId);
    if (!row) return false;
    if (!isAdmin && String(row.owner_id) !== callerUid) throw new Error('FORBIDDEN');
    this.db.prepare('DELETE FROM reports WHERE id = ?').run(reportId);
    return true;
  }

  public upsertRecommendation(rec: {
    id: string;
    projectId: string;
    locationId: string;
    fingerprintId?: string;
    ownerId: string;
    title: string;
    category: string;
    priority: string;
    rationale?: string;
    evidenceSummary?: string;
    implementationSteps?: string[];
    status?: string;
    generatedByAi?: boolean;
    createdAt?: string;
  }) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO recommendations (
          id, project_id, location_id, fingerprint_id, owner_id, title, category,
          priority, rationale, evidence_summary, implementation_steps_json, status, generated_by_ai, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          status=excluded.status,
          priority=excluded.priority,
          updated_at=excluded.updated_at`
      )
      .run(
        rec.id,
        rec.projectId,
        rec.locationId,
        rec.fingerprintId ?? null,
        rec.ownerId,
        rec.title,
        rec.category,
        rec.priority,
        rec.rationale || '',
        rec.evidenceSummary || '',
        JSON.stringify(rec.implementationSteps || []),
        rec.status || 'Proposed',
        rec.generatedByAi ? 1 : 0,
        rec.createdAt || now,
        now
      );
  }

  public saveNotification(n: {
    id: string;
    userId: string;
    title: string;
    message: string;
    severity: string;
    read?: boolean;
    linkPath?: string;
    createdAt?: string;
  }) {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO notifications (id, user_id, title, message, severity, read, link_path, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        n.id,
        n.userId,
        n.title,
        n.message,
        n.severity,
        n.read ? 1 : 0,
        n.linkPath ?? null,
        n.createdAt || new Date().toISOString()
      );
  }

  public markNotificationRead(id: string, userId: string) {
    this.db.prepare('UPDATE notifications SET read = 1 WHERE id = ? AND user_id = ?').run(id, userId);
  }

  public saveSettings(
    ownerId: string,
    s: {
      lowMax: number;
      mediumMax: number;
      highMax: number;
      maxUploadMb: number;
      processingDevice?: string;
      autoBackupEnabled?: boolean;
      storageRoot?: string;
    }
  ) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO app_settings (owner_id, low_max, medium_max, high_max, max_upload_mb, processing_device, auto_backup_enabled, storage_root, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(owner_id) DO UPDATE SET
           low_max=excluded.low_max,
           medium_max=excluded.medium_max,
           high_max=excluded.high_max,
           max_upload_mb=excluded.max_upload_mb,
           processing_device=excluded.processing_device,
           auto_backup_enabled=excluded.auto_backup_enabled,
           storage_root=COALESCE(excluded.storage_root, app_settings.storage_root),
           updated_at=excluded.updated_at`
      )
      .run(
        ownerId,
        s.lowMax,
        s.mediumMax,
        s.highMax,
        s.maxUploadMb,
        s.processingDevice || 'auto',
        s.autoBackupEnabled === false ? 0 : 1,
        s.storageRoot ?? null,
        now
      );
  }

  public getAppSettings(ownerId: string): { processingDevice: 'auto' | 'cpu' | 'cuda'; autoBackupEnabled: boolean } {
    const r = this.db
      .prepare('SELECT processing_device, auto_backup_enabled FROM app_settings WHERE owner_id = ?')
      .get(ownerId) as { processing_device?: string; auto_backup_enabled?: number } | undefined;
    const rawDev = String(r?.processing_device || 'auto');
    const processingDevice = rawDev === 'cpu' || rawDev === 'cuda' ? rawDev : 'auto';
    return {
      processingDevice,
      autoBackupEnabled: r ? Boolean(r.auto_backup_enabled) : true,
    };
  }

  public setStorageMetadata(key: string, value: unknown) {
    this.db
      .prepare(
        `INSERT INTO storage_metadata (key, value_json, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`
      )
      .run(key, JSON.stringify(value), new Date().toISOString());
  }

  public appendAuditLog(a: {
    id: string;
    actorId: string;
    actorName: string;
    actorRole: string;
    action: string;
    targetType: string;
    targetId: string;
    details: string;
  }) {
    this.db
      .prepare(
        `INSERT INTO audit_logs (id, actor_id, actor_name, actor_role, action, target_type, target_id, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        a.id,
        a.actorId,
        a.actorName,
        a.actorRole,
        a.action,
        a.targetType,
        a.targetId,
        a.details,
        new Date().toISOString()
      );
  }

  public insertBackupHistory(b: SqliteBackupRow) {
    this.db
      .prepare(
        `INSERT INTO backups_history (
          id, owner_id, backup_dir, db_sha256, total_bytes, includes_reports, includes_evidence,
          verified, status, notes, backup_type, provider, file_count, backup_status,
          last_verified_at, cloud_object_key, error_message, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        b.id,
        b.owner_id,
        b.backup_dir,
        b.db_sha256,
        b.total_bytes,
        b.includes_reports,
        b.includes_evidence,
        b.verified,
        b.status,
        b.notes,
        b.backup_type ?? 'manual',
        b.provider ?? 'local',
        b.file_count ?? 1,
        b.backup_status ?? b.status,
        b.last_verified_at ?? (b.verified ? b.created_at : null),
        b.cloud_object_key ?? null,
        b.error_message ?? null,
        b.created_at
      );
  }

  public updateBackupVerification(
    id: string,
    verified: boolean,
    status: string,
    errorMessage?: string | null,
    cloudObjectKey?: string | null
  ) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE backups_history SET
          verified = ?,
          status = ?,
          backup_status = ?,
          last_verified_at = ?,
          error_message = ?,
          cloud_object_key = COALESCE(?, cloud_object_key)
         WHERE id = ?`
      )
      .run(verified ? 1 : 0, status, status, now, errorMessage ?? null, cloudObjectKey ?? null, id);
  }

  public listBackupsHistory(): SqliteBackupRow[] {
    return this.db
      .prepare('SELECT * FROM backups_history ORDER BY created_at DESC LIMIT 40')
      .all() as unknown as SqliteBackupRow[];
  }

  public getBackupById(id: string): SqliteBackupRow | null {
    return (
      (this.db.prepare('SELECT * FROM backups_history WHERE id = ?').get(id) as unknown as SqliteBackupRow) ||
      null
    );
  }

  // --- Phase 2-4 Road Damage, Traffic Intelligence & Risk Queries ---
  public listRoadDefectsForUser(callerUid: string, isAdmin: boolean, videoId?: string): Array<Record<string, unknown>> {
    const rows = isAdmin
      ? videoId
        ? (this.db.prepare('SELECT * FROM road_defects WHERE video_id = ? ORDER BY best_timestamp_sec ASC').all(videoId) as Array<Record<string, unknown>>)
        : (this.db.prepare('SELECT * FROM road_defects ORDER BY created_at DESC LIMIT 500').all() as Array<Record<string, unknown>>)
      : videoId
        ? (this.db.prepare('SELECT * FROM road_defects WHERE owner_id = ? AND video_id = ? ORDER BY best_timestamp_sec ASC').all(callerUid, videoId) as Array<Record<string, unknown>>)
        : (this.db.prepare('SELECT * FROM road_defects WHERE owner_id = ? ORDER BY created_at DESC LIMIT 500').all(callerUid) as Array<Record<string, unknown>>);

    return rows.map((r) => ({
      id: r.id,
      defectId: r.defect_id,
      videoId: r.video_id,
      projectId: r.project_id,
      locationId: r.location_id,
      ownerId: r.owner_id,
      category: r.category,
      rddCode: r.rdd_code,
      displayLabel: r.display_label,
      firstTimestampSec: Number(r.first_timestamp_sec || 0),
      lastTimestampSec: Number(r.last_timestamp_sec || 0),
      bestTimestampSec: Number(r.best_timestamp_sec || 0),
      bestFrameNumber: Number(r.best_frame_number || 0),
      observationCount: Number(r.observation_count || 1),
      peakConfidence: Number(r.peak_confidence || 0),
      meanConfidence: Number(r.mean_confidence || 0),
      bbox: safeJsonParse(r.bbox_json, { x: 0, y: 0, w: 0, h: 0 }),
      areaRatio: Number(r.area_ratio || 0),
      inDrivingPath: Boolean(r.in_driving_path),
      severity: r.severity,
      severityReason: r.severity_reason,
      verificationStatus: r.verification_status,
      qualityFlags: safeJsonParse<string[]>(r.quality_flags_json, []),
      evidenceFrameNumbers: safeJsonParse<number[]>(r.evidence_frame_numbers_json, []),
      evidenceScreenshotUrl: r.evidence_screenshot_url ?? undefined,
      requiresHumanInspection: Boolean(r.requires_human_inspection),
      analystNotes: r.analyst_notes ?? undefined,
      reviewedBy: r.reviewed_by ?? undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  public inspectRoadDefect(
    defectRowId: string,
    callerUid: string,
    isAdmin: boolean,
    updates: { verificationStatus: string; severity?: string; analystNotes?: string; reviewedBy: string }
  ): boolean {
    const row = this.db.prepare('SELECT owner_id FROM road_defects WHERE id = ?').get(defectRowId) as
      | { owner_id?: string }
      | undefined;
    if (!row) return false;
    if (!isAdmin && row.owner_id !== callerUid) throw new Error('FORBIDDEN');
    this.db
      .prepare(
        `UPDATE road_defects SET verification_status = ?, severity = COALESCE(?, severity), analyst_notes = ?, reviewed_by = ?, updated_at = ? WHERE id = ?`
      )
      .run(
        updates.verificationStatus,
        updates.severity ?? null,
        updates.analystNotes ?? null,
        updates.reviewedBy,
        new Date().toISOString(),
        defectRowId
      );
    return true;
  }

  public listTrafficAnalyticsForUser(callerUid: string, isAdmin: boolean, videoId?: string): Array<Record<string, unknown>> {
    const rows = isAdmin
      ? videoId
        ? (this.db.prepare('SELECT * FROM traffic_analytics WHERE video_id = ?').all(videoId) as Array<Record<string, unknown>>)
        : (this.db.prepare('SELECT * FROM traffic_analytics ORDER BY updated_at DESC LIMIT 200').all() as Array<Record<string, unknown>>)
      : videoId
        ? (this.db.prepare('SELECT * FROM traffic_analytics WHERE owner_id = ? AND video_id = ?').all(callerUid, videoId) as Array<Record<string, unknown>>)
        : (this.db.prepare('SELECT * FROM traffic_analytics WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 200').all(callerUid) as Array<Record<string, unknown>>);
    return rows
      .map((r) => safeJsonParse<Record<string, unknown> | null>(r.payload_json, null))
      .filter((x): x is Record<string, unknown> => x !== null);
  }

  public listRiskAssessmentsForUser(callerUid: string, isAdmin: boolean): Array<Record<string, unknown>> {
    const rows = isAdmin
      ? (this.db.prepare('SELECT * FROM risk_assessments ORDER BY computed_at DESC LIMIT 200').all() as Array<Record<string, unknown>>)
      : (this.db.prepare('SELECT * FROM risk_assessments WHERE owner_id = ? ORDER BY computed_at DESC LIMIT 200').all(callerUid) as Array<Record<string, unknown>>);
    return rows
      .map((r) => safeJsonParse<Record<string, unknown> | null>(r.payload_json, null))
      .filter((x): x is Record<string, unknown> => x !== null);
  }

  // --- ROADSHOW 3.0 — 3D Scenes & Validation Lab Missed Events ---
  public listRoad3DScenesForUser(callerUid: string, isAdmin: boolean): Array<Record<string, unknown>> {
    const rows = isAdmin
      ? (this.db.prepare('SELECT * FROM road_3d_scenes ORDER BY updated_at DESC LIMIT 120').all() as Array<Record<string, unknown>>)
      : (this.db.prepare('SELECT * FROM road_3d_scenes WHERE owner_id = ? ORDER BY updated_at DESC LIMIT 120').all(callerUid) as Array<Record<string, unknown>>);
    return rows
      .map((r) => safeJsonParse<Record<string, unknown> | null>(r.payload_json, null))
      .filter((x): x is Record<string, unknown> => x !== null);
  }

  public upsertRoad3DScene(scene: {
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
  }) {
    const now = new Date().toISOString();
    const record = {
      ...scene,
      createdAt: scene.createdAt || now,
      updatedAt: now,
    };
    this.db
      .prepare(
        `INSERT INTO road_3d_scenes (
          id, project_id, location_id, video_id, owner_id, title,
          input_type, reliability, topology, payload_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          project_id = excluded.project_id,
          location_id = excluded.location_id,
          video_id = excluded.video_id,
          title = excluded.title,
          input_type = excluded.input_type,
          reliability = excluded.reliability,
          topology = excluded.topology,
          payload_json = excluded.payload_json,
          updated_at = excluded.updated_at`
      )
      .run(
        record.id,
        record.projectId,
        record.locationId ?? null,
        record.videoId ?? null,
        record.ownerId,
        record.title,
        record.inputType,
        record.reliability,
        record.topology,
        JSON.stringify(record),
        record.createdAt,
        record.updatedAt
      );
    return record;
  }

  public deleteRoad3DScene(sceneId: string, callerUid: string, isAdmin: boolean): boolean {
    const row = this.db.prepare('SELECT owner_id FROM road_3d_scenes WHERE id = ?').get(sceneId) as
      | { owner_id?: string }
      | undefined;
    if (!row) return false;
    if (!isAdmin && row.owner_id !== callerUid) throw new Error('FORBIDDEN');
    this.db.prepare('DELETE FROM road_3d_scenes WHERE id = ?').run(sceneId);
    return true;
  }

  public listMissedEventsForUser(callerUid: string, isAdmin: boolean): Array<Record<string, unknown>> {
    const rows = isAdmin
      ? (this.db.prepare('SELECT * FROM missed_events ORDER BY created_at DESC LIMIT 300').all() as Array<Record<string, unknown>>)
      : (this.db.prepare('SELECT * FROM missed_events WHERE owner_id = ? ORDER BY created_at DESC LIMIT 300').all(callerUid) as Array<Record<string, unknown>>);
    return rows.map((r) => ({
      id: String(r.id),
      projectId: String(r.project_id),
      videoId: String(r.video_id),
      locationId: String(r.location_id),
      ownerId: String(r.owner_id),
      timestampSec: Number(r.timestamp_sec || 0),
      roadUsers: safeJsonParse<string[]>(r.road_users_json, []),
      conflictType: String(r.conflict_type),
      lightingCondition: String(r.lighting_condition || 'unspecified'),
      description: String(r.description || ''),
      loggedByUid: String(r.logged_by_uid),
      loggedByName: String(r.logged_by_name),
      createdAt: String(r.created_at),
    }));
  }

  public upsertMissedEvent(m: {
    id: string;
    projectId: string;
    videoId: string;
    locationId: string;
    ownerId: string;
    timestampSec: number;
    roadUsers: string[];
    conflictType: string;
    lightingCondition: string;
    description: string;
    loggedByUid: string;
    loggedByName: string;
    createdAt?: string;
  }) {
    const createdAt = m.createdAt || new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO missed_events (
          id, project_id, video_id, location_id, owner_id, timestamp_sec,
          road_users_json, conflict_type, lighting_condition, description,
          logged_by_uid, logged_by_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          timestamp_sec = excluded.timestamp_sec,
          road_users_json = excluded.road_users_json,
          conflict_type = excluded.conflict_type,
          lighting_condition = excluded.lighting_condition,
          description = excluded.description`
      )
      .run(
        m.id,
        m.projectId,
        m.videoId,
        m.locationId,
        m.ownerId,
        Number(m.timestampSec || 0),
        JSON.stringify(m.roadUsers || []),
        m.conflictType,
        m.lightingCondition || 'unspecified',
        m.description || '',
        m.loggedByUid,
        m.loggedByName,
        createdAt
      );
    return { ...m, createdAt };
  }

  public deleteMissedEvent(missedId: string, callerUid: string, isAdmin: boolean): boolean {
    const row = this.db.prepare('SELECT owner_id FROM missed_events WHERE id = ?').get(missedId) as
      | { owner_id?: string }
      | undefined;
    if (!row) return false;
    if (!isAdmin && row.owner_id !== callerUid) throw new Error('FORBIDDEN');
    this.db.prepare('DELETE FROM missed_events WHERE id = ?').run(missedId);
    return true;
  }
}
