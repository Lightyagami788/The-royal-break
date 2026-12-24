import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Crypto from 'expo-crypto';
import {
  addDoc,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { calculateBillFromSeconds, recalculateDrawer, round2 } from './billing';
import { auth, CLUB_ID, db } from './firebaseConfig';
import {
  DEFAULT_STAFF_PERMISSIONS,
  FULL_PERMISSIONS,
  type LocalDatabase,
  type PS5PlayerMode,
  type StaffPermissions,
  type StationCategory,
  type StoredUser,
  type TableSubType,
} from './types';

const STORAGE_KEY = '@royal_break_local_db_v1';

async function randomHex(bytes = 8): Promise<string> {
  const arr = await Crypto.getRandomBytesAsync(bytes);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hashPassword(password: string, salt: string): Promise<string> {
  return Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `${salt}::${password}::royalbreak`,
  );
}

export const DEFAULT_CLUB_URL =
  'https://ais-pre-oawxky6qrms3eyjspow44h-820304590318.asia-northeast1.run.app';

export function buildStationQrUrl(
  station: { id: string; qrToken: string },
  clubUrl?: string,
): string {
  const rawBase = (clubUrl || DEFAULT_CLUB_URL).trim().replace(/\/+$/, '');
  const base = rawBase.startsWith('http://') || rawBase.startsWith('https://')
    ? rawBase
    : `https://${rawBase}`;
  return `${base}/?station=${encodeURIComponent(station.id)}&token=${encodeURIComponent(station.qrToken)}`;
}

export function createSeedDatabase(): LocalDatabase {
  const now = Date.now();
  return {
    settings: {
      clubName: 'The Royal Break',
      upiVpa: 'theroyalbreak@upi',
      address: 'Snooker, Pool & PS5 Club',
      phone: '',
      clubUrl: DEFAULT_CLUB_URL,
    },
    stations: [
      {
        id: 'TBL-P01',
        name: 'Pool Table 1',
        number: 1,
        category: 'Table',
        subType: 'Pool',
        hourlyRate: 100,
        minimumCharge: 30,
        qrToken: 'qr-pool-1',
        status: 'Available',
        active: true,
        currentSessionId: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'TBL-P02',
        name: 'Pool Table 2',
        number: 2,
        category: 'Table',
        subType: 'Pool',
        hourlyRate: 100,
        minimumCharge: 30,
        qrToken: 'qr-pool-2',
        status: 'Available',
        active: true,
        currentSessionId: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'TBL-RG01',
        name: 'Regent Table 1',
        number: 1,
        category: 'Table',
        subType: 'Regent',
        hourlyRate: 150,
        minimumCharge: 50,
        qrToken: 'qr-regent-1',
        status: 'Available',
        active: true,
        currentSessionId: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'TBL-RY01',
        name: 'Royal Table 1',
        number: 1,
        category: 'Table',
        subType: 'Royal',
        hourlyRate: 200,
        minimumCharge: 75,
        qrToken: 'qr-royal-1',
        status: 'Available',
        active: true,
        currentSessionId: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'PS5-01',
        name: 'PS5 Station 1',
        number: 1,
        category: 'PS5',
        subType: 'PS5',
        hourlyRate: 120,
        minimumCharge: 40,
        ps5TwoPlayerHourlyRate: 120,
        ps5TwoPlayerMinCharge: 40,
        ps5FourPlayerHourlyRate: 200,
        ps5FourPlayerMinCharge: 60,
        qrToken: 'qr-ps5-1',
        status: 'Available',
        active: true,
        currentSessionId: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'PS5-02',
        name: 'PS5 Station 2',
        number: 2,
        category: 'PS5',
        subType: 'PS5',
        hourlyRate: 120,
        minimumCharge: 40,
        ps5TwoPlayerHourlyRate: 120,
        ps5TwoPlayerMinCharge: 40,
        ps5FourPlayerHourlyRate: 200,
        ps5FourPlayerMinCharge: 60,
        qrToken: 'qr-ps5-2',
        status: 'Available',
        active: true,
        currentSessionId: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    sessions: [],
    payments: [],
    drawerTransactions: [
      {
        id: 'DRW-1001',
        type: 'opening_balance',
        amount: 0,
        expectedBalanceAfter: 0,
        actorName: 'System',
        reason: 'Initial cash drawer balance',
        createdAt: now,
      },
    ],
    users: [],
    accountRequests: [],
    syncQueue: [],
    lastSyncedAt: null,
    counters: {
      sessionSeq: 1001,
      receiptSeq: 5001,
      paymentSeq: 9001,
      drawerSeq: 1002,
    },
  };
}

export async function loadDatabase(): Promise<LocalDatabase> {
  const raw = await AsyncStorage.getItem(STORAGE_KEY);
  if (!raw) {
    const seed = createSeedDatabase();
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(seed));
    return seed;
  }
  return JSON.parse(raw) as LocalDatabase;
}

export async function saveDatabase(dbState: LocalDatabase): Promise<void> {
  await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(dbState));
}

function enqueueSync(dbState: LocalDatabase, action: string, summary: string) {
  dbState.syncQueue.push({
    id: `SYNC-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    action,
    payloadSummary: summary,
    createdAt: Date.now(),
  });
}

export function canPower(user: StoredUser | null, power: keyof StaffPermissions): boolean {
  if (!user) return false;
  if (user.role === 'dev' || user.role === 'owner') return true;
  return Boolean(user.permissions?.[power]);
}

export function isPrivileged(user: StoredUser | null): boolean {
  return user?.role === 'dev' || user?.role === 'owner';
}

/* ---------- Auth ---------- */
export async function claimDevAccount(
  dbState: LocalDatabase,
  username: string,
  displayName: string,
  password: string,
): Promise<{ db: LocalDatabase; user: StoredUser }> {
  if (dbState.users.length > 0) throw new Error('Dev account is already set up.');
  const salt = await randomHex(12);
  const passwordHash = await hashPassword(password, salt);
  const user: StoredUser = {
    id: 'owner-main',
    username: username.trim().toLowerCase(),
    displayName: displayName.trim() || 'Dev Account',
    role: 'dev',
    permissions: { ...FULL_PERMISSIONS },
    salt,
    passwordHash,
    active: true,
    createdAt: Date.now(),
    lastLoginAt: Date.now(),
  };
  const next: LocalDatabase = {
    ...dbState,
    users: [user],
  };
  enqueueSync(next, 'setup_dev', `Created dev account @${user.username}`);
  await saveDatabase(next);
  return { db: next, user };
}

export async function loginLocal(
  dbState: LocalDatabase,
  username: string,
  password: string,
): Promise<{ db: LocalDatabase; user: StoredUser }> {
  const uname = username.trim().toLowerCase();
  const user = dbState.users.find((u) => u.username === uname && u.active);
  if (!user) throw new Error('Invalid credentials or account deactivated.');
  const hash = await hashPassword(password, user.salt);
  if (hash !== user.passwordHash) throw new Error('Invalid credentials.');
  const updatedUsers = dbState.users.map((u) =>
    u.id === user.id ? { ...u, lastLoginAt: Date.now() } : u,
  );
  const next = { ...dbState, users: updatedUsers };
  await saveDatabase(next);
  return { db: next, user: { ...user, lastLoginAt: Date.now() } };
}

/* ---------- Customer & Session Flow (Compulsory Start & Close Approvals) ---------- */
export async function requestGameStart(
  dbState: LocalDatabase,
  params: { stationId: string; playerMode?: PS5PlayerMode; customerName?: string; customerPhone?: string },
): Promise<LocalDatabase> {
  const station = dbState.stations.find((s) => s.id === params.stationId && s.active);
  if (!station) throw new Error('Station not found.');
  if (station.status !== 'Available' || station.currentSessionId) {
    throw new Error(`${station.name} is currently ${station.status}.`);
  }
  const now = Date.now();
  const isFour = station.category === 'PS5' && params.playerMode === '4P';
  const hourlyRate = isFour ? station.ps5FourPlayerHourlyRate ?? 200 : station.hourlyRate;
  const minimumCharge = isFour ? station.ps5FourPlayerMinCharge ?? 60 : station.minimumCharge;

  const counters = { ...dbState.counters };
  const id = `SES-${counters.sessionSeq++}`;
  const receiptId = `RB-${counters.receiptSeq++}`;

  const session = {
    id,
    receiptId,
    stationId: station.id,
    stationName: station.name,
    category: station.category,
    subType: station.subType,
    playerMode: station.category === 'PS5' ? params.playerMode || '2P' : undefined,
    customerName: params.customerName?.trim() || 'Guest Player',
    customerPhone: params.customerPhone?.trim() || '',
    state: 'waiting_approval' as const,
    hourlyRate,
    minimumCharge,
    requestedAt: now,
    approvedAt: null,
    approvedByName: null,
    startTime: null,
    endTime: null,
    durationSeconds: 0,
    finalBill: 0,
    amountPaid: 0,
    outstandingBalance: 0,
    paymentMethod: 'None' as const,
    paymentStatus: 'Pending' as const,
    closedAsUnpaid: false,
    source: 'app' as const,
  };

  const next: LocalDatabase = {
    ...dbState,
    counters,
    sessions: [session, ...dbState.sessions],
    stations: dbState.stations.map((s) =>
      s.id === station.id
        ? { ...s, status: 'Waiting for approval', currentSessionId: id, updatedAt: now }
        : s,
    ),
  };
  enqueueSync(next, 'request_start', `${station.name} requested by ${session.customerName}`);
  await saveDatabase(next);
  return next;
}

export async function approveGameStart(
  dbState: LocalDatabase,
  actor: StoredUser,
  sessionId: string,
): Promise<LocalDatabase> {
  if (!canPower(actor, 'canApproveStart')) throw new Error('Missing start approval permission.');
  const now = Date.now();
  const target = dbState.sessions.find((s) => s.id === sessionId);
  if (!target || target.state !== 'waiting_approval') throw new Error('Request not found.');

  const next: LocalDatabase = {
    ...dbState,
    sessions: dbState.sessions.map((s) =>
      s.id === sessionId
        ? { ...s, state: 'active', approvedAt: now, approvedByName: actor.displayName, startTime: now }
        : s,
    ),
    stations: dbState.stations.map((st) =>
      st.id === target.stationId ? { ...st, status: 'Occupied', updatedAt: now } : st,
    ),
  };
  enqueueSync(next, 'approve_start', `${target.stationName} started by ${actor.displayName}`);
  await saveDatabase(next);
  return next;
}

export async function rejectGameStart(
  dbState: LocalDatabase,
  actor: StoredUser,
  sessionId: string,
): Promise<LocalDatabase> {
  if (!canPower(actor, 'canApproveStart')) throw new Error('Missing start approval permission.');
  const now = Date.now();
  const target = dbState.sessions.find((s) => s.id === sessionId);
  if (!target) throw new Error('Request not found.');

  const next: LocalDatabase = {
    ...dbState,
    sessions: dbState.sessions.map((s) =>
      s.id === sessionId ? { ...s, state: 'rejected', endTime: now } : s,
    ),
    stations: dbState.stations.map((st) =>
      st.id === target.stationId
        ? { ...st, status: 'Available', currentSessionId: null, updatedAt: now }
        : st,
    ),
  };
  enqueueSync(next, 'reject_start', `${target.stationName} start declined`);
  await saveDatabase(next);
  return next;
}

export async function requestCloseGame(
  dbState: LocalDatabase,
  sessionId: string,
): Promise<LocalDatabase> {
  const now = Date.now();
  const target = dbState.sessions.find((s) => s.id === sessionId);
  if (!target || target.state !== 'active') throw new Error('Active session not found.');

  const next: LocalDatabase = {
    ...dbState,
    sessions: dbState.sessions.map((s) =>
      s.id === sessionId ? { ...s, state: 'waiting_end_approval', endRequestedAt: now } : s,
    ),
    stations: dbState.stations.map((st) =>
      st.id === target.stationId
        ? { ...st, status: 'Waiting for close approval', updatedAt: now }
        : st,
    ),
  };
  enqueueSync(next, 'request_end', `${target.stationName} close requested`);
  await saveDatabase(next);
  return next;
}

export async function approveCloseGame(
  dbState: LocalDatabase,
  actor: StoredUser,
  sessionId: string,
): Promise<LocalDatabase> {
  if (!canPower(actor, 'canApproveEnd')) throw new Error('Missing close approval permission.');
  const now = Date.now();
  const target = dbState.sessions.find((s) => s.id === sessionId);
  if (!target || (target.state !== 'active' && target.state !== 'waiting_end_approval')) {
    throw new Error('Session cannot be closed.');
  }
  const effectiveEnd = target.endRequestedAt || now;
  const elapsedSeconds = target.startTime
    ? Math.max(0, Math.floor((effectiveEnd - target.startTime) / 1000))
    : 0;
  const finalBill = calculateBillFromSeconds(elapsedSeconds, target.hourlyRate, target.minimumCharge);

  const next: LocalDatabase = {
    ...dbState,
    sessions: dbState.sessions.map((s) =>
      s.id === sessionId
        ? {
            ...s,
            state: 'ended',
            endTime: effectiveEnd,
            endApprovedByName: actor.displayName,
            durationSeconds: elapsedSeconds,
            finalBill,
            outstandingBalance: round2(Math.max(0, finalBill - s.amountPaid)),
          }
        : s,
    ),
    stations: dbState.stations.map((st) =>
      st.id === target.stationId ? { ...st, status: 'Payment pending', updatedAt: now } : st,
    ),
  };
  enqueueSync(next, 'approve_end', `${target.stationName} closed ₹${finalBill.toFixed(2)}`);
  await saveDatabase(next);
  return next;
}

export async function resumeFromCloseRequest(
  dbState: LocalDatabase,
  actor: StoredUser,
  sessionId: string,
): Promise<LocalDatabase> {
  if (!canPower(actor, 'canApproveEnd')) throw new Error('Missing close approval permission.');
  const now = Date.now();
  const target = dbState.sessions.find((s) => s.id === sessionId);
  if (!target) throw new Error('Session not found.');

  const next: LocalDatabase = {
    ...dbState,
    sessions: dbState.sessions.map((s) =>
      s.id === sessionId ? { ...s, state: 'active', endRequestedAt: null } : s,
    ),
    stations: dbState.stations.map((st) =>
      st.id === target.stationId ? { ...st, status: 'Occupied', updatedAt: now } : st,
    ),
  };
  await saveDatabase(next);
  return next;
}

export async function startWalkin(
  dbState: LocalDatabase,
  actor: StoredUser,
  params: { stationId: string; playerMode?: PS5PlayerMode; customerName?: string },
): Promise<LocalDatabase> {
  if (!canPower(actor, 'canApproveStart')) throw new Error('Missing start permission.');
  const step1 = await requestGameStart(dbState, params);
  const createdId = step1.sessions[0]?.id;
  if (!createdId) return step1;
  return approveGameStart(step1, actor, createdId);
}

export async function recordPayment(
  dbState: LocalDatabase,
  actor: StoredUser | null,
  sessionId: string,
  method: 'Cash' | 'UPI',
  amount: number,
  note?: string,
): Promise<LocalDatabase> {
  if (method === 'Cash' && (!actor || !canPower(actor, 'canCollectCash'))) {
    throw new Error('Missing cash collection permission.');
  }
  const target = dbState.sessions.find((s) => s.id === sessionId);
  if (!target || target.state !== 'ended') throw new Error('Ended session not found.');
  const amt = round2(Math.max(0, Math.min(amount, target.outstandingBalance)));
  if (amt <= 0) throw new Error('Enter a valid payment amount.');
  const now = Date.now();
  const counters = { ...dbState.counters };

  const payment = {
    id: `PAY-${counters.paymentSeq++}`,
    receiptId: target.receiptId,
    sessionId: target.id,
    stationId: target.stationId,
    stationName: target.stationName,
    category: target.category,
    method,
    amount: amt,
    status: 'Paid' as const,
    collectedByName: actor ? actor.displayName : 'Customer UPI',
    recordedAt: now,
    note,
    source: 'app' as const,
  };

  const newPaid = round2(target.amountPaid + amt);
  const newOutstanding = round2(Math.max(0, target.finalBill - newPaid));
  const nextStatus = newOutstanding <= 0.01 ? ('Paid' as const) : ('Partially paid' as const);
  const nextMethod =
    target.paymentMethod === 'None' || target.paymentMethod === method ? method : ('Split' as const);

  const drawerTransactions = [...dbState.drawerTransactions];
  if (method === 'Cash') {
    drawerTransactions.push({
      id: `DRW-${counters.drawerSeq++}`,
      type: 'customer_cash',
      amount: amt,
      expectedBalanceAfter: 0,
      actorName: actor?.displayName || 'Desk',
      reason: `Cash bill ${target.receiptId} (${target.stationName})`,
      stationName: target.stationName,
      customerName: target.customerName,
      createdAt: now,
    });
  }
  recalculateDrawer(drawerTransactions);

  const next: LocalDatabase = {
    ...dbState,
    counters,
    payments: [payment, ...dbState.payments],
    drawerTransactions,
    sessions: dbState.sessions.map((s) =>
      s.id === sessionId
        ? {
            ...s,
            amountPaid: newPaid,
            outstandingBalance: newOutstanding,
            paymentMethod: nextMethod,
            paymentStatus: nextStatus,
          }
        : s,
    ),
    stations:
      newOutstanding <= 0.01
        ? dbState.stations.map((st) =>
            st.id === target.stationId
              ? { ...st, status: 'Available', currentSessionId: null, updatedAt: now }
              : st,
          )
        : dbState.stations,
  };
  enqueueSync(next, `pay_${method.toLowerCase()}`, `${target.receiptId} ${method} ₹${amt.toFixed(2)}`);
  await saveDatabase(next);
  return next;
}

export async function closeAsUnpaid(
  dbState: LocalDatabase,
  actor: StoredUser,
  sessionId: string,
  note: string,
): Promise<LocalDatabase> {
  if (!canPower(actor, 'canCloseUnpaid')) throw new Error('Missing unpaid close permission.');
  const target = dbState.sessions.find((s) => s.id === sessionId);
  if (!target) throw new Error('Session not found.');
  const now = Date.now();
  const next: LocalDatabase = {
    ...dbState,
    sessions: dbState.sessions.map((s) =>
      s.id === sessionId
        ? { ...s, paymentStatus: 'Unpaid', closedAsUnpaid: true, closedUnpaidNote: note.trim() }
        : s,
    ),
    stations: dbState.stations.map((st) =>
      st.id === target.stationId
        ? { ...st, status: 'Available', currentSessionId: null, updatedAt: now }
        : st,
    ),
  };
  enqueueSync(next, 'close_unpaid', `${target.receiptId} marked unpaid`);
  await saveDatabase(next);
  return next;
}

/* ---------- Cash Drawer & Offline Game ---------- */
export async function setOpeningDrawerBalance(
  dbState: LocalDatabase,
  actor: StoredUser,
  amount: number,
): Promise<LocalDatabase> {
  if (!isPrivileged(actor)) throw new Error('Only Dev/Owner can set the initial cash balance.');
  const val = round2(Math.max(0, amount));
  const txs = dbState.drawerTransactions.filter((t) => t.type !== 'opening_balance');
  const counters = { ...dbState.counters };
  txs.push({
    id: 'DRW-1001',
    type: 'opening_balance',
    amount: val,
    expectedBalanceAfter: val,
    actorName: actor.displayName,
    reason: `Initial cash balance set to ₹${val.toFixed(2)}`,
    createdAt: 1,
  });
  recalculateDrawer(txs);
  const next = { ...dbState, counters, drawerTransactions: txs };
  enqueueSync(next, 'opening_balance', `Initial balance ₹${val.toFixed(2)}`);
  await saveDatabase(next);
  return next;
}

export async function addOfflineCashGame(
  dbState: LocalDatabase,
  actor: StoredUser,
  params: {
    stationName: string;
    category: StationCategory;
    amount: number;
    customerName?: string;
    durationMinutes?: number;
    note?: string;
  },
): Promise<LocalDatabase> {
  if (!canPower(actor, 'canManageDrawer')) throw new Error('Missing cash drawer permission.');
  const amt = round2(params.amount);
  if (amt <= 0) throw new Error('Enter a valid cash amount.');
  const now = Date.now();
  const counters = { ...dbState.counters };
  const sesId = `OFF-${counters.sessionSeq++}`;
  const receiptId = `RB-${counters.receiptSeq++}`;
  const durSecs = Math.max(0, Math.round((params.durationMinutes || 0) * 60));

  const session = {
    id: sesId,
    receiptId,
    stationId: 'OFFLINE',
    stationName: params.stationName.trim() || 'Offline Table',
    category: params.category,
    subType: params.category === 'PS5' ? ('PS5' as const) : ('Pool' as const),
    customerName: params.customerName?.trim() || 'Offline Player',
    customerPhone: '',
    state: 'ended' as const,
    hourlyRate: 0,
    minimumCharge: 0,
    requestedAt: now,
    approvedAt: now,
    approvedByName: actor.displayName,
    startTime: now - durSecs * 1000,
    endTime: now,
    endApprovedByName: actor.displayName,
    durationSeconds: durSecs,
    finalBill: amt,
    amountPaid: amt,
    outstandingBalance: 0,
    paymentMethod: 'Cash' as const,
    paymentStatus: 'Paid' as const,
    closedAsUnpaid: false,
    source: 'offline' as const,
  };

  const txs = [
    ...dbState.drawerTransactions,
    {
      id: `DRW-${counters.drawerSeq++}`,
      type: 'offline_game' as const,
      amount: amt,
      expectedBalanceAfter: 0,
      actorName: actor.displayName,
      reason: params.note?.trim() || `Offline game: ${session.stationName}`,
      stationName: session.stationName,
      customerName: session.customerName,
      durationNote: params.durationMinutes ? `${params.durationMinutes} min` : undefined,
      createdAt: now,
    },
  ];
  recalculateDrawer(txs);

  const next: LocalDatabase = {
    ...dbState,
    counters,
    sessions: [session, ...dbState.sessions],
    drawerTransactions: txs,
  };
  enqueueSync(next, 'offline_game', `Offline ${session.stationName} ₹${amt.toFixed(2)}`);
  await saveDatabase(next);
  return next;
}

export async function addDrawerAdjustment(
  dbState: LocalDatabase,
  actor: StoredUser,
  type: 'owner_add' | 'expense_withdrawal',
  amount: number,
  reason: string,
): Promise<LocalDatabase> {
  if (!canPower(actor, 'canManageDrawer')) throw new Error('Missing cash drawer permission.');
  const amt = round2(Math.abs(amount));
  if (amt <= 0) throw new Error('Enter a valid amount.');
  const counters = { ...dbState.counters };
  const txs = [
    ...dbState.drawerTransactions,
    {
      id: `DRW-${counters.drawerSeq++}`,
      type,
      amount: type === 'expense_withdrawal' ? -amt : amt,
      expectedBalanceAfter: 0,
      actorName: actor.displayName,
      reason: reason.trim() || (type === 'owner_add' ? 'Cash added' : 'Cash withdrawal'),
      createdAt: Date.now(),
    },
  ];
  recalculateDrawer(txs);
  const next = { ...dbState, counters, drawerTransactions: txs };
  enqueueSync(next, type, `${type} ₹${amt.toFixed(2)}`);
  await saveDatabase(next);
  return next;
}

/* ---------- Stations (Add / Edit / Delete) ---------- */
export async function addStation(
  dbState: LocalDatabase,
  actor: StoredUser,
  params: {
    category: StationCategory;
    subType: TableSubType | 'PS5';
    name: string;
    hourlyRate: number;
    minimumCharge: number;
  },
): Promise<LocalDatabase> {
  if (!canPower(actor, 'canManageTables')) throw new Error('Missing table management permission.');
  const now = Date.now();
  const num = dbState.stations.filter((s) => s.category === params.category).length + 1;
  const prefix = params.category === 'PS5' ? 'PS5' : 'TBL';
  const id = `${prefix}-${String(Date.now()).slice(-4)}`;
  const qrToken = await randomHex(6);
  const next: LocalDatabase = {
    ...dbState,
    stations: [
      ...dbState.stations,
      {
        id,
        name: params.name.trim() || (params.category === 'PS5' ? `PS5 Station ${num}` : `${params.subType} Table ${num}`),
        number: num,
        category: params.category,
        subType: params.subType,
        hourlyRate: round2(params.hourlyRate),
        minimumCharge: round2(params.minimumCharge),
        ...(params.category === 'PS5'
          ? {
              ps5TwoPlayerHourlyRate: round2(params.hourlyRate),
              ps5TwoPlayerMinCharge: round2(params.minimumCharge),
              ps5FourPlayerHourlyRate: round2(params.hourlyRate + 80),
              ps5FourPlayerMinCharge: round2(params.minimumCharge + 20),
            }
          : {}),
        qrToken,
        status: 'Available',
        active: true,
        currentSessionId: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
  enqueueSync(next, 'add_station', `Added ${params.name}`);
  await saveDatabase(next);
  return next;
}

export async function updateStationLocal(
  dbState: LocalDatabase,
  actor: StoredUser,
  stationId: string,
  patch: {
    name?: string;
    hourlyRate?: number;
    minimumCharge?: number;
    ps5TwoPlayerHourlyRate?: number;
    ps5TwoPlayerMinCharge?: number;
    ps5FourPlayerHourlyRate?: number;
    ps5FourPlayerMinCharge?: number;
    status?: 'Available' | 'Out of service';
    active?: boolean;
  },
): Promise<LocalDatabase> {
  if (!canPower(actor, 'canManageTables')) throw new Error('Missing table management permission.');
  const st = dbState.stations.find((s) => s.id === stationId);
  if (!st) throw new Error('Station not found.');
  if (
    st.currentSessionId &&
    (patch.active === false || patch.status === 'Out of service')
  ) {
    throw new Error(`Finish the active session on ${st.name} before deactivating it.`);
  }
  const next: LocalDatabase = {
    ...dbState,
    stations: dbState.stations.map((s) => {
      if (s.id !== stationId) return s;
      const updated = { ...s, updatedAt: Date.now() };
      if (patch.name !== undefined && patch.name.trim()) updated.name = patch.name.trim();
      if (patch.hourlyRate !== undefined && patch.hourlyRate > 0) {
        updated.hourlyRate = round2(patch.hourlyRate);
      }
      if (patch.minimumCharge !== undefined && patch.minimumCharge >= 0) {
        updated.minimumCharge = round2(patch.minimumCharge);
      }
      if (s.category === 'PS5') {
        if (patch.ps5TwoPlayerHourlyRate !== undefined && patch.ps5TwoPlayerHourlyRate > 0) {
          updated.ps5TwoPlayerHourlyRate = round2(patch.ps5TwoPlayerHourlyRate);
          updated.hourlyRate = round2(patch.ps5TwoPlayerHourlyRate);
        }
        if (patch.ps5TwoPlayerMinCharge !== undefined && patch.ps5TwoPlayerMinCharge >= 0) {
          updated.ps5TwoPlayerMinCharge = round2(patch.ps5TwoPlayerMinCharge);
          updated.minimumCharge = round2(patch.ps5TwoPlayerMinCharge);
        }
        if (patch.ps5FourPlayerHourlyRate !== undefined && patch.ps5FourPlayerHourlyRate > 0) {
          updated.ps5FourPlayerHourlyRate = round2(patch.ps5FourPlayerHourlyRate);
        }
        if (patch.ps5FourPlayerMinCharge !== undefined && patch.ps5FourPlayerMinCharge >= 0) {
          updated.ps5FourPlayerMinCharge = round2(patch.ps5FourPlayerMinCharge);
        }
      }
      if (patch.status !== undefined && !s.currentSessionId) updated.status = patch.status;
      if (patch.active !== undefined) updated.active = patch.active;
      return updated;
    }),
  };
  enqueueSync(next, 'update_station', `Updated ${st.name}`);
  await saveDatabase(next);
  return next;
}

export async function deleteStationLocal(
  dbState: LocalDatabase,
  actor: StoredUser,
  stationId: string,
): Promise<LocalDatabase> {
  if (!isPrivileged(actor)) throw new Error('Only Dev or Owner can delete tables or PS5 stations.');
  const st = dbState.stations.find((s) => s.id === stationId);
  if (!st) throw new Error('Station not found.');
  if (st.currentSessionId) {
    throw new Error(`Cannot delete ${st.name} while a game or payment is pending.`);
  }
  const next: LocalDatabase = {
    ...dbState,
    stations: dbState.stations.filter((s) => s.id !== stationId),
  };
  enqueueSync(next, 'delete_station', `Deleted ${st.name}`);
  await saveDatabase(next);
  return next;
}

/* ---------- Staff Powers & Owner Approval Queue ---------- */
export async function createStaffAccount(
  dbState: LocalDatabase,
  actor: StoredUser,
  params: { username: string; displayName: string; password: string; permissions: StaffPermissions },
): Promise<LocalDatabase> {
  if (!canPower(actor, 'canManageStaff')) throw new Error('Missing staff management permission.');
  const uname = params.username.trim().toLowerCase();
  if (dbState.users.some((u) => u.username === uname)) throw new Error('Username already exists.');
  const salt = await randomHex(12);
  const passwordHash = await hashPassword(params.password, salt);
  const user: StoredUser = {
    id: `staff-${Date.now()}`,
    username: uname,
    displayName: params.displayName.trim(),
    role: 'staff',
    permissions: { ...DEFAULT_STAFF_PERMISSIONS, ...params.permissions },
    salt,
    passwordHash,
    active: true,
    createdAt: Date.now(),
    lastLoginAt: null,
  };
  const next = { ...dbState, users: [...dbState.users, user] };
  enqueueSync(next, 'create_staff', `Created staff @${uname}`);
  await saveDatabase(next);
  return next;
}

export async function updateStaffPermissions(
  dbState: LocalDatabase,
  actor: StoredUser,
  targetId: string,
  permissions: StaffPermissions,
): Promise<LocalDatabase> {
  if (!canPower(actor, 'canManageStaff')) throw new Error('Missing staff management permission.');
  const next = {
    ...dbState,
    users: dbState.users.map((u) =>
      u.id === targetId && u.role === 'staff' ? { ...u, permissions: { ...permissions } } : u,
    ),
  };
  await saveDatabase(next);
  return next;
}

export async function toggleUserActive(
  dbState: LocalDatabase,
  actor: StoredUser,
  targetId: string,
): Promise<LocalDatabase> {
  if (!isPrivileged(actor) && !canPower(actor, 'canManageStaff')) {
    throw new Error('Missing staff management permission.');
  }
  const target = dbState.users.find((u) => u.id === targetId);
  if (!target) throw new Error('Account not found.');
  if (target.id === actor.id) throw new Error('You cannot deactivate your own active account.');
  if (target.role === 'dev') throw new Error('The Dev account cannot be deactivated.');
  if (target.role === 'owner' && !isPrivileged(actor)) {
    throw new Error('Only Dev or Owner can modify an Owner account.');
  }
  const next: LocalDatabase = {
    ...dbState,
    users: dbState.users.map((u) =>
      u.id === targetId ? { ...u, active: !u.active } : u,
    ),
  };
  enqueueSync(next, 'toggle_user', `${target.active ? 'Deactivated' : 'Reactivated'} @${target.username}`);
  await saveDatabase(next);
  return next;
}

export async function deleteUserAccount(
  dbState: LocalDatabase,
  actor: StoredUser,
  targetId: string,
): Promise<LocalDatabase> {
  if (!isPrivileged(actor)) {
    throw new Error('Only Dev and Owner accounts can delete other accounts.');
  }
  const target = dbState.users.find((u) => u.id === targetId);
  if (!target) throw new Error('Account not found.');
  if (target.id === actor.id) throw new Error('You cannot delete the account you are signed into.');
  if (target.role === 'dev' && actor.role !== 'dev') {
    throw new Error('Only a Dev account can manage another Dev account.');
  }
  const next: LocalDatabase = {
    ...dbState,
    users: dbState.users.filter((u) => u.id !== targetId),
  };
  enqueueSync(next, 'delete_user', `Deleted ${target.role} account @${target.username}`);
  await saveDatabase(next);
  return next;
}

export async function requestOwnerAccount(
  dbState: LocalDatabase,
  actor: StoredUser,
  params: { username: string; displayName: string; password: string },
): Promise<LocalDatabase> {
  if (!isPrivileged(actor)) {
    throw new Error('Only Dev and Owner accounts can request a new Owner/Admin account.');
  }
  const uname = params.username.trim().toLowerCase();
  if (dbState.users.some((u) => u.username === uname)) throw new Error('Username already exists.');
  const salt = await randomHex(12);
  const passwordHash = await hashPassword(params.password, salt);
  const req = {
    id: `AREQ-${Date.now()}`,
    username: uname,
    displayName: params.displayName.trim(),
    salt,
    passwordHash,
    requestedByName: actor.displayName,
    requestedByRole: actor.role,
    status: 'pending' as const,
    createdAt: Date.now(),
  };
  const next = { ...dbState, accountRequests: [req, ...dbState.accountRequests] };
  enqueueSync(next, 'request_owner', `Requested owner @${uname}`);
  await saveDatabase(next);
  return next;
}

export async function reviewOwnerRequest(
  dbState: LocalDatabase,
  actor: StoredUser,
  reqId: string,
  approve: boolean,
): Promise<LocalDatabase> {
  if (!isPrivileged(actor)) {
    throw new Error('Only Dev and Owner accounts can approve new Owner/Admin accounts.');
  }
  const target = dbState.accountRequests.find((r) => r.id === reqId);
  if (!target || target.status !== 'pending') throw new Error('Request not found.');
  const now = Date.now();
  const users = approve
    ? [
        ...dbState.users,
        {
          id: `owner-${now}`,
          username: target.username,
          displayName: target.displayName,
          role: 'owner' as const,
          permissions: { ...FULL_PERMISSIONS },
          salt: target.salt,
          passwordHash: target.passwordHash,
          active: true,
          createdAt: now,
          lastLoginAt: null,
        },
      ]
    : dbState.users;

  const next: LocalDatabase = {
    ...dbState,
    users,
    accountRequests: dbState.accountRequests.map((r) =>
      r.id === reqId
        ? {
            ...r,
            status: approve ? 'approved' : 'rejected',
            reviewedByName: actor.displayName,
            reviewedAt: now,
          }
        : r,
    ),
  };
  enqueueSync(next, approve ? 'approve_owner' : 'reject_owner', `@${target.username}`);
  await saveDatabase(next);
  return next;
}

/* ---------- Cloud Sync Engine (Flushes when back online) ---------- */
export async function flushSyncQueueToCloud(dbState: LocalDatabase): Promise<{
  db: LocalDatabase;
  synced: boolean;
  message: string;
}> {
  if (dbState.syncQueue.length === 0) {
    return { db: dbState, synced: true, message: 'All local changes are up to date.' };
  }
  const uid = auth.currentUser?.uid;
  if (!uid) {
    return {
      db: dbState,
      synced: false,
      message: `${dbState.syncQueue.length} local change(s) saved on device. Connect owner Google account to sync to Firestore.`,
    };
  }
  try {
    const drawer = recalculateDrawer(dbState.drawerTransactions);
    const totalRevenue = round2(
      dbState.sessions
        .filter((s) => s.paymentStatus === 'Paid' || s.paymentStatus === 'Partially paid')
        .reduce((sum, s) => sum + s.amountPaid, 0),
    );
    await addDoc(collection(db, 'clubs/the-royal-break/backups'), {
      ownerUid: uid,
      clubName: dbState.settings.clubName.slice(0, 80),
      stationsCount: dbState.stations.length,
      sessionsCount: dbState.sessions.length,
      totalRevenue,
      expectedCashBalance: drawer.expectedCashBalance,
      note: `Mobile offline sync (${dbState.syncQueue.length} queued actions)`,
      createdAt: serverTimestamp(),
    });
    const next: LocalDatabase = {
      ...dbState,
      syncQueue: [],
      lastSyncedAt: Date.now(),
    };
    await saveDatabase(next);
    return { db: next, synced: true, message: 'Offline changes synced to cloud database.' };
  } catch (err) {
    return {
      db: dbState,
      synced: false,
      message: err instanceof Error ? err.message : 'Sync paused; local data remains safe on device.',
    };
  }
}

/* ---------- Two-Device Real-Time Sync Bridge (Expo Go <-> Web App via Firestore) ---------- */
export interface RemoteLiveRequest {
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

export interface RemoteLiveStation {
  id: string;
  clubId: string;
  stationId: string;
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
  currentSessionId?: string;
}

function safeFirestoreId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64);
}

export async function pushLiveStartRequest(
  dbState: LocalDatabase,
  sessionId: string,
): Promise<{ db: LocalDatabase; pushed: boolean; reason?: string }> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    return {
      db: dbState,
      pushed: false,
      reason: 'Saved locally on this phone. Connect a Google account in Console → Sync & Settings to sync live with the web app.',
    };
  }
  const ses = dbState.sessions.find((s) => s.id === sessionId);
  if (!ses) return { db: dbState, pushed: false };
  const docId = safeFirestoreId(`REQ-${Date.now()}-${ses.id}`);
  try {
    const payload: Record<string, unknown> = {
      clubId: CLUB_ID,
      ownerUid: uid,
      localSessionId: safeFirestoreId(ses.id),
      stationId: safeFirestoreId(ses.stationId),
      stationName: ses.stationName.slice(0, 80),
      category: ses.category,
      customerName: (ses.customerName || 'Guest Player').slice(0, 60),
      state: 'waiting_approval',
      syncStatus: 'pending_start',
      hourlyRate: ses.hourlyRate,
      minimumCharge: ses.minimumCharge,
      paymentStatus: ses.paymentStatus,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (ses.category === 'PS5' && ses.playerMode) {
      payload.playerMode = ses.playerMode;
    }
    await setDoc(doc(db, `clubs/${CLUB_ID}/liveRequests/${docId}`), payload);
    const next: LocalDatabase = {
      ...dbState,
      sessions: dbState.sessions.map((s) =>
        s.id === sessionId ? { ...s, remoteRequestId: docId } : s,
      ),
    };
    await saveDatabase(next);
    return { db: next, pushed: true };
  } catch (err) {
    return {
      db: dbState,
      pushed: false,
      reason: err instanceof Error ? err.message : 'Saved locally; live sync will retry when online.',
    };
  }
}

export async function pushLiveEndRequest(
  dbState: LocalDatabase,
  sessionId: string,
): Promise<{ pushed: boolean; reason?: string }> {
  const uid = auth.currentUser?.uid;
  const ses = dbState.sessions.find((s) => s.id === sessionId);
  if (!uid || !ses?.remoteRequestId || !ses?.serverSessionId) {
    return { pushed: false };
  }
  try {
    await updateDoc(doc(db, `clubs/${CLUB_ID}/liveRequests/${ses.remoteRequestId}`), {
      state: 'waiting_end_approval',
      syncStatus: 'pending_end',
      endRequestedAtMs: ses.endRequestedAt || Date.now(),
      updatedAt: serverTimestamp(),
    });
    return { pushed: true };
  } catch (err) {
    return {
      pushed: false,
      reason: err instanceof Error ? err.message : 'Could not sync close request yet.',
    };
  }
}

export function subscribeLiveRequests(
  onData: (items: RemoteLiveRequest[]) => void,
): () => void {
  if (!auth.currentUser?.uid) return () => {};
  const q = query(
    collection(db, `clubs/${CLUB_ID}/liveRequests`),
    where('clubId', '==', CLUB_ID),
    limit(25),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<RemoteLiveRequest, 'id'>),
        })),
      );
    },
    () => {
      // keep app running locally if listener hits offline/permission state
    },
  );
}

export function subscribeLiveStations(
  onData: (items: RemoteLiveStation[]) => void,
): () => void {
  if (!auth.currentUser?.uid) return () => {};
  const q = query(
    collection(db, `clubs/${CLUB_ID}/liveStations`),
    where('clubId', '==', CLUB_ID),
    limit(40),
  );
  return onSnapshot(
    q,
    (snap) => {
      onData(
        snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<RemoteLiveStation, 'id'>),
        })),
      );
    },
    () => {
      // keep local stations if offline
    },
  );
}

export function mergeRemoteRequestsIntoDb(
  dbState: LocalDatabase,
  remoteRequests: RemoteLiveRequest[],
): LocalDatabase {
  if (remoteRequests.length === 0) return dbState;
  let changed = false;
  const byLocalId = new Map<string, RemoteLiveRequest>();
  const byRemoteId = new Map<string, RemoteLiveRequest>();
  for (const r of remoteRequests) {
    byLocalId.set(r.localSessionId, r);
    byRemoteId.set(r.id, r);
  }

  const nextSessions = dbState.sessions.map((s) => {
    const r = (s.remoteRequestId && byRemoteId.get(s.remoteRequestId)) || byLocalId.get(s.id);
    if (!r) return s;
    const nextState = r.state;
    const nextReceipt = r.receiptId || s.receiptId;
    const nextServerId = r.serverSessionId || s.serverSessionId;
    const nextStart = typeof r.startTimeMs === 'number' ? r.startTimeMs : s.startTime;
    const nextEndReq = typeof r.endRequestedAtMs === 'number' ? r.endRequestedAtMs : s.endRequestedAt;
    const nextEnd = typeof r.endTimeMs === 'number' ? r.endTimeMs : s.endTime;
    const nextDur = typeof r.durationSeconds === 'number' ? r.durationSeconds : s.durationSeconds;
    const nextBill = typeof r.finalBill === 'number' ? r.finalBill : s.finalBill;
    const nextPaid = typeof r.amountPaid === 'number' ? r.amountPaid : s.amountPaid;
    const nextOut = typeof r.outstandingBalance === 'number' ? r.outstandingBalance : s.outstandingBalance;
    const nextPayStatus = r.paymentStatus || s.paymentStatus;
    const nextApprovedBy = r.approvedByName || s.approvedByName;

    if (
      s.state === nextState &&
      s.receiptId === nextReceipt &&
      s.serverSessionId === nextServerId &&
      s.startTime === nextStart &&
      s.endRequestedAt === nextEndReq &&
      s.endTime === nextEnd &&
      s.durationSeconds === nextDur &&
      s.finalBill === nextBill &&
      s.amountPaid === nextPaid &&
      s.outstandingBalance === nextOut &&
      s.paymentStatus === nextPayStatus &&
      s.approvedByName === nextApprovedBy &&
      s.remoteRequestId === r.id
    ) {
      return s;
    }
    changed = true;
    return {
      ...s,
      remoteRequestId: r.id,
      serverSessionId: nextServerId,
      receiptId: nextReceipt,
      state: nextState,
      startTime: nextStart,
      endRequestedAt: nextEndReq,
      endTime: nextEnd,
      durationSeconds: nextDur,
      finalBill: nextBill,
      amountPaid: nextPaid,
      outstandingBalance: nextOut,
      paymentStatus: nextPayStatus,
      approvedByName: nextApprovedBy,
    };
  });

  if (!changed) return dbState;
  const next = { ...dbState, sessions: nextSessions };
  saveDatabase(next).catch(() => {});
  return next;
}

export function mergeRemoteStationsIntoDb(
  dbState: LocalDatabase,
  remoteStations: RemoteLiveStation[],
): LocalDatabase {
  if (remoteStations.length === 0) return dbState;
  let changed = false;
  const existingById = new Map(dbState.stations.map((s) => [s.id, s]));
  const merged = remoteStations.map((rs) => {
    const prev = existingById.get(rs.stationId);
    const localSessionMatch = dbState.sessions.find(
      (ses) =>
        ses.stationId === rs.stationId &&
        ses.state !== 'rejected' &&
        (ses.state !== 'ended' || ses.outstandingBalance > 0.01),
    );
    const nextCurrentSessionId = localSessionMatch
      ? localSessionMatch.id
      : rs.currentSessionId || null;
    if (
      prev &&
      prev.name === rs.name &&
      prev.status === rs.status &&
      prev.active === rs.active &&
      prev.hourlyRate === rs.hourlyRate &&
      prev.minimumCharge === rs.minimumCharge &&
      prev.ps5TwoPlayerHourlyRate === rs.ps5TwoPlayerHourlyRate &&
      prev.ps5FourPlayerHourlyRate === rs.ps5FourPlayerHourlyRate &&
      prev.currentSessionId === nextCurrentSessionId
    ) {
      return prev;
    }
    changed = true;
    return {
      id: rs.stationId,
      name: rs.name,
      number: rs.number,
      category: rs.category,
      subType: rs.subType,
      hourlyRate: rs.hourlyRate,
      minimumCharge: rs.minimumCharge,
      ...(rs.ps5TwoPlayerHourlyRate !== undefined ? { ps5TwoPlayerHourlyRate: rs.ps5TwoPlayerHourlyRate } : {}),
      ...(rs.ps5TwoPlayerMinCharge !== undefined ? { ps5TwoPlayerMinCharge: rs.ps5TwoPlayerMinCharge } : {}),
      ...(rs.ps5FourPlayerHourlyRate !== undefined ? { ps5FourPlayerHourlyRate: rs.ps5FourPlayerHourlyRate } : {}),
      ...(rs.ps5FourPlayerMinCharge !== undefined ? { ps5FourPlayerMinCharge: rs.ps5FourPlayerMinCharge } : {}),
      qrToken: prev?.qrToken || `qr-${rs.stationId.toLowerCase()}`,
      status: rs.status,
      active: rs.active,
      currentSessionId: nextCurrentSessionId,
      createdAt: prev?.createdAt || Date.now(),
      updatedAt: Date.now(),
    };
  });

  if (!changed) return dbState;
  const next = { ...dbState, stations: merged };
  saveDatabase(next).catch(() => {});
  return next;
}

