import { initializeApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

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
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}

export function subscribeFirebaseAuth(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

export async function signInWithGoogleForBackup(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  return result.user;
}

export async function signOutGoogle(): Promise<void> {
  await signOut(auth);
}

export interface CloudBackupRecord {
  id: string;
  clubName: string;
  stationsCount: number;
  sessionsCount: number;
  totalRevenue: number;
  expectedCashBalance: number;
  note?: string;
  createdAtMs: number | null;
}

export async function saveCloudBackup(payload: {
  clubName: string;
  stationsCount: number;
  sessionsCount: number;
  totalRevenue: number;
  expectedCashBalance: number;
  note?: string;
}): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Sign in with Google first to save a cloud backup.');
  }
  const path = 'clubs/the-royal-break/backups';
  try {
    const docRef = await addDoc(collection(db, path), {
      ownerUid: uid,
      clubName: payload.clubName.slice(0, 80),
      stationsCount: payload.stationsCount,
      sessionsCount: payload.sessionsCount,
      totalRevenue: payload.totalRevenue,
      expectedCashBalance: payload.expectedCashBalance,
      ...(payload.note ? { note: payload.note.slice(0, 240) } : {}),
      createdAt: serverTimestamp(),
    });
    return docRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function listCloudBackups(): Promise<CloudBackupRecord[]> {
  const uid = auth.currentUser?.uid;
  if (!uid) return [];
  const path = 'clubs/the-royal-break/backups';
  try {
    const q = query(
      collection(db, path),
      where('ownerUid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(10),
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const ts = data.createdAt as { toMillis?: () => number } | undefined;
      return {
        id: d.id,
        clubName: String(data.clubName || 'The Royal Break'),
        stationsCount: Number(data.stationsCount || 0),
        sessionsCount: Number(data.sessionsCount || 0),
        totalRevenue: Number(data.totalRevenue || 0),
        expectedCashBalance: Number(data.expectedCashBalance || 0),
        note: typeof data.note === 'string' ? data.note : undefined,
        createdAtMs: ts?.toMillis ? ts.toMillis() : null,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export const CLUB_ID = 'the-royal-break';

export interface LiveRequestDoc {
  id: string;
  clubId: string;
  ownerUid: string;
  localSessionId: string;
  serverSessionId?: string;
  receiptId?: string;
  stationId: string;
  stationName: string;
  category: 'Table' | 'PS5';
  playerMode?: '2P' | '4P';
  customerName: string;
  state: 'waiting_approval' | 'active' | 'waiting_end_approval' | 'ended' | 'rejected';
  syncStatus: 'pending_start' | 'pending_end' | 'synced' | 'error';
  syncError?: string;
  hourlyRate?: number;
  minimumCharge?: number;
  startTimeMs?: number;
  endRequestedAtMs?: number;
  endTimeMs?: number;
  durationSeconds?: number;
  finalBill?: number;
  amountPaid?: number;
  outstandingBalance?: number;
  paymentStatus?: 'Pending' | 'Paid' | 'Partially paid' | 'Unpaid' | 'Refunded';
  approvedByName?: string;
}

export function subscribeLiveRequests(
  onData: (docs: LiveRequestDoc[]) => void,
  onError?: (err: unknown) => void,
): () => void {
  const path = `clubs/${CLUB_ID}/liveRequests`;
  if (!auth.currentUser?.uid) return () => {};
  const q = query(
    collection(db, path),
    where('clubId', '==', CLUB_ID),
    limit(25),
  );
  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<LiveRequestDoc, 'id'>),
      }));
      onData(items);
    },
    (err) => {
      if (onError) onError(err);
      else console.error('Live sync listener paused:', err);
    },
  );
}

export async function updateLiveRequestDoc(
  requestId: string,
  patch: Partial<
    Pick<
      LiveRequestDoc,
      | 'serverSessionId'
      | 'receiptId'
      | 'state'
      | 'syncStatus'
      | 'syncError'
      | 'hourlyRate'
      | 'minimumCharge'
      | 'startTimeMs'
      | 'endRequestedAtMs'
      | 'endTimeMs'
      | 'durationSeconds'
      | 'finalBill'
      | 'amountPaid'
      | 'outstandingBalance'
      | 'paymentStatus'
      | 'approvedByName'
    >
  >,
): Promise<void> {
  if (!auth.currentUser?.uid) return;
  const cleaned: Record<string, unknown> = { updatedAt: serverTimestamp() };
  Object.entries(patch).forEach(([k, v]) => {
    if (v !== undefined && v !== null) {
      if (k === 'syncError' && typeof v === 'string') cleaned[k] = v.slice(0, 200);
      else if (k === 'approvedByName' && typeof v === 'string') cleaned[k] = v.slice(0, 60);
      else if ((k === 'serverSessionId' || k === 'receiptId') && typeof v === 'string') {
        cleaned[k] = v.slice(0, 64);
      } else {
        cleaned[k] = v;
      }
    }
  });
  await updateDoc(doc(db, `clubs/${CLUB_ID}/liveRequests/${requestId}`), cleaned);
}

export async function publishLiveStations(
  stations: Array<{
    id: string;
    name: string;
    number: number;
    category: 'Table' | 'PS5';
    subType: 'Pool' | 'Regent' | 'Royal' | 'PS5';
    hourlyRate: number;
    minimumCharge: number;
    ps5TwoPlayerHourlyRate?: number;
    ps5TwoPlayerMinCharge?: number;
    ps5FourPlayerHourlyRate?: number;
    ps5FourPlayerMinCharge?: number;
    status:
      | 'Available'
      | 'Waiting for approval'
      | 'Occupied'
      | 'Waiting for close approval'
      | 'Payment pending'
      | 'Out of service';
    active: boolean;
    currentSessionId: string | null;
  }>,
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  await Promise.all(
    stations.slice(0, 40).map(async (st) => {
      const payload: Record<string, unknown> = {
        clubId: CLUB_ID,
        ownerUid: uid,
        stationId: st.id,
        name: st.name.slice(0, 80),
        number: st.number,
        category: st.category,
        subType: st.subType,
        hourlyRate: st.hourlyRate,
        minimumCharge: st.minimumCharge,
        status: st.status,
        active: Boolean(st.active),
        updatedAt: serverTimestamp(),
      };
      if (typeof st.ps5TwoPlayerHourlyRate === 'number') {
        payload.ps5TwoPlayerHourlyRate = st.ps5TwoPlayerHourlyRate;
      }
      if (typeof st.ps5TwoPlayerMinCharge === 'number') {
        payload.ps5TwoPlayerMinCharge = st.ps5TwoPlayerMinCharge;
      }
      if (typeof st.ps5FourPlayerHourlyRate === 'number') {
        payload.ps5FourPlayerHourlyRate = st.ps5FourPlayerHourlyRate;
      }
      if (typeof st.ps5FourPlayerMinCharge === 'number') {
        payload.ps5FourPlayerMinCharge = st.ps5FourPlayerMinCharge;
      }
      if (st.currentSessionId) {
        payload.currentSessionId = st.currentSessionId.slice(0, 64);
      }
      await setDoc(doc(db, `clubs/${CLUB_ID}/liveStations/${st.id}`), payload, { merge: false });
    }),
  );
}

