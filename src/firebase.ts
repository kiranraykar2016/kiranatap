import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, User } from 'firebase/auth';
import { doc, getDoc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

// Bootstrapped shop owner account (also enforced in firestore.rules)
export const BOOTSTRAPPED_OWNER_EMAIL = 'devstar3930@gcplab.me';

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
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

testConnection();

export interface StaffAuthStatus {
  authorized: boolean;
  isAdmin: boolean;
}

async function docExistsSafely(collectionName: 'admins' | 'staff', docId: string): Promise<boolean> {
  if (!docId) return false;
  try {
    const snap = await getDoc(doc(db, collectionName, docId));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function checkIsAuthorizedStaff(user: User | null): Promise<StaffAuthStatus> {
  if (!user || !user.emailVerified) {
    return { authorized: false, isAdmin: false };
  }

  const emailLower = (user.email || '').trim().toLowerCase();
  if (emailLower === BOOTSTRAPPED_OWNER_EMAIL.toLowerCase()) {
    return { authorized: true, isAdmin: true };
  }

  const [adminByUid, adminByEmail] = await Promise.all([
    docExistsSafely('admins', user.uid),
    emailLower ? docExistsSafely('admins', emailLower) : Promise.resolve(false),
  ]);
  if (adminByUid || adminByEmail) {
    return { authorized: true, isAdmin: true };
  }

  const [staffByUid, staffByEmail] = await Promise.all([
    docExistsSafely('staff', user.uid),
    emailLower ? docExistsSafely('staff', emailLower) : Promise.resolve(false),
  ]);
  if (staffByUid || staffByEmail) {
    return { authorized: true, isAdmin: false };
  }

  return { authorized: false, isAdmin: false };
}
