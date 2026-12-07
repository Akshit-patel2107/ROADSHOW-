import type {
  IncidentStatus,
  InspectionTaskStatus,
  OrgRole,
  UserRole,
} from '../types/roadshadow';

export const ALLOWED_VIDEO_MIME_TYPES = [
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'video/x-msvideo',
  'video/avi',
  'video/msvideo',
] as const;

export const ALLOWED_VIDEO_EXTENSIONS = ['.mp4', '.mov', '.webm', '.avi'] as const;

export function validateCoordinates(
  lat: number,
  lng: number
): { valid: boolean; error?: string } {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return { valid: false, error: 'Latitude and longitude must be valid numbers.' };
  }
  if (lat < -90 || lat > 90) {
    return { valid: false, error: 'Latitude must be between -90 and 90 degrees.' };
  }
  if (lng < -180 || lng > 180) {
    return { valid: false, error: 'Longitude must be between -180 and 180 degrees.' };
  }
  if (lat === 0 && lng === 0) {
    return {
      valid: false,
      error: 'Coordinates (0, 0) are not a valid Indian or urban road location. Select a real point on the map.',
    };
  }
  return { valid: true };
}

export function validateVideoFileMeta(
  fileName: string,
  mimeType: string,
  sizeBytes: number,
  maxUploadMb: number
): { valid: boolean; error?: string } {
  const lower = fileName.toLowerCase();
  const hasValidExt = ALLOWED_VIDEO_EXTENSIONS.some((ext) => lower.endsWith(ext));
  if (!hasValidExt) {
    return {
      valid: false,
      error: `Unsupported file extension. Permitted formats: ${ALLOWED_VIDEO_EXTENSIONS.join(', ')}.`,
    };
  }
  const hasValidMime =
    !mimeType || (ALLOWED_VIDEO_MIME_TYPES as readonly string[]).includes(mimeType);
  if (!hasValidMime) {
    return {
      valid: false,
      error: `Unsupported MIME type (${mimeType || 'unknown'}). Upload MP4, MOV, WebM, or AVI footage.`,
    };
  }
  if (sizeBytes <= 0) {
    return { valid: false, error: 'Selected file appears empty or corrupted (0 bytes).' };
  }
  const maxBytes = maxUploadMb * 1024 * 1024;
  if (sizeBytes > maxBytes) {
    return {
      valid: false,
      error: `File exceeds the configured maximum upload size of ${maxUploadMb} MB.`,
    };
  }
  return { valid: true };
}

export function canPerformAction(
  role: UserRole,
  action:
    | 'manage_users'
    | 'manage_projects'
    | 'manage_locations'
    | 'manage_cameras'
    | 'upload_video'
    | 'review_events'
    | 'create_reports'
    | 'manage_settings'
    | 'view_audit_logs'
): boolean {
  if (role === 'ADMINISTRATOR') return true;
  if (role === 'ANALYST') {
    return [
      'upload_video',
      'review_events',
      'create_reports',
      'manage_locations',
      'manage_cameras',
    ].includes(action);
  }
  return false;
}

export type OrgPermissionAction =
  | 'manage_platform_orgs'
  | 'manage_org_members'
  | 'manage_video_sources'
  | 'upload_video'
  | 'review_events'
  | 'manage_incidents'
  | 'assign_tasks'
  | 'perform_field_inspection'
  | 'create_reports'
  | 'view_analytics'
  | 'view_audit_logs'
  | 'view_system_health';

export function resolveEffectiveOrgRole(
  legacyRole: UserRole | string,
  explicitOrgRole?: OrgRole | string | null,
  isFirstUser = false
): OrgRole {
  const allowed: OrgRole[] = [
    'SUPER_ADMIN',
    'ORGANISATION_ADMIN',
    'INCIDENT_REVIEWER',
    'FIELD_INSPECTOR',
    'ANALYST',
    'VIEWER',
  ];
  if (explicitOrgRole && (allowed as string[]).includes(explicitOrgRole)) {
    return explicitOrgRole as OrgRole;
  }
  if (legacyRole === 'ADMINISTRATOR') {
    return isFirstUser ? 'SUPER_ADMIN' : 'ORGANISATION_ADMIN';
  }
  if (legacyRole === 'ANALYST') return 'ANALYST';
  return 'VIEWER';
}

