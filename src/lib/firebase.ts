import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  reload,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
  signOut,
} from 'firebase/auth';
import {
  deleteObject,
  getDownloadURL,
  getStorage,
  ref,
  uploadBytesResumable,
} from 'firebase/storage';
import {
  getFirestore,
  doc,
  getDocFromServer,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export const firebaseProjectConfig = {
  projectId: firebaseConfig.projectId,
  authDomain: firebaseConfig.authDomain,
};

// Explicitly enforce browser local session persistence so login survives page refreshes
void setPersistence(auth, browserLocalPersistence).catch((err) => {
  console.warn('Unable to enforce browserLocalPersistence:', err);
});

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

import { mapFirebaseError } from './firebaseError';
export { mapFirebaseError } from './firebaseError';

/** Upload a road video binary to user-scoped Firebase Storage path `videos/{userId}/{videoId}`. */
export async function uploadVideoToStorage(
  file: File,
  userId: string,
  videoId: string,
  opts?: {
    onProgress?: (pct: number) => void;
    signal?: AbortSignal;
  }
): Promise<{ storagePath: string; storageUrl: string }> {
  if (!userId || userId.includes('/') || userId.includes('..')) {
    throw new Error('Invalid authenticated user ID for Firebase Storage upload.');
  }
  if (!videoId || videoId.includes('/') || videoId.includes('..')) {
    throw new Error('Invalid video ID for Firebase Storage upload.');
  }

  const storagePath = `videos/${userId}/${videoId}`;
  const storageRef = ref(storage, storagePath);
  const contentType = file.type || 'video/mp4';

  return new Promise((resolve, reject) => {
    const uploadTask = uploadBytesResumable(storageRef, file, {
      contentType,
      customMetadata: {
        originalName: file.name.slice(0, 128),
        uploadedBy: userId,
      },
    });

    const handleAbort = () => {
      uploadTask.cancel();
    };

    if (opts?.signal?.aborted) {
      uploadTask.cancel();
      reject(new Error('Video upload to Firebase Storage was cancelled.'));
      return;
    }

    opts?.signal?.addEventListener('abort', handleAbort, { once: true });

    uploadTask.on(
      'state_changed',
      (snapshot) => {
        const total = snapshot.totalBytes > 0 ? snapshot.totalBytes : Math.max(1, file.size);
        const pct = Math.max(0, Math.min(100, Math.round((snapshot.bytesTransferred / total) * 100)));
        opts?.onProgress?.(pct);
      },
      (err) => {
        opts?.signal?.removeEventListener('abort', handleAbort);
        console.error('Firebase Storage Upload Error:', {
          code: (err as { code?: string })?.code,
          message: err.message,
          storagePath,
          uid: auth.currentUser?.uid,
          emailVerified: auth.currentUser?.emailVerified,
        });
        reject(mapFirebaseError(err, storagePath));
      },
      async () => {
        opts?.signal?.removeEventListener('abort', handleAbort);
        try {
          const storageUrl = await getDownloadURL(uploadTask.snapshot.ref);
          resolve({ storagePath, storageUrl });
        } catch (err) {
          console.error('Firebase Storage getDownloadURL Error:', err);
          reject(mapFirebaseError(err, storagePath));
        }
      }
    );
  });
}

/** Delete an uploaded video object from Firebase Storage when present; ignores missing objects. */
export async function deleteVideoFromStorage(storagePath: string): Promise<void> {
  if (!storagePath || storagePath.includes('..')) return;
  try {
    await deleteObject(ref(storage, storagePath));
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    if (code === 'storage/object-not-found') return;
    console.warn('Could not delete Firebase Storage object:', storagePath, err);
  }
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw mapFirebaseError(error, path);
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    // Permission denied or not-found still proves live network reachability to Firestore
    return true;
  }
}

void testConnection();

export {
  browserLocalPersistence,
  getRedirectResult,
  reload,
  setPersistence,
  signInWithPopup,
  signInWithRedirect,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  updateProfile,
  signOut,
};
