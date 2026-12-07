import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  canTransitionIncident,
  canTransitionInspection,
  resolveEffectiveOrgRole,
} from '../engine/validation';
import type {
  CommandCentreFeedItem,
  CommandCentreOverview,
  IncidentHistoryRecord,
  IncidentPriority,
  IncidentRecord,
  IncidentStatus,
  InspectionEvidenceStage,
  InspectionFindingRecord,
  InspectionTaskRecord,
  InspectionTaskStatus,
  OperationalMetricsSummary,
  OperationalReportRecord,
  OrgMembershipRecord,
  OrgRole,
  OrganisationRecord,
  OrganisationType,
  VideoSourceConnectionStatus,
  VideoSourceRecord,
  VideoSourceType,
} from '../types/roadshadow';

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function hashPasswordScryptLocal(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export interface ActorIdentity {
  uid: string;
  name: string;
  orgRole: OrgRole;
  orgId: string;
  isSuperAdmin: boolean;
}

export class Phase6Store {
  constructor(
    private db: DatabaseSync,
    private runInTransaction: <T>(fn: () => T) => T
  ) {}

  public static applyMigrationV5(db: DatabaseSync): void {
    const ensureCol = (table: string, col: string, ddl: string) => {
      const cols = new Set(
        (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>).map((c) =>
          String(c.name || '')
        )
      );
      if (!cols.has(col)) {
        db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl};`);
      }
    };

    db.exec(`
      CREATE TABLE IF NOT EXISTS organisations (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        org_type TEXT NOT NULL DEFAULT 'Traffic management organisation',
        settings_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS org_memberships (
        id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
        uid TEXT NOT NULL REFERENCES users(uid) ON DELETE CASCADE,
        org_role TEXT NOT NULL CHECK(org_role IN (
          'SUPER_ADMIN','ORGANISATION_ADMIN','INCIDENT_REVIEWER','FIELD_INSPECTOR','ANALYST','VIEWER'
        )),
        department TEXT NOT NULL DEFAULT 'Road Safety Operations',
        status TEXT NOT NULL DEFAULT 'Active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE(org_id, uid)
      );
      CREATE INDEX IF NOT EXISTS idx_org_members_uid ON org_memberships(uid);
      CREATE INDEX IF NOT EXISTS idx_org_members_org ON org_memberships(org_id);

      CREATE TABLE IF NOT EXISTS video_sources (
        id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
        project_id TEXT NOT NULL,
        location_id TEXT,
        camera_id TEXT,
        owner_id TEXT NOT NULL,
        source_name TEXT NOT NULL,
        source_type TEXT NOT NULL,
        connection_status TEXT NOT NULL DEFAULT 'UNAVAILABLE',
        processing_status TEXT NOT NULL DEFAULT 'Idle',
        permission_status TEXT NOT NULL DEFAULT 'AUTHORISED',
        last_connected_at TEXT,
        last_processed_at TEXT,
        last_error TEXT,
        config_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_video_sources_org ON video_sources(org_id);

      CREATE TABLE IF NOT EXISTS incidents (
        id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
        source_event_id TEXT NOT NULL,
        source_event_table TEXT NOT NULL,
        video_id TEXT,
        project_id TEXT NOT NULL,
        location_id TEXT,
        owner_id TEXT NOT NULL,
        incident_type TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        ai_confidence REAL,
        severity TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'MEDIUM',
        status TEXT NOT NULL DEFAULT 'NEW',
        assigned_department TEXT,
        assigned_to_uid TEXT,
        assigned_to_name TEXT,
        timestamp_sec REAL,
        latitude REAL,
        longitude REAL,
        location_available INTEGER NOT NULL DEFAULT 0,
        evidence_urls_json TEXT NOT NULL DEFAULT '[]',
        track_ids_json TEXT NOT NULL DEFAULT '[]',
        human_notes TEXT,
        resolution_notes TEXT,
        reviewed_by_uid TEXT,
        reviewed_by_name TEXT,
        reviewed_at TEXT,
        resolved_by_uid TEXT,
        resolved_at TEXT,
        created_by_uid TEXT NOT NULL,
        updated_by_uid TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_incidents_org ON incidents(org_id);
      CREATE INDEX IF NOT EXISTS idx_incidents_status ON incidents(status);
      CREATE INDEX IF NOT EXISTS idx_incidents_source ON incidents(org_id, source_event_id);

      CREATE TABLE IF NOT EXISTS incident_history (
        id TEXT PRIMARY KEY,
        incident_id TEXT NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
        org_id TEXT NOT NULL,
        actor_uid TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        from_status TEXT,
        to_status TEXT NOT NULL,
        action TEXT NOT NULL,
        notes TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_incident_history_inc ON incident_history(incident_id);

      CREATE TABLE IF NOT EXISTS inspection_tasks (
        id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
        defect_ids_json TEXT NOT NULL DEFAULT '[]',
        risk_assessment_id TEXT,
        incident_id TEXT,
        video_id TEXT,
        location_id TEXT,
        owner_id TEXT NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        priority TEXT NOT NULL DEFAULT 'MEDIUM',
        assigned_team TEXT NOT NULL DEFAULT 'Civil Maintenance Team',
        assigned_to_uid TEXT,
        assigned_to_name TEXT,
        status TEXT NOT NULL DEFAULT 'OPEN',
        due_date TEXT,
        latitude REAL,
        longitude REAL,
        location_available INTEGER NOT NULL DEFAULT 0,
        resolution_notes TEXT,
        repair_verified_by_uid TEXT,
        repair_verified_by_name TEXT,
        assigned_at TEXT,
        completed_at TEXT,
        closed_at TEXT,
        created_by_uid TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_inspection_tasks_org ON inspection_tasks(org_id);
      CREATE INDEX IF NOT EXISTS idx_inspection_tasks_status ON inspection_tasks(status);

      CREATE TABLE IF NOT EXISTS inspection_records (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES inspection_tasks(id) ON DELETE CASCADE,
        org_id TEXT NOT NULL,
        inspector_uid TEXT NOT NULL,
        inspector_name TEXT NOT NULL,
        notes TEXT NOT NULL,
        observed_condition TEXT NOT NULL,
        repair_required INTEGER NOT NULL DEFAULT 0,
        evidence_photos_json TEXT NOT NULL DEFAULT '[]',
        gps_lat REAL,
        gps_lng REAL,
        gps_source TEXT NOT NULL DEFAULT 'unavailable',
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_inspection_records_task ON inspection_records(task_id);

      CREATE TABLE IF NOT EXISTS operational_reports (
        id TEXT PRIMARY KEY,
        org_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
        report_type TEXT NOT NULL,
        title TEXT NOT NULL,
        filters_json TEXT NOT NULL DEFAULT '{}',
        metrics_json TEXT NOT NULL DEFAULT '{}',
        summary_text TEXT NOT NULL,
        limitations_text TEXT NOT NULL,
        generated_by_uid TEXT NOT NULL,
        generated_by_name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_operational_reports_org ON operational_reports(org_id);
    `);

    ensureCol('notifications', 'org_id', 'TEXT');
    ensureCol('notifications', 'category', `TEXT NOT NULL DEFAULT 'system'`);
    ensureCol('notifications', 'priority', `TEXT NOT NULL DEFAULT 'MEDIUM'`);
    ensureCol('notifications', 'dedup_key', 'TEXT');
    ensureCol('notifications', 'related_type', 'TEXT');
    ensureCol('notifications', 'related_id', 'TEXT');
    ensureCol('notifications', 'escalated', 'INTEGER NOT NULL DEFAULT 0');
    db.exec('CREATE INDEX IF NOT EXISTS idx_notifications_dedup ON notifications(dedup_key);');

    ensureCol('audit_logs', 'org_id', 'TEXT');
    ensureCol('audit_logs', 'metadata_json', 'TEXT');
  }

  // =========================================================================
  // Organisations & Memberships
  // =========================================================================

  private mapOrganisation(r: Record<string, unknown>): OrganisationRecord {
    const rawSettings = safeJsonParse<Record<string, unknown>>(r.settings_json, {});
    return {
      id: String(r.id),
      name: String(r.name),
      orgType: String(r.org_type) as OrganisationType,
      settings: {
        escalationHours: Number(rawSettings.escalationHours ?? 24),
        emailDeliveryConfigured: Boolean(rawSettings.emailDeliveryConfigured),
        smsDeliveryConfigured: Boolean(rawSettings.smsDeliveryConfigured),
        requireResolutionNotes: rawSettings.requireResolutionNotes !== false,
        notifyCategories: Array.isArray(rawSettings.notifyCategories)
          ? rawSettings.notifyCategories.map(String)
          : ['incident', 'inspection', 'stream', 'processing'],
        priorityFilter: (rawSettings.priorityFilter as IncidentPriority | 'ALL') || 'ALL',
        frequency:
          (rawSettings.frequency as 'immediate' | 'hourly_digest' | 'daily_digest') || 'immediate',
      },
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  public ensureUserOrganisation(uid: string): { org: OrganisationRecord; membership: OrgMembershipRecord } {
    const existingMember = this.db
      .prepare(
        `SELECT m.*, u.email, u.display_name, u.last_login, u.role AS legacy_role
         FROM org_memberships m
         JOIN users u ON u.uid = m.uid
         WHERE m.uid = ?
         ORDER BY m.created_at ASC LIMIT 1`
      )
      .get(uid) as Record<string, unknown> | undefined;

    if (existingMember) {
      const orgRow = this.db
        .prepare('SELECT * FROM organisations WHERE id = ?')
        .get(String(existingMember.org_id)) as Record<string, unknown> | undefined;
      if (orgRow) {
        return {
          org: this.mapOrganisation(orgRow),
          membership: {
            id: String(existingMember.id),
            orgId: String(existingMember.org_id),
            uid: String(existingMember.uid),
            email: String(existingMember.email || ''),
            displayName: String(existingMember.display_name || ''),
            orgRole: String(existingMember.org_role) as OrgRole,
            department: String(existingMember.department || 'Road Safety Operations'),
            status: (String(existingMember.status || 'Active') as 'Active' | 'Suspended'),
            lastLogin: existingMember.last_login ? String(existingMember.last_login) : null,
            createdAt: String(existingMember.created_at),
            updatedAt: String(existingMember.updated_at),
          },
        };
      }
    }

    const userRow = this.db
      .prepare('SELECT uid, email, display_name, role, last_login FROM users WHERE uid = ?')
      .get(uid) as Record<string, unknown> | undefined;

    const now = new Date().toISOString();
    const orgId = `org_${uid.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10)}`;
    const totalOrgs = Number(
      (this.db.prepare('SELECT COUNT(*) AS cnt FROM organisations').get() as { cnt?: number })?.cnt || 0
    );
    const orgRole = resolveEffectiveOrgRole(
      String(userRow?.role || 'ANALYST'),
      undefined,
      totalOrgs === 0 && String(userRow?.role) === 'ADMINISTRATOR'
    );
    const orgName = `${String(userRow?.display_name || 'ROADSHOW')} Operations`;
    const memberId = `mem_${crypto.randomBytes(6).toString('hex')}`;

    this.runInTransaction(() => {
      const existingOrg = this.db.prepare('SELECT * FROM organisations WHERE id = ?').get(orgId);
      if (!existingOrg) {
        this.db
          .prepare(
            `INSERT INTO organisations (id, name, org_type, settings_json, created_at, updated_at)
             VALUES (?, ?, 'Traffic management organisation', ?, ?, ?)`
          )
          .run(
            orgId,
            orgName,
            JSON.stringify({
              escalationHours: 24,
              emailDeliveryConfigured: false,
              smsDeliveryConfigured: false,
              requireResolutionNotes: true,
              notifyCategories: ['incident', 'inspection', 'stream', 'processing'],
              priorityFilter: 'ALL',
              frequency: 'immediate',
            }),
            now,
            now
          );
      }

      this.db
        .prepare(
          `INSERT OR IGNORE INTO org_memberships (id, org_id, uid, org_role, department, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'Road Safety Command', 'Active', ?, ?)`
        )
        .run(memberId, orgId, uid, orgRole, now, now);
    });

    const orgRow = this.db.prepare('SELECT * FROM organisations WHERE id = ?').get(orgId) as Record<string, unknown>;
    return {
      org: this.mapOrganisation(orgRow),
      membership: {
        id: memberId,
        orgId,
        uid,
        email: String(userRow?.email || ''),
        displayName: String(userRow?.display_name || ''),
        orgRole,
        department: 'Road Safety Command',
        status: 'Active',
        lastLogin: userRow?.last_login ? String(userRow.last_login) : null,
        createdAt: now,
        updatedAt: now,
      },
    };
  }

  public getOrgUidSet(orgId: string): string[] {
    const rows = this.db
      .prepare('SELECT uid FROM org_memberships WHERE org_id = ?')
      .all(orgId) as Array<{ uid?: string }>;
    return rows.map((r) => String(r.uid || '')).filter(Boolean);
  }

  public listOrganisations(callerOrgId: string, isSuperAdmin: boolean): OrganisationRecord[] {
    const rows = isSuperAdmin
      ? (this.db.prepare('SELECT * FROM organisations ORDER BY created_at DESC').all() as Array<Record<string, unknown>>)
      : (this.db.prepare('SELECT * FROM organisations WHERE id = ?').all(callerOrgId) as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapOrganisation(r));
  }

  public createOrganisation(input: {
    name: string;
    orgType: OrganisationType;
    adminUid?: string;
  }): OrganisationRecord {
    const now = new Date().toISOString();
    const id = `org_${crypto.randomBytes(5).toString('hex')}`;
    const defaultSettings = {
      escalationHours: 24,
      emailDeliveryConfigured: false,
      smsDeliveryConfigured: false,
      requireResolutionNotes: true,
      notifyCategories: ['incident', 'inspection', 'stream', 'processing'],
      priorityFilter: 'ALL',
      frequency: 'immediate',
    };
    this.db
      .prepare(
        `INSERT INTO organisations (id, name, org_type, settings_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(id, input.name.trim().slice(0, 120), input.orgType, JSON.stringify(defaultSettings), now, now);
    const row = this.db.prepare('SELECT * FROM organisations WHERE id = ?').get(id) as Record<string, unknown>;
    return this.mapOrganisation(row);
  }

  public updateOrganisationSettings(orgId: string, updates: Partial<OrganisationRecord['settings']> & { name?: string; orgType?: OrganisationType }): OrganisationRecord | null {
    const row = this.db.prepare('SELECT * FROM organisations WHERE id = ?').get(orgId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const current = this.mapOrganisation(row);
    const nextSettings = {
      ...current.settings,
      ...updates,
      emailDeliveryConfigured: false, // Never falsely enable email without real SMTP config
      smsDeliveryConfigured: false,
    };
    const now = new Date().toISOString();
    this.db
      .prepare('UPDATE organisations SET name = ?, org_type = ?, settings_json = ?, updated_at = ? WHERE id = ?')
      .run(
        updates.name ? updates.name.trim().slice(0, 120) : current.name,
        updates.orgType || current.orgType,
        JSON.stringify(nextSettings),
        now,
        orgId
      );
    const updatedRow = this.db.prepare('SELECT * FROM organisations WHERE id = ?').get(orgId) as Record<string, unknown>;
    return this.mapOrganisation(updatedRow);
  }

  public listOrgMembers(orgId: string): OrgMembershipRecord[] {
    const rows = this.db
      .prepare(
        `SELECT m.*, u.email, u.display_name, u.last_login
         FROM org_memberships m
         JOIN users u ON u.uid = m.uid
         WHERE m.org_id = ?
         ORDER BY m.created_at ASC`
      )
      .all(orgId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      orgId: String(r.org_id),
      uid: String(r.uid),
      email: String(r.email || ''),
      displayName: String(r.display_name || ''),
      orgRole: String(r.org_role) as OrgRole,
      department: String(r.department || 'Road Safety Operations'),
      status: (String(r.status || 'Active') as 'Active' | 'Suspended'),
      lastLogin: r.last_login ? String(r.last_login) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  public addOrgMemberAccount(
    orgId: string,
    input: { displayName: string; email: string; password: string; orgRole: OrgRole; department?: string }
  ): OrgMembershipRecord {
    const normalized = input.email.trim().toLowerCase();
    const existingUser = this.db
      .prepare('SELECT uid FROM users WHERE email = ?')
      .get(normalized) as { uid?: string } | undefined;

    const legacyRole: 'ADMINISTRATOR' | 'ANALYST' | 'VIEWER' =
      input.orgRole === 'SUPER_ADMIN' || input.orgRole === 'ORGANISATION_ADMIN'
        ? 'ADMINISTRATOR'
        : input.orgRole === 'VIEWER'
          ? 'VIEWER'
          : 'ANALYST';

    const now = new Date().toISOString();
    let uid = existingUser?.uid ? String(existingUser.uid) : '';

    this.runInTransaction(() => {
      if (!uid) {
        uid = `loc_${crypto.randomBytes(8).toString('hex')}`;
        this.db
          .prepare(
            `INSERT INTO users (
              uid, email, display_name, password_hash, role, auth_provider, email_verified,
              notify_critical_events, notify_job_completion, notify_weekly_summary, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'local', 1, 1, 1, 0, ?, ?)`
          )
          .run(uid, normalized, input.displayName.trim().slice(0, 120), hashPasswordScryptLocal(input.password), legacyRole, now, now);
      }

      const existingMem = this.db
        .prepare('SELECT id FROM org_memberships WHERE uid = ? AND org_id = ?')
        .get(uid, orgId) as { id?: string } | undefined;
      if (existingMem?.id) {
        throw new Error('This user is already a member of the organisation.');
      }

      const memId = `mem_${crypto.randomBytes(6).toString('hex')}`;
      this.db
        .prepare(
          `INSERT INTO org_memberships (id, org_id, uid, org_role, department, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 'Active', ?, ?)`
        )
        .run(memId, orgId, uid, input.orgRole, (input.department || 'Operations').slice(0, 100), now, now);
    });

    return this.listOrgMembers(orgId).find((m) => m.uid === uid)!;
  }

  public updateOrgMember(
    orgId: string,
    targetUid: string,
    updates: { orgRole?: OrgRole; department?: string; status?: 'Active' | 'Suspended' }
  ): OrgMembershipRecord | null {
    const existing = this.db
      .prepare('SELECT * FROM org_memberships WHERE org_id = ? AND uid = ?')
      .get(orgId, targetUid) as Record<string, unknown> | undefined;
    if (!existing) return null;

    const nextRole = updates.orgRole || (String(existing.org_role) as OrgRole);
    const nextLegacyRole: 'ADMINISTRATOR' | 'ANALYST' | 'VIEWER' =
      nextRole === 'SUPER_ADMIN' || nextRole === 'ORGANISATION_ADMIN'
        ? 'ADMINISTRATOR'
        : nextRole === 'VIEWER'
          ? 'VIEWER'
          : 'ANALYST';

    const now = new Date().toISOString();
    this.runInTransaction(() => {
      this.db
        .prepare(
          `UPDATE org_memberships SET org_role = ?, department = ?, status = ?, updated_at = ?
           WHERE org_id = ? AND uid = ?`
        )
        .run(
          nextRole,
          updates.department !== undefined ? updates.department.slice(0, 100) : String(existing.department),
          updates.status || String(existing.status),
          now,
          orgId,
          targetUid
        );
      this.db.prepare('UPDATE users SET role = ?, updated_at = ? WHERE uid = ?').run(nextLegacyRole, now, targetUid);
    });

    return this.listOrgMembers(orgId).find((m) => m.uid === targetUid) || null;
  }

  // =========================================================================
  // Video Sources
  // =========================================================================

  private mapVideoSource(r: Record<string, unknown>): VideoSourceRecord {
    return {
      id: String(r.id),
      orgId: String(r.org_id),
      projectId: String(r.project_id),
      locationId: r.location_id ? String(r.location_id) : undefined,
      cameraId: r.camera_id ? String(r.camera_id) : undefined,
      ownerId: String(r.owner_id),
      sourceName: String(r.source_name),
      sourceType: String(r.source_type) as VideoSourceType,
      connectionStatus: String(r.connection_status) as VideoSourceConnectionStatus,
      processingStatus: String(r.processing_status || 'Idle'),
      permissionStatus: String(r.permission_status || 'AUTHORISED') as VideoSourceRecord['permissionStatus'],
      lastConnectedAt: r.last_connected_at ? String(r.last_connected_at) : null,
      lastProcessedAt: r.last_processed_at ? String(r.last_processed_at) : null,
      lastError: r.last_error ? String(r.last_error) : null,
      config: safeJsonParse<VideoSourceRecord['config']>(r.config_json, {}),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  public listVideoSources(orgId: string, isSuperAdmin: boolean): VideoSourceRecord[] {
    const rows = isSuperAdmin
      ? (this.db.prepare('SELECT * FROM video_sources ORDER BY updated_at DESC').all() as Array<Record<string, unknown>>)
      : (this.db.prepare('SELECT * FROM video_sources WHERE org_id = ? ORDER BY updated_at DESC').all(orgId) as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapVideoSource(r));
  }

  public getVideoSource(sourceId: string): VideoSourceRecord | null {
    const row = this.db.prepare('SELECT * FROM video_sources WHERE id = ?').get(sourceId) as Record<string, unknown> | undefined;
    return row ? this.mapVideoSource(row) : null;
  }

  public upsertVideoSource(input: {
    id?: string;
    orgId: string;
    projectId: string;
    locationId?: string;
    cameraId?: string;
    ownerId: string;
    sourceName: string;
    sourceType: VideoSourceType;
    connectionStatus?: VideoSourceConnectionStatus;
    processingStatus?: string;
    permissionStatus?: VideoSourceRecord['permissionStatus'];
    lastConnectedAt?: string | null;
    lastProcessedAt?: string | null;
    lastError?: string | null;
    config?: VideoSourceRecord['config'];
  }): VideoSourceRecord {
    const now = new Date().toISOString();
    const id = input.id || `src_${crypto.randomBytes(6).toString('hex')}`;
    const defaultStatus: VideoSourceConnectionStatus =
      input.connectionStatus ||
      (input.sourceType === 'Uploaded video' || input.sourceType === 'Uploaded image' || input.sourceType === 'Dashcam / mobile survey'
        ? 'CONNECTED'
        : 'UNAVAILABLE');
    this.db
      .prepare(
        `INSERT INTO video_sources (
          id, org_id, project_id, location_id, camera_id, owner_id, source_name, source_type,
          connection_status, processing_status, permission_status, last_connected_at, last_processed_at, last_error, config_json,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          source_name=excluded.source_name,
          source_type=excluded.source_type,
          location_id=excluded.location_id,
          connection_status=excluded.connection_status,
          processing_status=excluded.processing_status,
          permission_status=excluded.permission_status,
          last_connected_at=COALESCE(excluded.last_connected_at, video_sources.last_connected_at),
          last_processed_at=COALESCE(excluded.last_processed_at, video_sources.last_processed_at),
          last_error=excluded.last_error,
          config_json=excluded.config_json,
          updated_at=excluded.updated_at`
      )
      .run(
        id,
        input.orgId,
        input.projectId,
        input.locationId ?? null,
        input.cameraId ?? null,
        input.ownerId,
        input.sourceName.trim().slice(0, 120),
        input.sourceType,
        defaultStatus,
        input.processingStatus || 'Idle',
        input.permissionStatus || 'AUTHORISED',
        input.lastConnectedAt ?? (defaultStatus === 'CONNECTED' ? now : null),
        input.lastProcessedAt ?? null,
        input.lastError ?? null,
        JSON.stringify(input.config || {}),
        now,
        now
      );
    return this.getVideoSource(id)!;
  }

  public updateVideoSourceConnectionState(
    sourceId: string,
    updates: {
      connectionStatus: VideoSourceConnectionStatus;
      processingStatus?: string;
      lastConnectedAt?: string | null;
      lastError?: string | null;
      config?: VideoSourceRecord['config'];
    }
  ): VideoSourceRecord | null {
    const existing = this.getVideoSource(sourceId);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE video_sources SET
          connection_status = ?,
          processing_status = COALESCE(?, processing_status),
          last_connected_at = COALESCE(?, last_connected_at),
          last_error = ?,
          config_json = COALESCE(?, config_json),
          updated_at = ?
         WHERE id = ?`
      )
      .run(
        updates.connectionStatus,
        updates.processingStatus ?? null,
        updates.lastConnectedAt ?? null,
        updates.lastError !== undefined ? updates.lastError : null,
        updates.config ? JSON.stringify(updates.config) : null,
        now,
        sourceId
      );
    return this.getVideoSource(sourceId);
  }

  // =========================================================================
  // Incidents & Immutable History
  // =========================================================================

  private mapIncident(r: Record<string, unknown>): IncidentRecord {
    return {
      id: String(r.id),
      orgId: String(r.org_id),
      sourceEventId: String(r.source_event_id),
      sourceEventTable: String(r.source_event_table) as IncidentRecord['sourceEventTable'],
      videoId: r.video_id ? String(r.video_id) : undefined,
      projectId: String(r.project_id),
      locationId: r.location_id ? String(r.location_id) : undefined,
      ownerId: String(r.owner_id),
      incidentType: String(r.incident_type),
      title: String(r.title),
      description: String(r.description),
      aiConfidence: r.ai_confidence !== null && r.ai_confidence !== undefined ? Number(r.ai_confidence) : null,
      severity: String(r.severity) as IncidentRecord['severity'],
      priority: String(r.priority) as IncidentPriority,
      status: String(r.status) as IncidentStatus,
      assignedDepartment: r.assigned_department ? String(r.assigned_department) : undefined,
      assignedToUid: r.assigned_to_uid ? String(r.assigned_to_uid) : null,
      assignedToName: r.assigned_to_name ? String(r.assigned_to_name) : null,
      timestampSec: r.timestamp_sec !== null && r.timestamp_sec !== undefined ? Number(r.timestamp_sec) : null,
      latitude: r.latitude !== null && r.latitude !== undefined ? Number(r.latitude) : null,
      longitude: r.longitude !== null && r.longitude !== undefined ? Number(r.longitude) : null,
      locationAvailable: Boolean(r.location_available),
      evidenceUrls: safeJsonParse<string[]>(r.evidence_urls_json, []),
      trackIds: safeJsonParse<string[]>(r.track_ids_json, []),
      humanNotes: r.human_notes ? String(r.human_notes) : undefined,
      resolutionNotes: r.resolution_notes ? String(r.resolution_notes) : undefined,
      reviewedByUid: r.reviewed_by_uid ? String(r.reviewed_by_uid) : null,
      reviewedByName: r.reviewed_by_name ? String(r.reviewed_by_name) : null,
      reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
      resolvedByUid: r.resolved_by_uid ? String(r.resolved_by_uid) : null,
      resolvedAt: r.resolved_at ? String(r.resolved_at) : null,
      createdByUid: String(r.created_by_uid),
      updatedByUid: String(r.updated_by_uid),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  public listIncidents(orgId: string, isSuperAdmin: boolean, filters?: { status?: string; priority?: string }): IncidentRecord[] {
    let sql = isSuperAdmin ? 'SELECT * FROM incidents WHERE 1=1' : 'SELECT * FROM incidents WHERE org_id = ?';
    const params: Array<string> = isSuperAdmin ? [] : [orgId];
    if (filters?.status && filters.status !== 'ALL') {
      sql += ' AND status = ?';
      params.push(filters.status);
    }
    if (filters?.priority && filters.priority !== 'ALL') {
      sql += ' AND priority = ?';
      params.push(filters.priority);
    }
    sql += ' ORDER BY created_at DESC LIMIT 300';
    return (this.db.prepare(sql).all(...params) as Array<Record<string, unknown>>).map((r) => this.mapIncident(r));
  }

  public getIncidentDetail(
    incidentId: string,
    callerOrgId: string,
    isSuperAdmin: boolean
  ): { incident: IncidentRecord; history: IncidentHistoryRecord[] } | null {
    const row = this.db.prepare('SELECT * FROM incidents WHERE id = ?').get(incidentId) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (!isSuperAdmin && String(row.org_id) !== callerOrgId) {
      throw new Error('FORBIDDEN_ORG');
    }
    const historyRows = this.db
      .prepare('SELECT * FROM incident_history WHERE incident_id = ? ORDER BY created_at ASC')
      .all(incidentId) as Array<Record<string, unknown>>;
    return {
      incident: this.mapIncident(row),
      history: historyRows.map((h) => ({
        id: String(h.id),
        incidentId: String(h.incident_id),
        orgId: String(h.org_id),
        actorUid: String(h.actor_uid),
        actorName: String(h.actor_name),
        actorRole: String(h.actor_role),
        fromStatus: h.from_status ? String(h.from_status) : null,
        toStatus: String(h.to_status),
        action: String(h.action),
        notes: h.notes ? String(h.notes) : undefined,
        createdAt: String(h.created_at),
      })),
    };
  }

  public createIncident(
    orgId: string,
    actor: ActorIdentity,
    input: {
      sourceEventId: string;
      sourceEventTable: IncidentRecord['sourceEventTable'];
      videoId?: string;
      projectId: string;
      locationId?: string;
      incidentType: string;
      title: string;
      description: string;
      aiConfidence?: number | null;
      severity: IncidentRecord['severity'];
      priority: IncidentPriority;
      assignedDepartment?: string;
      assignedToUid?: string | null;
      assignedToName?: string | null;
      timestampSec?: number | null;
      evidenceUrls?: string[];
      trackIds?: string[];
      humanNotes?: string;
    }
  ): IncidentRecord {
    // Prevent duplicate non-closed incidents for the same AI source event
    const duplicate = this.db
      .prepare(
        `SELECT id FROM incidents
         WHERE org_id = ? AND source_event_id = ? AND status NOT IN ('CLOSED','REJECTED','FALSE POSITIVE')
         LIMIT 1`
      )
      .get(orgId, input.sourceEventId) as { id?: string } | undefined;
    if (duplicate?.id) {
      throw new Error(`DUPLICATE_INCIDENT:${duplicate.id}`);
    }

    // Look up genuine coordinates only if location row has valid non-zero lat/lng
    let lat: number | null = null;
    let lng: number | null = null;
    if (input.locationId) {
      const loc = this.db
        .prepare('SELECT latitude, longitude FROM locations WHERE id = ?')
        .get(input.locationId) as { latitude?: number; longitude?: number } | undefined;
      if (
        loc &&
        typeof loc.latitude === 'number' &&
        typeof loc.longitude === 'number' &&
        Number.isFinite(loc.latitude) &&
        Number.isFinite(loc.longitude) &&
        !(Math.abs(loc.latitude) < 1e-6 && Math.abs(loc.longitude) < 1e-6)
      ) {
        lat = loc.latitude;
        lng = loc.longitude;
      }
    }

    const now = new Date().toISOString();
    const id = `inc_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const histId = `ih_${crypto.randomBytes(6).toString('hex')}`;
    const initialStatus: IncidentStatus = input.assignedToUid ? 'ASSIGNED' : 'NEW';

    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO incidents (
            id, org_id, source_event_id, source_event_table, video_id, project_id, location_id, owner_id,
            incident_type, title, description, ai_confidence, severity, priority, status,
            assigned_department, assigned_to_uid, assigned_to_name, timestamp_sec,
            latitude, longitude, location_available, evidence_urls_json, track_ids_json, human_notes,
            created_by_uid, updated_by_uid, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          orgId,
          input.sourceEventId,
          input.sourceEventTable,
          input.videoId ?? null,
          input.projectId,
          input.locationId ?? null,
          actor.uid,
          input.incidentType.slice(0, 120),
          input.title.trim().slice(0, 180),
          input.description.trim().slice(0, 1500),
          input.aiConfidence ?? null,
          input.severity,
          input.priority,
          initialStatus,
          input.assignedDepartment ?? null,
          input.assignedToUid ?? null,
          input.assignedToName ?? null,
          input.timestampSec ?? null,
          lat,
          lng,
          lat !== null && lng !== null ? 1 : 0,
          JSON.stringify(input.evidenceUrls || []),
          JSON.stringify(input.trackIds || []),
          input.humanNotes ?? null,
          actor.uid,
          actor.uid,
          now,
          now
        );

      this.db
        .prepare(
          `INSERT INTO incident_history (id, incident_id, org_id, actor_uid, actor_name, actor_role, from_status, to_status, action, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, NULL, ?, 'INCIDENT_CREATED', ?, ?)`
        )
        .run(
          histId,
          id,
          orgId,
          actor.uid,
          actor.name,
          actor.orgRole,
          initialStatus,
          input.humanNotes || 'Incident created from verified/detected source record (original AI event preserved).',
          now
        );
    });

    this.appendAudit(orgId, actor, 'INCIDENT_CREATED', 'Incident', id, `Created ${initialStatus} incident (${input.priority}) from ${input.sourceEventId}`);
    if (input.assignedToUid) {
      this.createNotificationDedup({
        userId: input.assignedToUid,
        orgId,
        category: 'incident',
        priority: input.priority,
        dedupKey: `inc_assign_${id}_${input.assignedToUid}`,
        relatedType: 'incident',
        relatedId: id,
        title: `Incident Assigned: ${input.title}`,
        message: `${actor.name} assigned incident ${id} (${input.priority}) for operational review.`,
        severity: input.priority === 'CRITICAL' ? 'critical' : 'warning',
        linkPath: `/incidents?id=${id}`,
      });
    }

    return this.getIncidentDetail(id, orgId, true)!.incident;
  }

  public transitionIncident(
    incidentId: string,
    callerOrgId: string,
    isSuperAdmin: boolean,
    actor: ActorIdentity,
    updates: {
      status?: IncidentStatus;
      priority?: IncidentPriority;
      assignedDepartment?: string;
      assignedToUid?: string | null;
      assignedToName?: string | null;
      humanNotes?: string;
      resolutionNotes?: string;
    }
  ): { incident: IncidentRecord; history: IncidentHistoryRecord[] } {
    const existingDetail = this.getIncidentDetail(incidentId, callerOrgId, isSuperAdmin);
    if (!existingDetail) throw new Error('NOT_FOUND');
    const cur = existingDetail.incident;
    const nextStatus = updates.status || cur.status;

    if (!canTransitionIncident(cur.status, nextStatus)) {
      throw new Error(`INVALID_TRANSITION:${cur.status}->${nextStatus}`);
    }
    if ((nextStatus === 'RESOLVED' || nextStatus === 'CLOSED') && !(updates.resolutionNotes || cur.resolutionNotes || '').trim()) {
      throw new Error('RESOLUTION_NOTES_REQUIRED');
    }

    const now = new Date().toISOString();
    const isReviewAction = ['UNDER REVIEW', 'VERIFIED', 'REJECTED', 'FALSE POSITIVE'].includes(nextStatus);
    const isResolveAction = nextStatus === 'RESOLVED' || nextStatus === 'CLOSED';
    const histId = `ih_${crypto.randomBytes(6).toString('hex')}`;

    this.runInTransaction(() => {
      this.db
        .prepare(
          `UPDATE incidents SET
            status = ?,
            priority = ?,
            assigned_department = ?,
            assigned_to_uid = ?,
            assigned_to_name = ?,
            human_notes = ?,
            resolution_notes = ?,
            reviewed_by_uid = COALESCE(?, reviewed_by_uid),
            reviewed_by_name = COALESCE(?, reviewed_by_name),
            reviewed_at = COALESCE(?, reviewed_at),
            resolved_by_uid = COALESCE(?, resolved_by_uid),
            resolved_at = COALESCE(?, resolved_at),
            updated_by_uid = ?,
            updated_at = ?
           WHERE id = ?`
        )
        .run(
          nextStatus,
          updates.priority || cur.priority,
          updates.assignedDepartment !== undefined ? updates.assignedDepartment : cur.assignedDepartment ?? null,
          updates.assignedToUid !== undefined ? updates.assignedToUid : cur.assignedToUid ?? null,
          updates.assignedToName !== undefined ? updates.assignedToName : cur.assignedToName ?? null,
          updates.humanNotes !== undefined ? updates.humanNotes : cur.humanNotes ?? null,
          updates.resolutionNotes !== undefined ? updates.resolutionNotes : cur.resolutionNotes ?? null,
          isReviewAction ? actor.uid : null,
          isReviewAction ? actor.name : null,
          isReviewAction ? now : null,
          isResolveAction ? actor.uid : null,
          isResolveAction ? now : null,
          actor.uid,
          now,
          incidentId
        );

      this.db
        .prepare(
          `INSERT INTO incident_history (id, incident_id, org_id, actor_uid, actor_name, actor_role, from_status, to_status, action, notes, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          histId,
          incidentId,
          cur.orgId,
          actor.uid,
          actor.name,
          actor.orgRole,
          cur.status,
          nextStatus,
          nextStatus !== cur.status ? 'STATUS_UPDATED' : 'DETAILS_UPDATED',
          updates.resolutionNotes || updates.humanNotes || `Updated to ${nextStatus}`,
          now
        );
    });

    this.appendAudit(cur.orgId, actor, 'INCIDENT_UPDATED', 'Incident', incidentId, `Transition ${cur.status} -> ${nextStatus}`);

    if (updates.assignedToUid && updates.assignedToUid !== cur.assignedToUid) {
      this.createNotificationDedup({
        userId: updates.assignedToUid,
        orgId: cur.orgId,
        category: 'incident',
        priority: updates.priority || cur.priority,
        dedupKey: `inc_assign_${incidentId}_${updates.assignedToUid}_${nextStatus}`,
        relatedType: 'incident',
        relatedId: incidentId,
        title: `Incident Assigned: ${cur.title}`,
        message: `Assigned to ${updates.assignedToName || updates.assignedToUid} (${nextStatus}).`,
        severity: (updates.priority || cur.priority) === 'CRITICAL' ? 'critical' : 'warning',
        linkPath: `/incidents?id=${incidentId}`,
      });
    }

    return this.getIncidentDetail(incidentId, callerOrgId, isSuperAdmin)!;
  }

  // =========================================================================
  // Inspection Tasks & Maintenance History
  // =========================================================================

  private mapInspectionTask(r: Record<string, unknown>): InspectionTaskRecord {
    return {
      id: String(r.id),
      orgId: String(r.org_id),
      defectIds: safeJsonParse<string[]>(r.defect_ids_json, []),
      riskAssessmentId: r.risk_assessment_id ? String(r.risk_assessment_id) : null,
      incidentId: r.incident_id ? String(r.incident_id) : null,
      videoId: r.video_id ? String(r.video_id) : null,
      locationId: r.location_id ? String(r.location_id) : null,
      ownerId: String(r.owner_id),
      title: String(r.title),
      description: String(r.description),
      priority: String(r.priority) as IncidentPriority,
      assignedTeam: String(r.assigned_team),
      assignedToUid: r.assigned_to_uid ? String(r.assigned_to_uid) : null,
      assignedToName: r.assigned_to_name ? String(r.assigned_to_name) : null,
      status: String(r.status) as InspectionTaskStatus,
      dueDate: r.due_date ? String(r.due_date) : null,
      latitude: r.latitude !== null && r.latitude !== undefined ? Number(r.latitude) : null,
      longitude: r.longitude !== null && r.longitude !== undefined ? Number(r.longitude) : null,
      locationAvailable: Boolean(r.location_available),
      resolutionNotes: r.resolution_notes ? String(r.resolution_notes) : null,
      repairVerifiedByUid: r.repair_verified_by_uid ? String(r.repair_verified_by_uid) : null,
      repairVerifiedByName: r.repair_verified_by_name ? String(r.repair_verified_by_name) : null,
      assignedAt: r.assigned_at ? String(r.assigned_at) : null,
      completedAt: r.completed_at ? String(r.completed_at) : null,
      closedAt: r.closed_at ? String(r.closed_at) : null,
      createdByUid: String(r.created_by_uid),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  public listInspectionTasks(orgId: string, isSuperAdmin: boolean, filters?: { status?: string; assignedToUid?: string }): InspectionTaskRecord[] {
    let sql = isSuperAdmin ? 'SELECT * FROM inspection_tasks WHERE 1=1' : 'SELECT * FROM inspection_tasks WHERE org_id = ?';
    const params: string[] = isSuperAdmin ? [] : [orgId];
    if (filters?.status && filters.status !== 'ALL') {
      sql += ' AND status = ?';
      params.push(filters.status);
    }
    if (filters?.assignedToUid) {
      sql += ' AND assigned_to_uid = ?';
      params.push(filters.assignedToUid);
    }
    sql += ' ORDER BY created_at DESC LIMIT 300';
    return (this.db.prepare(sql).all(...params) as Array<Record<string, unknown>>).map((r) => this.mapInspectionTask(r));
  }

  public getInspectionTaskDetail(
    taskId: string,
    callerOrgId: string,
    isSuperAdmin: boolean
  ): { task: InspectionTaskRecord; findings: InspectionFindingRecord[] } | null {
    const row = this.db.prepare('SELECT * FROM inspection_tasks WHERE id = ?').get(taskId) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (!isSuperAdmin && String(row.org_id) !== callerOrgId) {
      throw new Error('FORBIDDEN_ORG');
    }
    const findingsRows = this.db
      .prepare('SELECT * FROM inspection_records WHERE task_id = ? ORDER BY created_at ASC')
      .all(taskId) as Array<Record<string, unknown>>;
    return {
      task: this.mapInspectionTask(row),
      findings: findingsRows.map((f) => ({
        id: String(f.id),
        taskId: String(f.task_id),
        orgId: String(f.org_id),
        inspectorUid: String(f.inspector_uid),
        inspectorName: String(f.inspector_name),
        notes: String(f.notes),
        observedCondition: String(f.observed_condition),
        repairRequired: Boolean(f.repair_required),
        evidencePhotos: safeJsonParse(f.evidence_photos_json, []),
        gpsLat: f.gps_lat !== null && f.gps_lat !== undefined ? Number(f.gps_lat) : null,
        gpsLng: f.gps_lng !== null && f.gps_lng !== undefined ? Number(f.gps_lng) : null,
        gpsSource: String(f.gps_source || 'unavailable') as InspectionFindingRecord['gpsSource'],
        createdAt: String(f.created_at),
      })),
    };
  }

  public createInspectionTask(
    orgId: string,
    actor: ActorIdentity,
    input: {
      defectIds?: string[];
      riskAssessmentId?: string;
      incidentId?: string;
      videoId?: string;
      locationId?: string;
      title: string;
      description: string;
      priority: IncidentPriority;
      assignedTeam?: string;
      assignedToUid?: string | null;
      assignedToName?: string | null;
      dueDate?: string;
    }
  ): InspectionTaskRecord {
    let lat: number | null = null;
    let lng: number | null = null;
    if (input.locationId) {
      const loc = this.db.prepare('SELECT latitude, longitude FROM locations WHERE id = ?').get(input.locationId) as
        | { latitude?: number; longitude?: number }
        | undefined;
      if (
        loc &&
        typeof loc.latitude === 'number' &&
        typeof loc.longitude === 'number' &&
        Number.isFinite(loc.latitude) &&
        Number.isFinite(loc.longitude) &&
        !(Math.abs(loc.latitude) < 1e-6 && Math.abs(loc.longitude) < 1e-6)
      ) {
        lat = loc.latitude;
        lng = loc.longitude;
      }
    }

    const now = new Date().toISOString();
    const id = `tsk_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const status: InspectionTaskStatus = input.assignedToUid ? 'ASSIGNED' : 'OPEN';

    this.db
      .prepare(
        `INSERT INTO inspection_tasks (
          id, org_id, defect_ids_json, risk_assessment_id, incident_id, video_id, location_id, owner_id,
          title, description, priority, assigned_team, assigned_to_uid, assigned_to_name, status, due_date,
          latitude, longitude, location_available, assigned_at, created_by_uid, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        orgId,
        JSON.stringify(input.defectIds || []),
        input.riskAssessmentId ?? null,
        input.incidentId ?? null,
        input.videoId ?? null,
        input.locationId ?? null,
        actor.uid,
        input.title.trim().slice(0, 180),
        input.description.trim().slice(0, 1500),
        input.priority,
        (input.assignedTeam || 'Civil Maintenance Team').slice(0, 120),
        input.assignedToUid ?? null,
        input.assignedToName ?? null,
        status,
        input.dueDate ?? null,
        lat,
        lng,
        lat !== null && lng !== null ? 1 : 0,
        input.assignedToUid ? now : null,
        actor.uid,
        now,
        now
      );

    this.appendAudit(orgId, actor, 'INSPECTION_TASK_CREATED', 'InspectionTask', id, `Created task (${status}, ${input.priority}): ${input.title}`);
    if (input.assignedToUid) {
      this.createNotificationDedup({
        userId: input.assignedToUid,
        orgId,
        category: 'inspection',
        priority: input.priority,
        dedupKey: `tsk_assign_${id}_${input.assignedToUid}`,
        relatedType: 'inspection',
        relatedId: id,
        title: `Inspection Task Assigned: ${input.title}`,
        message: `Assigned field inspection task ${id}${input.dueDate ? ` (due ${input.dueDate})` : ''}.`,
        severity: input.priority === 'CRITICAL' ? 'critical' : 'info',
        linkPath: `/inspections?task=${id}`,
      });
    }

    return this.getInspectionTaskDetail(id, orgId, true)!.task;
  }

  public transitionInspectionTask(
    taskId: string,
    callerOrgId: string,
    isSuperAdmin: boolean,
    actor: ActorIdentity,
    updates: {
      status?: InspectionTaskStatus;
      assignedTeam?: string;
      assignedToUid?: string | null;
      assignedToName?: string | null;
      dueDate?: string | null;
      resolutionNotes?: string;
      notes?: string;
    }
  ): { task: InspectionTaskRecord; findings: InspectionFindingRecord[] } {
    const detail = this.getInspectionTaskDetail(taskId, callerOrgId, isSuperAdmin);
    if (!detail) throw new Error('NOT_FOUND');
    const cur = detail.task;
    const nextStatus = updates.status || cur.status;

    if (!canTransitionInspection(cur.status, nextStatus)) {
      throw new Error(`INVALID_TRANSITION:${cur.status}->${nextStatus}`);
    }
    if ((nextStatus === 'CANCELLED' || nextStatus === 'REJECTED') && !(updates.notes || updates.resolutionNotes || '').trim()) {
      throw new Error('CANCELLATION_REASON_REQUIRED');
    }
    if (nextStatus === 'RESOLVED' && !(updates.resolutionNotes || cur.resolutionNotes || '').trim()) {
      throw new Error('RESOLUTION_NOTES_REQUIRED');
    }
    // Closing a task that had repair_required requires an authorised reviewer/admin
    if (nextStatus === 'CLOSED') {
      const canClose = ['SUPER_ADMIN', 'ORGANISATION_ADMIN', 'INCIDENT_REVIEWER'].includes(actor.orgRole);
      if (!canClose) {
        throw new Error('FORBIDDEN_CLOSE');
      }
      if (detail.findings.length === 0 && !(updates.resolutionNotes || cur.resolutionNotes || '').trim()) {
        throw new Error('RESOLUTION_NOTES_REQUIRED');
      }
    }

    const now = new Date().toISOString();
    const isCompleted = nextStatus === 'INSPECTION COMPLETED' || nextStatus === 'RESOLVED';
    const isClosed = nextStatus === 'CLOSED';
    const isNewlyAssigned = updates.assignedToUid && updates.assignedToUid !== cur.assignedToUid;

    this.db
      .prepare(
        `UPDATE inspection_tasks SET
          status = ?,
          assigned_team = ?,
          assigned_to_uid = ?,
          assigned_to_name = ?,
          due_date = ?,
          resolution_notes = ?,
          repair_verified_by_uid = COALESCE(?, repair_verified_by_uid),
          repair_verified_by_name = COALESCE(?, repair_verified_by_name),
          assigned_at = COALESCE(?, assigned_at),
          completed_at = COALESCE(?, completed_at),
          closed_at = COALESCE(?, closed_at),
          updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextStatus,
        updates.assignedTeam !== undefined ? updates.assignedTeam : cur.assignedTeam,
        updates.assignedToUid !== undefined ? updates.assignedToUid : cur.assignedToUid ?? null,
        updates.assignedToName !== undefined ? updates.assignedToName : cur.assignedToName ?? null,
        updates.dueDate !== undefined ? updates.dueDate : cur.dueDate ?? null,
        updates.resolutionNotes !== undefined ? updates.resolutionNotes : cur.resolutionNotes ?? null,
        isClosed || nextStatus === 'RESOLVED' ? actor.uid : null,
        isClosed || nextStatus === 'RESOLVED' ? actor.name : null,
        isNewlyAssigned ? now : null,
        isCompleted ? now : null,
        isClosed ? now : null,
        now,
        taskId
      );

    this.appendAudit(cur.orgId, actor, 'INSPECTION_TASK_UPDATED', 'InspectionTask', taskId, `Task ${cur.status} -> ${nextStatus}`);

    if (nextStatus === 'RESOLVED' && cur.createdByUid !== actor.uid) {
      this.createNotificationDedup({
        userId: cur.createdByUid,
        orgId: cur.orgId,
        category: 'inspection',
        priority: cur.priority,
        dedupKey: `tsk_resolved_${taskId}`,
        relatedType: 'inspection',
        relatedId: taskId,
        title: `Repair / Inspection Resolved: ${cur.title}`,
        message: `${actor.name} marked task ${taskId} resolved; authorised closure review ready.`,
        severity: 'success',
        linkPath: `/inspections?task=${taskId}`,
      });
    }

    if (isNewlyAssigned && updates.assignedToUid) {
      this.createNotificationDedup({
        userId: updates.assignedToUid,
        orgId: cur.orgId,
        category: 'inspection',
        priority: cur.priority,
        dedupKey: `tsk_assign_${taskId}_${updates.assignedToUid}`,
        relatedType: 'inspection',
        relatedId: taskId,
        title: `Inspection Task Assigned: ${cur.title}`,
        message: `${actor.name} assigned task ${taskId} to you.`,
        severity: cur.priority === 'CRITICAL' ? 'critical' : 'info',
        linkPath: `/inspections?task=${taskId}`,
      });
    }

    return this.getInspectionTaskDetail(taskId, callerOrgId, isSuperAdmin)!;
  }

  public addInspectionFinding(
    taskId: string,
    callerOrgId: string,
    isSuperAdmin: boolean,
    actor: ActorIdentity,
    input: {
      notes: string;
      observedCondition: string;
      repairRequired: boolean;
      evidencePhotos?: Array<{ url: string; stage: InspectionEvidenceStage; caption?: string }>;
      gpsLat?: number | null;
      gpsLng?: number | null;
      gpsSource?: InspectionFindingRecord['gpsSource'];
    }
  ): InspectionFindingRecord {
    const detail = this.getInspectionTaskDetail(taskId, callerOrgId, isSuperAdmin);
    if (!detail) throw new Error('NOT_FOUND');

    const now = new Date().toISOString();
    const id = `insp_rec_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const photos = (input.evidencePhotos || []).map((p) => ({
      ...p,
      uploadedAt: now,
    }));

    const hasValidGps =
      typeof input.gpsLat === 'number' &&
      typeof input.gpsLng === 'number' &&
      Number.isFinite(input.gpsLat) &&
      Number.isFinite(input.gpsLng) &&
      !(Math.abs(input.gpsLat) < 1e-6 && Math.abs(input.gpsLng) < 1e-6);

    this.db
      .prepare(
        `INSERT INTO inspection_records (
          id, task_id, org_id, inspector_uid, inspector_name, notes, observed_condition, repair_required,
          evidence_photos_json, gps_lat, gps_lng, gps_source, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        taskId,
        detail.task.orgId,
        actor.uid,
        actor.name,
        input.notes.trim().slice(0, 1500),
        input.observedCondition.trim().slice(0, 500),
        input.repairRequired ? 1 : 0,
        JSON.stringify(photos),
        hasValidGps ? input.gpsLat! : null,
        hasValidGps ? input.gpsLng! : null,
        hasValidGps ? input.gpsSource || 'manual_entry' : 'unavailable',
        now
      );

    this.appendAudit(detail.task.orgId, actor, 'INSPECTION_EVIDENCE_ADDED', 'InspectionTask', taskId, `Field finding logged (repairRequired=${input.repairRequired}, photos=${photos.length})`);

    return this.getInspectionTaskDetail(taskId, callerOrgId, isSuperAdmin)!.findings.find((f) => f.id === id)!;
  }

  // =========================================================================
  // Command Centre Overview & Chronological Event Feed
  // =========================================================================

  public getCommandCentreOverview(orgId: string, isSuperAdmin: boolean): CommandCentreOverview {
    const orgUids = isSuperAdmin ? null : this.getOrgUidSet(orgId);
    const inClause = orgUids && orgUids.length > 0 ? `IN (${orgUids.map(() => '?').join(',')})` : '';
    const params = orgUids && orgUids.length > 0 ? orgUids : [];
    const ownerWhere = (col = 'owner_id') => (isSuperAdmin ? '' : orgUids && orgUids.length > 0 ? `WHERE ${col} ${inClause}` : 'WHERE 1=0');

    const scalar = (sql: string, p: Array<string | number | null> = []) =>
      Number((this.db.prepare(sql).get(...p) as { cnt?: number } | undefined)?.cnt || 0);

    const totalVideosAnalysed = scalar(
      `SELECT COUNT(*) AS cnt FROM videos ${ownerWhere('owner_id')}${ownerWhere('owner_id') ? ' AND' : ' WHERE'} status = 'Completed'`,
      params
    );

    const verifiedAccidents = scalar(
      `SELECT COUNT(*) AS cnt FROM conflict_events ${ownerWhere('owner_id')}${ownerWhere('owner_id') ? ' AND' : ' WHERE'} validation_status = 'Verified' AND (interaction_tier IN ('Possible collision','Suspected accident','Accident candidate') OR conflict_type IN ('Possible collision','Suspected accident'))`,
      params
    );

    const accidentCandidatesAwaitingReview = scalar(
      `SELECT COUNT(*) AS cnt FROM conflict_events ${ownerWhere('owner_id')}${ownerWhere('owner_id') ? ' AND' : ' WHERE'} validation_status = 'Pending review' AND (interaction_tier IN ('Possible collision','Suspected accident','Accident candidate') OR conflict_type IN ('Possible collision','Suspected accident'))`,
      params
    );

    const nearMissCandidates = scalar(
      `SELECT COUNT(*) AS cnt FROM conflict_events ${ownerWhere('owner_id')}${ownerWhere('owner_id') ? ' AND' : ' WHERE'} validation_status != 'False positive' AND (interaction_tier = 'Near miss' OR (interaction_tier IS NULL AND risk_score >= 55))`,
      params
    );

    const roadDamageObservations = scalar(`SELECT COUNT(*) AS cnt FROM road_defects ${ownerWhere('owner_id')}`, params);
    const highPriorityRoadDefects = scalar(
      `SELECT COUNT(*) AS cnt FROM road_defects ${ownerWhere('owner_id')}${ownerWhere('owner_id') ? ' AND' : ' WHERE'} severity IN ('HIGH','CRITICAL')`,
      params
    );

    const tiRows = this.db
      .prepare(`SELECT congestion_count, wrong_way_count FROM traffic_analytics ${ownerWhere('owner_id')}`)
      .all(...params) as Array<{ congestion_count?: number; wrong_way_count?: number }>;
    const trafficCongestionEvents = tiRows.reduce((s, r) => s + Number(r.congestion_count || 0), 0);
    const wrongWayCandidates = tiRows.reduce((s, r) => s + Number(r.wrong_way_count || 0), 0);

    const orgWhere = isSuperAdmin ? '' : 'WHERE org_id = ?';
    const orgParams = isSuperAdmin ? [] : [orgId];
    const openInspectionTasks = scalar(
      `SELECT COUNT(*) AS cnt FROM inspection_tasks ${orgWhere}${orgWhere ? ' AND' : ' WHERE'} status NOT IN ('RESOLVED','CLOSED','CANCELLED','REJECTED')`,
      orgParams
    );
    const resolvedInspectionTasks = scalar(
      `SELECT COUNT(*) AS cnt FROM inspection_tasks ${orgWhere}${orgWhere ? ' AND' : ' WHERE'} status IN ('RESOLVED','CLOSED')`,
      orgParams
    );
    const overdueInspectionTasks = scalar(
      `SELECT COUNT(*) AS cnt FROM inspection_tasks ${orgWhere}${orgWhere ? ' AND' : ' WHERE'} due_date IS NOT NULL AND due_date < ? AND status NOT IN ('RESOLVED','CLOSED','CANCELLED','REJECTED')`,
      [...orgParams, new Date().toISOString().slice(0, 10)]
    );
    const openIncidents = scalar(
      `SELECT COUNT(*) AS cnt FROM incidents ${orgWhere}${orgWhere ? ' AND' : ' WHERE'} status NOT IN ('RESOLVED','CLOSED','REJECTED','FALSE POSITIVE')`,
      orgParams
    );
    const processingJobsRunning = scalar(
      `SELECT COUNT(*) AS cnt FROM processing_jobs ${ownerWhere('owner_id')}${ownerWhere('owner_id') ? ' AND' : ' WHERE'} status IN ('Queued','Preparing Video','Fast Scan','Detailed Analysis','Analyzing','Processing','AI Analysis','Saving Results')`,
      params
    );

    return {
      totalVideosAnalysed,
      verifiedAccidents,
      accidentCandidatesAwaitingReview,
      nearMissCandidates,
      roadDamageObservations,
      highPriorityRoadDefects,
      trafficCongestionEvents,
      wrongWayCandidates,
      openInspectionTasks,
      resolvedInspectionTasks,
      processingJobsRunning,
      openIncidents,
      overdueInspectionTasks,
    };
  }

  public getCommandCentreFeed(
    orgId: string,
    isSuperAdmin: boolean,
    filters?: { category?: string; priority?: string; status?: string; dateFrom?: string; dateTo?: string }
  ): CommandCentreFeedItem[] {
    const orgUids = isSuperAdmin ? null : this.getOrgUidSet(orgId);
    const inClause = orgUids && orgUids.length > 0 ? `IN (${orgUids.map(() => '?').join(',')})` : '';
    const params = orgUids && orgUids.length > 0 ? orgUids : [];
    const ownerWhere = (col = 'owner_id') => (isSuperAdmin ? '' : orgUids && orgUids.length > 0 ? `WHERE ${col} ${inClause}` : 'WHERE 1=0');

    const videoMap = new Map<string, string>();
    for (const v of this.db.prepare(`SELECT id, title FROM videos ${ownerWhere('owner_id')}`).all(...params) as Array<{ id?: string; title?: string }>) {
      if (v.id) videoMap.set(String(v.id), String(v.title || v.id));
    }

    const locMap = new Map<string, { name: string; valid: boolean }>();
    for (const l of this.db.prepare(`SELECT id, name, latitude, longitude FROM locations ${ownerWhere('owner_id')}`).all(...params) as Array<{
      id?: string;
      name?: string;
      latitude?: number;
      longitude?: number;
    }>) {
      const valid =
        typeof l.latitude === 'number' &&
        typeof l.longitude === 'number' &&
        !(Math.abs(l.latitude) < 1e-6 && Math.abs(l.longitude) < 1e-6);
      if (l.id) locMap.set(String(l.id), { name: String(l.name || l.id), valid });
    }

    const items: CommandCentreFeedItem[] = [];

    // 1. Conflict events (verified accidents, candidates, near-misses)
    const evRows = this.db
      .prepare(`SELECT * FROM conflict_events ${ownerWhere('owner_id')} ORDER BY occurred_at DESC LIMIT 120`)
      .all(...params) as Array<Record<string, unknown>>;
    for (const e of evRows) {
      const tier = String(e.interaction_tier || '');
      const cType = String(e.conflict_type || '');
      const valStatus = String(e.validation_status || 'Pending review');
      const isAcc =
        tier === 'Possible collision' ||
        tier === 'Suspected accident' ||
        tier === 'Accident candidate' ||
        cType === 'Possible collision' ||
        cType === 'Suspected accident';
      const cat: CommandCentreFeedItem['category'] = isAcc
        ? valStatus === 'Verified'
          ? 'Verified Accident'
          : 'Accident Candidate'
        : 'Near-Miss Candidate';
      const score = Number(e.risk_score || 0);
      const prio: IncidentPriority = score >= 80 ? 'CRITICAL' : score >= 55 ? 'HIGH' : score >= 30 ? 'MEDIUM' : 'LOW';
      const locInfo = locMap.get(String(e.location_id || ''));
      items.push({
        id: `feed_ev_${e.id}`,
        category: cat,
        title: `${cType} (${tier || valStatus})`,
        timestamp: String(e.occurred_at || e.created_at),
        videoId: String(e.video_id),
        videoTitle: videoMap.get(String(e.video_id)),
        locationId: String(e.location_id || ''),
        locationName: locInfo?.valid ? locInfo.name : undefined,
        locationAvailable: Boolean(locInfo?.valid),
        confidence: Number(e.detection_confidence ?? 0),
        verificationStatus: valStatus,
        priority: prio,
        thumbnailUrl: e.evidence_screenshot_url ? String(e.evidence_screenshot_url) : undefined,
        linkPath: `/events?eventId=${e.id}`,
        sourceRecordId: String(e.id),
      });
    }

    // 2. Road defects
    const defRows = this.db
      .prepare(`SELECT * FROM road_defects ${ownerWhere('owner_id')} ORDER BY created_at DESC LIMIT 100`)
      .all(...params) as Array<Record<string, unknown>>;
    for (const d of defRows) {
      const sev = String(d.severity || 'MODERATE').toUpperCase();
      const prio: IncidentPriority =
        sev === 'CRITICAL' ? 'CRITICAL' : sev === 'HIGH' ? 'HIGH' : sev === 'MODERATE' ? 'MEDIUM' : 'LOW';
      const locInfo = locMap.get(String(d.location_id || ''));
      items.push({
        id: `feed_def_${d.id}`,
        category: 'Pothole / Road Defect',
        title: `${d.display_label} (${d.defect_id}) — ${sev}`,
        timestamp: String(d.created_at),
        videoId: String(d.video_id),
        videoTitle: videoMap.get(String(d.video_id)),
        locationId: String(d.location_id || ''),
        locationName: locInfo?.valid ? locInfo.name : undefined,
        locationAvailable: Boolean(locInfo?.valid),
        confidence: Number(d.peak_confidence ?? 0),
        verificationStatus: String(d.verification_status || 'DETECTED'),
        priority: prio,
        thumbnailUrl: d.evidence_screenshot_url ? String(d.evidence_screenshot_url) : undefined,
        linkPath: `/road-damage?videoId=${d.video_id}`,
        sourceRecordId: String(d.id),
      });
    }

    // 3. Congestion & wrong-way telemetry from traffic_analytics
    const tiRows = this.db
      .prepare(`SELECT * FROM traffic_analytics ${ownerWhere('owner_id')} ORDER BY updated_at DESC LIMIT 50`)
      .all(...params) as Array<Record<string, unknown>>;
    for (const tr of tiRows) {
      const payload = safeJsonParse<Record<string, unknown>>(tr.payload_json, {});
      const locInfo = locMap.get(String(tr.location_id || ''));
      const congList = Array.isArray(payload.congestionEvents) ? payload.congestionEvents : [];
      if (congList.length > 0) {
        items.push({
          id: `feed_cong_${tr.video_id}`,
          category: 'Congestion Event',
          title: `${congList.length} congestion event(s) — Density ${tr.overall_density_level}`,
          timestamp: String(tr.updated_at),
          videoId: String(tr.video_id),
          videoTitle: videoMap.get(String(tr.video_id)),
          locationId: String(tr.location_id || ''),
          locationName: locInfo?.valid ? locInfo.name : undefined,
          locationAvailable: Boolean(locInfo?.valid),
          confidence: null,
          verificationStatus: 'Observed Telemetry',
          priority: tr.overall_density_level === 'VERY HIGH' ? 'HIGH' : 'MEDIUM',
          linkPath: `/traffic-intelligence?videoId=${tr.video_id}`,
          sourceRecordId: String(tr.video_id),
        });
      }
      const wwList = Array.isArray(payload.wrongWayEvents) ? payload.wrongWayEvents : [];
      if (wwList.length > 0) {
        items.push({
          id: `feed_ww_${tr.video_id}`,
          category: 'Wrong-Way Candidate',
          title: `${wwList.length} configured corridor counter-flow movement(s)`,
          timestamp: String(tr.updated_at),
          videoId: String(tr.video_id),
          videoTitle: videoMap.get(String(tr.video_id)),
          locationId: String(tr.location_id || ''),
          locationName: locInfo?.valid ? locInfo.name : undefined,
          locationAvailable: Boolean(locInfo?.valid),
          confidence: null,
          verificationStatus: 'Requires Operator Review',
          priority: 'HIGH',
          linkPath: `/traffic-intelligence?videoId=${tr.video_id}`,
          sourceRecordId: String(tr.video_id),
        });
      }
    }

    // 4. Incidents & Inspection Tasks
    for (const inc of this.listIncidents(orgId, isSuperAdmin)) {
      const locInfo = inc.locationId ? locMap.get(inc.locationId) : undefined;
      items.push({
        id: `feed_inc_${inc.id}`,
        category: 'Incident Workflow',
        title: `[${inc.status}] ${inc.title}`,
        timestamp: inc.updatedAt,
        videoId: inc.videoId,
        videoTitle: inc.videoId ? videoMap.get(inc.videoId) : undefined,
        locationId: inc.locationId,
        locationName: locInfo?.valid ? locInfo.name : undefined,
        locationAvailable: Boolean(inc.locationAvailable),
        confidence: inc.aiConfidence,
        verificationStatus: inc.status,
        priority: inc.priority,
        thumbnailUrl: inc.evidenceUrls[0],
        linkPath: `/incidents?id=${inc.id}`,
        sourceRecordId: inc.id,
      });
    }

    for (const t of this.listInspectionTasks(orgId, isSuperAdmin)) {
      const locInfo = t.locationId ? locMap.get(t.locationId) : undefined;
      items.push({
        id: `feed_tsk_${t.id}`,
        category: 'Inspection Task',
        title: `[${t.status}] ${t.title}`,
        timestamp: t.updatedAt,
        videoId: t.videoId || undefined,
        videoTitle: t.videoId ? videoMap.get(t.videoId) : undefined,
        locationId: t.locationId || undefined,
        locationName: locInfo?.valid ? locInfo.name : undefined,
        locationAvailable: Boolean(t.locationAvailable),
        confidence: null,
        verificationStatus: t.status,
        priority: t.priority,
        linkPath: `/inspections?task=${t.id}`,
        sourceRecordId: t.id,
      });
    }

    const filtered = items.filter((it) => {
      if (filters?.category && filters.category !== 'ALL' && it.category !== filters.category) return false;
      if (filters?.priority && filters.priority !== 'ALL' && it.priority !== filters.priority) return false;
      if (filters?.status && filters.status !== 'ALL' && !it.verificationStatus.toLowerCase().includes(filters.status.toLowerCase())) {
        return false;
      }
      if (filters?.dateFrom && it.timestamp.slice(0, 10) < filters.dateFrom) return false;
      if (filters?.dateTo && it.timestamp.slice(0, 10) > filters.dateTo) return false;
      return true;
    });

    filtered.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));
    return filtered.slice(0, 150);
  }

  // =========================================================================
  // Notifications (Duplicate-Suppressed + Escalation), Audit & Operational Reports
  // =========================================================================

  public createNotificationDedup(n: {
    userId: string;
    orgId?: string;
    category?: string;
    priority?: IncidentPriority;
    dedupKey?: string;
    relatedType?: string;
    relatedId?: string;
    title: string;
    message: string;
    severity: 'info' | 'warning' | 'critical' | 'success';
    linkPath?: string;
  }): boolean {
    if (n.dedupKey) {
      const existing = this.db
        .prepare('SELECT id FROM notifications WHERE user_id = ? AND dedup_key = ? LIMIT 1')
        .get(n.userId, n.dedupKey) as { id?: string } | undefined;
      if (existing?.id) return false;
    }
    const id = `ntf_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    this.db
      .prepare(
        `INSERT INTO notifications (
          id, user_id, org_id, category, priority, dedup_key, related_type, related_id, escalated,
          title, message, severity, read, link_path, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 0, ?, ?)`
      )
      .run(
        id,
        n.userId,
        n.orgId ?? null,
        n.category ?? 'system',
        n.priority ?? 'MEDIUM',
        n.dedupKey ?? null,
        n.relatedType ?? null,
        n.relatedId ?? null,
        n.title.slice(0, 160),
        n.message.slice(0, 600),
        n.severity,
        n.linkPath ?? null,
        new Date().toISOString()
      );
    return true;
  }

  public evaluateEscalations(orgId: string): number {
    const orgRow = this.db.prepare('SELECT * FROM organisations WHERE id = ?').get(orgId) as Record<string, unknown> | undefined;
    if (!orgRow) return 0;
    const org = this.mapOrganisation(orgRow);
    const escHours = Math.max(1, org.settings.escalationHours || 24);
    const cutoffIso = new Date(Date.now() - escHours * 3600 * 1000).toISOString();

    const admins = this.listOrgMembers(orgId).filter(
      (m) => m.orgRole === 'ORGANISATION_ADMIN' || m.orgRole === 'SUPER_ADMIN'
    );
    if (admins.length === 0) return 0;

    let escalatedCount = 0;
    const overdueTasks = this.db
      .prepare(
        `SELECT id, title, priority, due_date FROM inspection_tasks
         WHERE org_id = ? AND due_date IS NOT NULL AND due_date < ?
         AND status NOT IN ('RESOLVED','CLOSED','CANCELLED','REJECTED')`
      )
      .all(orgId, new Date().toISOString().slice(0, 10)) as Array<{ id: string; title: string; priority: string; due_date: string }>;

    for (const t of overdueTasks) {
      for (const adm of admins) {
        const inserted = this.createNotificationDedup({
          userId: adm.uid,
          orgId,
          category: 'escalation',
          priority: (t.priority as IncidentPriority) || 'HIGH',
          dedupKey: `esc_tsk_${t.id}_${adm.uid}`,
          relatedType: 'inspection',
          relatedId: t.id,
          title: `Overdue Inspection Escalation: ${t.title}`,
          message: `Task ${t.id} passed due date (${t.due_date}) and remains open.`,
          severity: 'warning',
          linkPath: `/inspections?task=${t.id}`,
        });
        if (inserted) escalatedCount += 1;
      }
    }

    const staleHighIncidents = this.db
      .prepare(
        `SELECT id, title, priority FROM incidents
         WHERE org_id = ? AND priority IN ('HIGH','CRITICAL') AND status IN ('NEW','UNDER REVIEW') AND created_at < ?`
      )
      .all(orgId, cutoffIso) as Array<{ id: string; title: string; priority: string }>;

    for (const inc of staleHighIncidents) {
      for (const adm of admins) {
        const inserted = this.createNotificationDedup({
          userId: adm.uid,
          orgId,
          category: 'escalation',
          priority: (inc.priority as IncidentPriority) || 'HIGH',
          dedupKey: `esc_inc_${inc.id}_${adm.uid}`,
          relatedType: 'incident',
          relatedId: inc.id,
          title: `Unreviewed Incident Escalation: ${inc.title}`,
          message: `${inc.priority} incident ${inc.id} exceeded the ${escHours}h review SLA without verification.`,
          severity: 'critical',
          linkPath: `/incidents?id=${inc.id}`,
        });
        if (inserted) escalatedCount += 1;
      }
    }
    return escalatedCount;
  }

  public appendAudit(
    orgId: string,
    actor: ActorIdentity,
    action: string,
    targetType: string,
    targetId: string,
    details: string,
    metadata?: Record<string, unknown>
  ): void {
    this.db
      .prepare(
        `INSERT INTO audit_logs (id, org_id, actor_id, actor_name, actor_role, action, target_type, target_id, details, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        `aud_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
        orgId,
        actor.uid,
        actor.name,
        actor.orgRole,
        action,
        targetType,
        targetId,
        details.slice(0, 600),
        metadata ? JSON.stringify(metadata) : null,
        new Date().toISOString()
      );
  }

  public listOrgAuditLogs(orgId: string, isSuperAdmin: boolean): Array<Record<string, unknown>> {
    const rows = isSuperAdmin
      ? (this.db.prepare('SELECT * FROM audit_logs ORDER BY created_at DESC LIMIT 200').all() as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM audit_logs WHERE org_id = ? OR org_id IS NULL ORDER BY created_at DESC LIMIT 200')
          .all(orgId) as Array<Record<string, unknown>>);
    return rows.map((r) => ({
      id: String(r.id),
      orgId: r.org_id ? String(r.org_id) : undefined,
      actorId: String(r.actor_id),
      actorName: String(r.actor_name),
      actorRole: String(r.actor_role),
      action: String(r.action),
      targetType: String(r.target_type),
      targetId: String(r.target_id),
      details: String(r.details),
      metadata: safeJsonParse<Record<string, unknown> | undefined>(r.metadata_json, undefined),
      createdAt: String(r.created_at),
    }));
  }

  public computeOperationalMetrics(
    orgId: string,
    isSuperAdmin: boolean,
    filters?: { dateFrom?: string; dateTo?: string; locationId?: string; status?: string }
  ): OperationalMetricsSummary {
    const allIncidents = this.listIncidents(orgId, isSuperAdmin).filter((i) => {
      if (filters?.dateFrom && i.createdAt.slice(0, 10) < filters.dateFrom) return false;
      if (filters?.dateTo && i.createdAt.slice(0, 10) > filters.dateTo) return false;
      if (filters?.locationId && filters.locationId !== 'ALL' && i.locationId !== filters.locationId) return false;
      if (filters?.status && filters.status !== 'ALL' && i.status !== filters.status) return false;
      return true;
    });

    const allTasks = this.listInspectionTasks(orgId, isSuperAdmin).filter((t) => {
      if (filters?.dateFrom && t.createdAt.slice(0, 10) < filters.dateFrom) return false;
      if (filters?.dateTo && t.createdAt.slice(0, 10) > filters.dateTo) return false;
      if (filters?.locationId && filters.locationId !== 'ALL' && t.locationId !== filters.locationId) return false;
      return true;
    });

    const reviewHours: number[] = [];
    for (const i of allIncidents) {
      if (i.reviewedAt) {
        const diff = (Date.parse(i.reviewedAt) - Date.parse(i.createdAt)) / 3_600_000;
        if (Number.isFinite(diff) && diff >= 0) reviewHours.push(diff);
      }
    }

    const assignHours: number[] = [];
    const completionHours: number[] = [];
    for (const t of allTasks) {
      if (t.assignedAt) {
        const d = (Date.parse(t.assignedAt) - Date.parse(t.createdAt)) / 3_600_000;
        if (Number.isFinite(d) && d >= 0) assignHours.push(d);
      }
      if (t.completedAt) {
        const d = (Date.parse(t.completedAt) - Date.parse(t.createdAt)) / 3_600_000;
        if (Number.isFinite(d) && d >= 0) completionHours.push(d);
      }
    }

    const avg = (arr: number[]) =>
      arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : null;

    const today = new Date().toISOString().slice(0, 10);
    const overdueTasks = allTasks.filter(
      (t) => t.dueDate && t.dueDate < today && !['RESOLVED', 'CLOSED', 'CANCELLED', 'REJECTED'].includes(t.status)
    ).length;
    const resolvedTasks = allTasks.filter((t) => ['RESOLVED', 'CLOSED'].includes(t.status)).length;
    const openIncidents = allIncidents.filter(
      (i) => !['RESOLVED', 'CLOSED', 'REJECTED', 'FALSE POSITIVE'].includes(i.status)
    ).length;
    const resolvedIncidents = allIncidents.filter((i) => ['RESOLVED', 'CLOSED'].includes(i.status)).length;

    const orgUids = isSuperAdmin ? null : this.getOrgUidSet(orgId);
    const inClause = orgUids && orgUids.length > 0 ? `IN (${orgUids.map(() => '?').join(',')})` : '';
    const params = orgUids && orgUids.length > 0 ? orgUids : [];
    const ownerWhere = isSuperAdmin ? '' : orgUids && orgUids.length > 0 ? `WHERE owner_id ${inClause}` : 'WHERE 1=0';
    const defRows = this.db
      .prepare(`SELECT observation_count FROM road_defects ${ownerWhere}`)
      .all(...params) as Array<{ observation_count?: number }>;
    const repeatedlyObservedDefects = defRows.filter((d) => Number(d.observation_count || 1) >= 2).length;

    const incidentsByCategory: Record<string, number> = {};
    for (const i of allIncidents) {
      incidentsByCategory[i.incidentType] = (incidentsByCategory[i.incidentType] || 0) + 1;
    }

    const exclusionsDisclosed: string[] = [];
    if (allIncidents.length - reviewHours.length > 0) {
      exclusionsDisclosed.push(
        `${allIncidents.length - reviewHours.length} unreviewed incident(s) excluded from Average Review Time.`
      );
    }
    if (allTasks.length - completionHours.length > 0) {
      exclusionsDisclosed.push(
        `${allTasks.length - completionHours.length} uncompleted task(s) excluded from Average Inspection Completion Time.`
      );
    }

    return {
      avgReviewHours: avg(reviewHours),
      avgAssignmentHours: avg(assignHours),
      avgInspectionCompletionHours: avg(completionHours),
      openIncidents,
      resolvedIncidents,
      overdueTasks,
      resolvedTasks,
      repeatedlyObservedDefects,
      incidentsByCategory,
      exclusionsDisclosed,
    };
  }

  public createOperationalReport(
    orgId: string,
    isSuperAdmin: boolean,
    actor: ActorIdentity,
    input: { reportType: string; title: string; filters?: Record<string, unknown>; summaryText?: string }
  ): OperationalReportRecord {
    const metrics = this.computeOperationalMetrics(orgId, isSuperAdmin, input.filters as { dateFrom?: string; dateTo?: string; locationId?: string; status?: string });
    const org = this.listOrganisations(orgId, true).find((o) => o.id === orgId);
    const now = new Date().toISOString();
    const id = `opr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const autoSummary =
      input.summaryText?.trim() ||
      `Operational performance snapshot for ${org?.name || orgId}: ${metrics.openIncidents} open incident(s), ${metrics.resolvedIncidents} resolved, ${metrics.overdueTasks} overdue inspection task(s), ${metrics.resolvedTasks} resolved task(s), ${metrics.repeatedlyObservedDefects} repeatedly observed road defect(s).`;
    const limitationsText =
      'Operational workflow metrics reflect verified database timestamps and reviewer actions. They measure platform response activity, NOT real-world crash-rate reduction (no epidemiological impact study implied).';

    this.db
      .prepare(
        `INSERT INTO operational_reports (
          id, org_id, report_type, title, filters_json, metrics_json, summary_text, limitations_text,
          generated_by_uid, generated_by_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        orgId,
        input.reportType.slice(0, 100),
        input.title.trim().slice(0, 180),
        JSON.stringify(input.filters || {}),
        JSON.stringify(metrics),
        autoSummary,
        limitationsText,
        actor.uid,
        actor.name,
        now
      );

    this.appendAudit(orgId, actor, 'OPERATIONAL_REPORT_CREATED', 'OperationalReport', id, `Generated ${input.reportType}: ${input.title}`);

    return {
      id,
      orgId,
      reportType: input.reportType,
      title: input.title,
      filters: input.filters || {},
      metrics,
      summaryText: autoSummary,
      limitationsText,
      generatedByUid: actor.uid,
      generatedByName: actor.name,
      createdAt: now,
    };
  }

  public listOperationalReports(orgId: string, isSuperAdmin: boolean): OperationalReportRecord[] {
    const rows = isSuperAdmin
      ? (this.db.prepare('SELECT * FROM operational_reports ORDER BY created_at DESC LIMIT 100').all() as Array<Record<string, unknown>>)
      : (this.db.prepare('SELECT * FROM operational_reports WHERE org_id = ? ORDER BY created_at DESC LIMIT 100').all(orgId) as Array<Record<string, unknown>>);
    return rows.map((r) => ({
      id: String(r.id),
      orgId: String(r.org_id),
      reportType: String(r.report_type),
      title: String(r.title),
      filters: safeJsonParse<Record<string, unknown>>(r.filters_json, {}),
      metrics: safeJsonParse<OperationalMetricsSummary>(r.metrics_json, {
        avgReviewHours: null,
        avgAssignmentHours: null,
        avgInspectionCompletionHours: null,
        openIncidents: 0,
        resolvedIncidents: 0,
        overdueTasks: 0,
        resolvedTasks: 0,
        repeatedlyObservedDefects: 0,
        incidentsByCategory: {},
        exclusionsDisclosed: [],
      }),
      summaryText: String(r.summary_text),
      limitationsText: String(r.limitations_text),
      generatedByUid: String(r.generated_by_uid),
      generatedByName: String(r.generated_by_name),
      createdAt: String(r.created_at),
    }));
  }
}
