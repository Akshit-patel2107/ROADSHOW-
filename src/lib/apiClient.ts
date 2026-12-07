import { auth } from './firebase';
import type { UserRole } from '../types/roadshadow';

const LOCAL_AUTH_TOKEN_KEY = 'roadshadow_local_auth_token';
const MEDIA_TOKEN_KEY = 'roadshadow_media_token';
export const FIREBASE_AUTH_ENABLED = import.meta.env.VITE_ENABLE_FIREBASE === 'true';

/**
 * Resolves the production or local backend API origin cleanly.
 * - Defaults to '' (same-origin) when served directly by ROADSHOW Express server.
 * - Supports VITE_API_BASE_URL when frontend is deployed separately (e.g., Vercel + Railway/Render).
 * - Prevents accidental localhost calls if accessed from a non-localhost hosted origin.
 */
export function getApiBaseUrl(): string {
  const configured = String(import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/$/, '');
  if (!configured) return '';
  if (typeof window !== 'undefined') {
    const host = window.location.hostname.toLowerCase();
    const onLocalhost = host === 'localhost' || host === '127.0.0.1';
    if (!onLocalhost && /https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/i.test(configured)) {
      return '';
    }
  }
  return configured;
}

export function resolveApiUrl(rawUrl: string): string {
  if (!rawUrl.startsWith('/api/')) return rawUrl;
  const base = getApiBaseUrl();
  return base ? `${base}${rawUrl}` : rawUrl;
}

export function formatHttpErrorMessage(status: number, fallback?: string): string {
  switch (status) {
    case 400:
      return fallback || 'Invalid request data. Please check required fields.';
    case 401:
      return fallback || 'Your session expired or is missing authentication. Please sign in again.';
    case 403:
      return fallback || 'Permission denied: your account role cannot perform this action.';
    case 404:
      return fallback || 'Requested resource or API endpoint was not found.';
    case 408:
    case 504:
      return fallback || 'Request timed out waiting for server or video processing worker.';
    case 413:
      return fallback || 'Uploaded file exceeds the server maximum upload size limit.';
    case 422:
      return fallback || 'Uploaded video or payload could not be validated cleanly.';
    case 429:
      return fallback || 'Too many requests in a short window. Please wait a moment and retry.';
    case 502:
    case 503:
      return fallback || 'Backend or CV AI worker service is temporarily unavailable.';
    default:
      return fallback || `Unexpected server response (HTTP ${status}).`;
  }
}

export function getLocalAuthToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(LOCAL_AUTH_TOKEN_KEY);
}

export function setLocalAuthToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (!token) {
    localStorage.removeItem(LOCAL_AUTH_TOKEN_KEY);
  } else {
    localStorage.setItem(LOCAL_AUTH_TOKEN_KEY, token);
  }
}

export function getMediaToken(): string | null {
  if (typeof window === 'undefined') return null;
  return sessionStorage.getItem(MEDIA_TOKEN_KEY) || localStorage.getItem(MEDIA_TOKEN_KEY);
}

export function setMediaToken(token: string | null): void {
  if (typeof window === 'undefined') return;
  if (!token) {
    sessionStorage.removeItem(MEDIA_TOKEN_KEY);
    localStorage.removeItem(MEDIA_TOKEN_KEY);
  } else {
    sessionStorage.setItem(MEDIA_TOKEN_KEY, token);
    localStorage.setItem(MEDIA_TOKEN_KEY, token);
  }
}

/** Appends a short-lived signed HMAC mediaToken and resolves API origin for protected media/report URLs. */
export function withMediaToken(rawUrl?: string | null): string | undefined {
  if (!rawUrl) return undefined;
  if (
    !rawUrl.startsWith('/api/uploads/') &&
    !rawUrl.startsWith('/api/evidence/') &&
    !rawUrl.startsWith('/api/reports/')
  ) {
    return rawUrl;
  }
  const baseResolved = resolveApiUrl(rawUrl);
  const token = getMediaToken();
  if (!token) return baseResolved;
  const sep = baseResolved.includes('?') ? '&' : '?';
  if (baseResolved.includes('mediaToken=')) return baseResolved;
  return `${baseResolved}${sep}mediaToken=${encodeURIComponent(token)}`;
}

export interface ApiFetchOptions extends RequestInit {
  isDemoMode?: boolean;
  demoRole?: UserRole;
}

export interface UploadedVideoResponse {
  suggestedVideoId?: string;
  fileName: string;
  storedFileName: string;
  storagePath?: string;
  sha256?: string;
  duplicateOf?: { id: string; title: string; fileName: string } | null;
  mimeType: 'video/mp4' | 'video/quicktime' | 'video/webm' | 'video/x-msvideo';
  fileSizeBytes: number;
  fileUrl: string;
  posterUrl: string | null;
  durationSec: number;
  width: number | null;
  height: number | null;
  fps: number | null;
  codec?: string | null;
  probedByFfprobe?: boolean;
}