export function canPerformOrgAction(orgRole: OrgRole, action: OrgPermissionAction): boolean {
  if (orgRole === 'SUPER_ADMIN') return true;
  if (orgRole === 'ORGANISATION_ADMIN') {
    return action !== 'manage_platform_orgs';
  }
  if (orgRole === 'INCIDENT_REVIEWER') {
    return ['review_events', 'manage_incidents', 'view_analytics', 'create_reports'].includes(action);
  }
  if (orgRole === 'FIELD_INSPECTOR') {
    return ['perform_field_inspection', 'view_analytics'].includes(action);
  }
  if (orgRole === 'ANALYST') {
    return ['upload_video', 'create_reports', 'view_analytics', 'manage_video_sources'].includes(action);
  }
  return false;
}

export const INCIDENT_TRANSITIONS: Record<IncidentStatus, IncidentStatus[]> = {
  NEW: ['UNDER REVIEW', 'VERIFIED', 'REJECTED', 'FALSE POSITIVE'],
  'UNDER REVIEW': ['VERIFIED', 'ACTION REQUIRED', 'REJECTED', 'FALSE POSITIVE'],
  VERIFIED: ['ACTION REQUIRED', 'ASSIGNED', 'RESOLVED', 'REJECTED'],
  'ACTION REQUIRED': ['ASSIGNED', 'IN PROGRESS', 'RESOLVED', 'REJECTED'],
  ASSIGNED: ['IN PROGRESS', 'ACTION REQUIRED', 'RESOLVED', 'REJECTED'],
  'IN PROGRESS': ['RESOLVED', 'ACTION REQUIRED', 'REJECTED'],
  RESOLVED: ['CLOSED', 'IN PROGRESS'],
  CLOSED: ['UNDER REVIEW'],
  REJECTED: ['UNDER REVIEW'],
  'FALSE POSITIVE': ['UNDER REVIEW'],
};

export function canTransitionIncident(fromStatus: IncidentStatus, toStatus: IncidentStatus): boolean {
  if (fromStatus === toStatus) return true;
  return (INCIDENT_TRANSITIONS[fromStatus] || []).includes(toStatus);
}

export const INSPECTION_TRANSITIONS: Record<InspectionTaskStatus, InspectionTaskStatus[]> = {
  OPEN: ['ASSIGNED', 'ACCEPTED', 'IN PROGRESS', 'CANCELLED', 'REJECTED'],
  ASSIGNED: ['ACCEPTED', 'IN PROGRESS', 'INSPECTION COMPLETED', 'REPAIR REQUIRED', 'CANCELLED', 'REJECTED'],
  ACCEPTED: ['IN PROGRESS', 'INSPECTION COMPLETED', 'REPAIR REQUIRED', 'CANCELLED', 'REJECTED'],
  'IN PROGRESS': ['INSPECTION COMPLETED', 'REPAIR REQUIRED', 'CANCELLED', 'REJECTED'],
  'INSPECTION COMPLETED': ['REPAIR REQUIRED', 'REPAIR IN PROGRESS', 'RESOLVED', 'CLOSED', 'CANCELLED'],
  'REPAIR REQUIRED': ['REPAIR IN PROGRESS', 'RESOLVED', 'CANCELLED'],
  'REPAIR IN PROGRESS': ['RESOLVED', 'REPAIR REQUIRED', 'CANCELLED'],
  RESOLVED: ['CLOSED', 'REPAIR IN PROGRESS'],
  CLOSED: ['OPEN'],
  REJECTED: ['OPEN'],
  CANCELLED: ['OPEN'],
};

export function canTransitionInspection(
  fromStatus: InspectionTaskStatus,
  toStatus: InspectionTaskStatus
): boolean {
  if (fromStatus === toStatus) return true;
  return (INSPECTION_TRANSITIONS[fromStatus] || []).includes(toStatus);
}

export function sanitizeFirestoreId(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  return clean.length > 0 ? clean : `id_${Date.now()}`;
}
