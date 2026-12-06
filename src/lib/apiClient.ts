import { auth } from './firebase';
import type { UserRole } from '../types/roadshadow';

const LOCAL_AUTH_TOKEN_KEY = 'roadshadow_local_auth_token';
const MEDIA_TOKEN_KEY = 'roadshadow_media_token';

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

/** Appends a short-lived signed HMAC mediaToken to protected local video/thumbnail/screenshot/report URLs. */
export function withMediaToken(rawUrl?: string | null): string | undefined {
  if (!rawUrl) return undefined;
  if (
    !rawUrl.startsWith('/api/uploads/') &&
    !rawUrl.startsWith('/api/evidence/') &&
    !rawUrl.startsWith('/api/reports/')
  ) {
    return rawUrl;
  }
  const token = getMediaToken();
  if (!token) return rawUrl;
  const sep = rawUrl.includes('?') ? '&' : '?';
  if (rawUrl.includes('mediaToken=')) return rawUrl;
  return `${rawUrl}${sep}mediaToken=${encodeURIComponent(token)}`;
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

async function resolveAuthHeaders(isDemoMode: boolean, demoRole?: UserRole): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  if (isDemoMode) {
    result['X-Roadshadow-Demo-Mode'] = 'true';
    if (demoRole) {
      result['X-Roadshadow-Demo-Role'] = demoRole;
    }
    return result;
  }

  const localToken = getLocalAuthToken();
  if (localToken) {
    result.Authorization = `Bearer ${localToken}`;
    return result;
  }

  const firebaseUser = auth.currentUser;
  if (firebaseUser) {
    try {
      const idToken = await firebaseUser.getIdToken();
      result.Authorization = `Bearer ${idToken}`;
    } catch {
      // Offline or unauthenticated fallback handled by server
    }
  }
  return result;
}

/**
 * Centralized API helper for ROADSHADOW backend requests.
 * Supports:
 * - Local SQLite authenticated bearer session (`rs_loc_...`)
 * - Online Firebase ID token (`Bearer <idToken>`)
 * - Sandboxed Demo Mode (`X-Roadshadow-Demo-Mode: true`)
 */
export async function roadshadowFetch(
  url: string,
  options: ApiFetchOptions = {}
): Promise<Response> {
  const { isDemoMode = false, demoRole, headers: rawHeaders, ...rest } = options;
  const headers = new Headers(rawHeaders || {});
  const authHeaders = await resolveAuthHeaders(isDemoMode, demoRole);
  for (const [k, v] of Object.entries(authHeaders)) {
    headers.set(k, v);
  }

  return fetch(url, {
    ...rest,
    headers,
  });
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
  const authHeaders = await resolveAuthHeaders(Boolean(opts.isDemoMode), opts.demoRole);

  return new Promise<UploadedVideoResponse>((resolve, reject) => {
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
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(xhr.responseText) as UploadedVideoResponse);
        } catch {
          reject(new Error('Server returned an unreadable upload response.'));
        }
      } else {
        try {
          const parsed = JSON.parse(xhr.responseText);
          reject(new Error(parsed.error || `Upload failed (HTTP ${xhr.status}).`));
        } catch {
          reject(new Error(`Upload failed (HTTP ${xhr.status}).`));
        }
      }
    };

    xhr.onerror = () => {
      opts.onXhr?.(null);
      reject(new Error('Network failure during video upload.'));
    };

    xhr.onabort = () => {
      opts.onXhr?.(null);
      reject(new Error('Upload cancelled by user.'));
    };

    xhr.open('POST', '/api/uploads/video');
    for (const [k, v] of Object.entries(authHeaders)) {
      xhr.setRequestHeader(k, v);
    }
    xhr.send(formData);
  });
}

/**
 * Fetches a genuine playable H.264 MP4 sample test clip from the backend for verifying
 * upload validation, thumbnail generation, video preview, and local storage.
 */
export async function fetchDemoSampleVideoFile(): Promise<File> {
  const resp = await fetch('/api/demo/sample-clip');
  if (!resp.ok) {
    const body = await resp.json().catch(() => ({}));
    throw new Error(body.error || `Unable to load sample test clip (HTTP ${resp.status}).`);
  }
  const blob = await resp.blob();
  return new File([blob], `roadshadow_sample_junction_${Date.now().toString().slice(-4)}.mp4`, {
    type: 'video/mp4',
  });
}