async function resolveAuthHeaders(
  isDemoMode: boolean,
  demoRole?: UserRole,
  forceFirebaseRefresh = false
): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  if (isDemoMode) {
    result['X-Roadshadow-Demo-Mode'] = 'true';
    if (demoRole) {
      result['X-Roadshadow-Demo-Role'] = demoRole;
    }
    return result;
  }

  // Prefer active Firebase ID token only when Firebase auth is enabled and signed in.
  const firebaseUser = FIREBASE_AUTH_ENABLED ? auth.currentUser : null;
  if (firebaseUser) {
    try {
      const idToken = await firebaseUser.getIdToken(forceFirebaseRefresh);
      if (idToken) {
        result.Authorization = `Bearer ${idToken}`;
        return result;
      }
    } catch {
      // Fall through to local token or server rejection if Firebase token retrieval fails
    }
  }

  const localToken = getLocalAuthToken();
  if (localToken) {
    result.Authorization = `Bearer ${localToken}`;
    return result;
  }

  return result;
}

/**
 * Centralized API helper for ROADSHADOW backend requests.
 * Supports:
 * - Online Firebase ID token (`Bearer <idToken>`) with 401 forced refresh retry
 * - Local SQLite authenticated bearer session (`rs_loc_...`)
 * - Sandboxed Demo Mode (`X-Roadshadow-Demo-Mode: true`)
 */
export async function roadshadowFetch(
  url: string,
  options: ApiFetchOptions = {}
): Promise<Response> {
  const { isDemoMode = false, demoRole, headers: rawHeaders, ...rest } = options;
  const headers = new Headers(rawHeaders || {});
  const authHeaders = await resolveAuthHeaders(isDemoMode, demoRole, false);
  for (const [k, v] of Object.entries(authHeaders)) {
    headers.set(k, v);
  }

  const targetUrl = resolveApiUrl(url);
  let response = await fetch(targetUrl, {
    ...rest,
    headers,
  });

  // Auto-recover once from a transient/expired auth token when an active Firebase session exists.
  if (response.status === 401 && !isDemoMode) {
    if (FIREBASE_AUTH_ENABLED && auth.currentUser) {
      setLocalAuthToken(null);
      const refreshedHeaders = new Headers(rawHeaders || {});
      const retryAuth = await resolveAuthHeaders(false, undefined, true);
      for (const [k, v] of Object.entries(retryAuth)) {
        refreshedHeaders.set(k, v);
      }
      if (retryAuth.Authorization) {
        response = await fetch(targetUrl, {
          ...rest,
          headers: refreshedHeaders,
        });
      }
    } else if (getLocalAuthToken() && !url.includes('/api/auth/local/')) {
      setLocalAuthToken(null);
    }
  }

  return response;
}

/**
 * Authenticated XHR video uploader with real upload progress, disk space check, and ffprobe validation.
 */
export async function uploadVideoWithProgress(
  file: File,
  opts: {
    isDemoMode?: boolean;
    demoRole?: UserRole;
    onProgress?: (pct: number) => void;
    onXhr?: (xhr: XMLHttpRequest | null) => void;
  } = {}
): Promise<UploadedVideoResponse> {
  const sendAttempt = (authHeaders: Record<string, string>) =>
    new Promise<{ status: number; responseText: string }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      opts.onXhr?.(xhr);
      const formData = new FormData();
      formData.append('video', file);

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable) {
          opts.onProgress?.(Math.round((evt.loaded / evt.total) * 100));
        }
      };

      xhr.onload = () => {
        opts.onXhr?.(null);
        resolve({ status: xhr.status, responseText: xhr.responseText || '' });
      };

      xhr.onerror = () => {
        opts.onXhr?.(null);
        reject(new Error('Network failure during video upload.'));
      };

      xhr.onabort = () => {
        opts.onXhr?.(null);
        reject(new Error('Upload cancelled by user.'));
      };

      xhr.open('POST', resolveApiUrl('/api/uploads/video'));
      for (const [k, v] of Object.entries(authHeaders)) {
        xhr.setRequestHeader(k, v);
      }
      xhr.send(formData);
    });

  const authHeaders = await resolveAuthHeaders(Boolean(opts.isDemoMode), opts.demoRole, false);
  let result = await sendAttempt(authHeaders);

  if (result.status === 401 && !opts.isDemoMode && auth.currentUser) {
    setLocalAuthToken(null);
    const refreshedHeaders = await resolveAuthHeaders(false, undefined, true);
    if (refreshedHeaders.Authorization) {
      result = await sendAttempt(refreshedHeaders);
    }
  }

  if (result.status >= 200 && result.status < 300) {
    try {
      return JSON.parse(result.responseText) as UploadedVideoResponse;
    } catch {
      throw new Error('Server returned an unreadable upload response.');
    }
  }
  try {
    const parsed = JSON.parse(result.responseText);
    throw new Error(parsed.error || `Upload failed (HTTP ${result.status}).`);
  } catch (err) {
    if (err instanceof Error && err.message && !err.message.includes('JSON')) {
      throw err;
    }
    throw new Error(`Upload failed (HTTP ${result.status}).`);
  }
}

/**
 * Fetches a genuine playable H.264 MP4 sample test clip from the backend for verifying
 * upload validation, thumbnail generation, video preview, and local storage.
 */
export async function fetchDemoSampleVideoFile(): Promise<File> {
  const resp = await fetch(resolveApiUrl('/api/demo/sample-clip'));
  if (!resp.ok) {
    const body = await resp.json().catch(() => ({}));
    throw new Error(body.error || `Unable to load sample test clip (HTTP ${resp.status}).`);
  }
  const blob = await resp.blob();
  return new File([blob], `roadshadow_sample_junction_${Date.now().toString().slice(-4)}.mp4`, {
    type: 'video/mp4',
  });
}
