import { initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import {
  getFirestore,
  doc,
  getDocFromServer,
  onSnapshot,
  setDoc,
  updateDoc
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// CRITICAL: Must pass databaseId when specified in firebaseConfig
export const db = firebaseConfig.firestoreDatabaseId
  ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
  : getFirestore(app);

export const auth = getAuth(app);

// Test Firestore connection on boot as required by guidelines
async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore: Client appears to be offline or initial connection check failed.');
    }
  }
}
testConnection();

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

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData?.map(provider => ({
        providerId: provider.providerId,
        email: provider.email,
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface SharedCalendarData {
  customHolidays?: Record<string, string>;
  specialMeetings?: Record<string, string>;
  sessionClosingDate?: string;
  updatedAt?: string;
}

const CALENDAR_DOC_PATH = 'calendar_config';
const CALENDAR_DOC_ID = 'global';

/**
 * Subscribes to real-time calendar configuration changes across all devices.
 */
export function subscribeSharedCalendar(
  onData: (data: SharedCalendarData, exists: boolean) => void,
  onError?: (err: unknown) => void
) {
  const docRef = doc(db, CALENDAR_DOC_PATH, CALENDAR_DOC_ID);
  return onSnapshot(
    docRef,
    (snapshot) => {
      if (snapshot.exists()) {
        const data = snapshot.data() as SharedCalendarData;
        onData(data, true);
      } else {
        onData({}, false);
      }
    },
    (error) => {
      if (onError) onError(error);
      handleFirestoreError(error, OperationType.GET, `${CALENDAR_DOC_PATH}/${CALENDAR_DOC_ID}`);
    }
  );
}

/**
 * Saves calendar configuration to Cloud Firestore so all devices get identical data.
 * Uses updateDoc so map fields (customHolidays, specialMeetings) are replaced whole
 * rather than deep-merged, ensuring deleted or edited holiday keys are removed on server.
 */
export async function saveSharedCalendarToCloud(data: Partial<SharedCalendarData>) {
  const docRef = doc(db, CALENDAR_DOC_PATH, CALENDAR_DOC_ID);
  const cleanPayload: Record<string, unknown> = {
    updatedAt: new Date().toISOString(),
  };

  if (data.customHolidays !== undefined) {
    cleanPayload.customHolidays = data.customHolidays;
  }
  if (data.specialMeetings !== undefined) {
    cleanPayload.specialMeetings = data.specialMeetings;
  }
  if (data.sessionClosingDate !== undefined) {
    cleanPayload.sessionClosingDate = data.sessionClosingDate;
  }

  const docPath = `${CALENDAR_DOC_PATH}/${CALENDAR_DOC_ID}`;

  try {
    await updateDoc(docRef, cleanPayload);
    return true;
  } catch (error: any) {
    const isNotFound =
      error?.code === 'not-found' ||
      String(error?.message || '').includes('No document to update');
    if (isNotFound) {
      try {
        await setDoc(docRef, cleanPayload);
        return true;
      } catch (createError) {
        handleFirestoreError(createError, OperationType.CREATE, docPath);
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, docPath);
  }
}
