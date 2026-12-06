/** Convert raw Firebase / Storage / Firestore SDK errors into clear UI messages while preserving diagnostics in console logs. */
export function mapFirebaseError(error: unknown, path?: string | null): Error {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const rawMessage = error instanceof Error ? error.message : String(error ?? 'Unknown error');
  const combined = `${code} ${rawMessage}`.toLowerCase();
  const isStoragePath = Boolean(path && /^videos\/[^/]+\/[^/]+$/.test(path));
  const isStorageError =
    combined.includes('storage/') || combined.includes('firebase storage') || isStoragePath;

  let friendly = rawMessage;
  if (
    combined.includes('storage/unauthorized') ||
    combined.includes('permission-denied') ||
    combined.includes('missing or insufficient permissions')
  ) {
    if (isStorageError) {
      friendly =
        'Permission denied while saving video to Firebase Storage. Confirm you are signed in with a verified email and that Firebase Storage rules for videos/{userId}/{videoId} are published.';
    } else {
      friendly = `Permission denied while saving to Firestore${path ? ` (${path})` : ''}. Confirm you are signed in with a verified email, own the selected project, and that the latest Firestore rules are published.`;
    }
  } else if (
    combined.includes('storage/unauthenticated') ||
    combined.includes('unauthenticated') ||
    combined.includes('auth/user-token-expired') ||
    combined.includes('auth/requires-recent-login')
  ) {
    friendly = 'Your authentication session is missing or expired. Please sign in again and retry.';
  } else if (combined.includes('storage/canceled')) {
    friendly = 'Video upload to Firebase Storage was cancelled.';
  } else if (combined.includes('storage/retry-limit-exceeded')) {
    friendly =
      'Video upload timed out after repeated network retries. Check your connection and try again.';
  } else if (combined.includes('storage/quota-exceeded')) {
    friendly = 'Firebase Storage quota has been exceeded for this project.';
  } else if (
    combined.includes('storage/bucket-not-found') ||
    combined.includes('storage/project-not-found') ||
    combined.includes('storage/unknown')
  ) {
    friendly =
      'Firebase Storage bucket (skilled-pen-bvxch.firebasestorage.app) is unavailable or not yet provisioned for this project. Enable Storage in Firebase Console (upgrade from AI Studio Starter tier / fix Storage project settings) and publish storage.rules.';
  } else if (combined.includes('storage/invalid-checksum')) {
    friendly = 'Uploaded file checksum mismatch. Please retry the video upload.';
  } else if (
    combined.includes('unavailable') ||
    combined.includes('deadline-exceeded') ||
    combined.includes('network-request-failed')
  ) {
    friendly = 'Unable to reach Firebase right now due to a network or service issue. Please try again.';
  } else if (combined.includes('failed-precondition') || combined.includes('already-exists')) {
    friendly = `Could not save record${path ? ` (${path})` : ''} because an existing completed record could not be overwritten. Please retry as a new run.`;
  }

  const mapped = new Error(friendly) as Error & { rawCode?: string; rawPath?: string | null };
  mapped.rawCode = code || undefined;
  mapped.rawPath = path ?? undefined;
  return mapped;
}
