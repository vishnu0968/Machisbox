import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  inMemoryPersistence,
  setPersistence,
  signInWithCredential,
  signInWithPopup,
  type UserCredential,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

const persistenceReady = setPersistence(auth, browserLocalPersistence)
  .catch(() => setPersistence(auth, inMemoryPersistence))
  .catch(() => undefined);

interface NativeAuthWindow extends Window {
  MatchboxNativeAuth?: {
    requestGoogleIdToken?: () => void;
  };
  __onNativeGoogleAuthResult?: (
    idToken: string | null,
    status: string | null,
    loginHint?: string | null,
  ) => void;
}

function requestNativeGoogleIdToken(): Promise<{
  idToken: string | null;
  status: string | null;
  loginHint?: string | null;
}> {
  const win = window as NativeAuthWindow;
  if (!win.MatchboxNativeAuth?.requestGoogleIdToken) {
    return Promise.resolve({ idToken: null, status: 'FALLBACK' });
  }
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      win.__onNativeGoogleAuthResult = undefined;
      resolve({ idToken: null, status: 'FALLBACK' });
    }, 60000);

    win.__onNativeGoogleAuthResult = (idToken, status, loginHint) => {
      window.clearTimeout(timer);
      win.__onNativeGoogleAuthResult = undefined;
      resolve({ idToken, status, loginHint });
    };

    try {
      win.MatchboxNativeAuth?.requestGoogleIdToken?.();
    } catch {
      window.clearTimeout(timer);
      win.__onNativeGoogleAuthResult = undefined;
      resolve({ idToken: null, status: 'FALLBACK' });
    }
  });
}

export async function signInWithGooglePopup(): Promise<UserCredential> {
  await persistenceReady;

  const nativeResult = await requestNativeGoogleIdToken();
  if (nativeResult.idToken) {
    const credential = GoogleAuthProvider.credential(nativeResult.idToken);
    return signInWithCredential(auth, credential);
  }
  if (nativeResult.status === 'CANCELLED') {
    const err = new Error('Sign-in cancelled.') as Error & { code: string };
    err.code = 'auth/popup-closed-by-user';
    throw err;
  }

  const provider = new GoogleAuthProvider();
  const hint = nativeResult.loginHint?.trim();
  if (hint && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(hint)) {
    provider.setCustomParameters({ login_hint: hint });
  } else {
    provider.setCustomParameters({ prompt: 'select_account' });
  }

  return signInWithPopup(auth, provider);
}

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

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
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
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
