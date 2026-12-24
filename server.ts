import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';
import { z } from 'zod';
import {
  calculateBillFromSeconds,
  getStationRateForMode,
  round2,
} from './src/lib/billing.ts';
import {
  DEFAULT_STAFF_PERMISSIONS,
  FULL_PERMISSIONS,
  type AccountApprovalRequest,
  type ActivityLog,
  type AuthUser,
  type CashDrawerTransaction,
  type DrawerSummary,
  type FinancialReport,
  type GameSession,
  type OwnerAlert,
  type PS5PlayerMode,
  type PaymentMethod,
  type PaymentRecord,
  type PaymentStatus,
  type PublicStationView,
  type StaffAccountPublic,
  type StaffPermissions,
  type Station,
  type StationCategory,
  type StationStatus,
  type TableSubType,
  type UserRole,
} from './src/types.ts';

dotenv.config();

// --- Security & Configuration ---
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.resolve(DATA_DIR, 'royal_break_store.json');
const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');
const OWNER_PASSWORD_ENV = (process.env.OWNER_PASSWORD || '').trim();
const RAZORPAY_KEY_ID = (process.env.RAZORPAY_KEY_ID || '').trim();
const RAZORPAY_KEY_SECRET = (process.env.RAZORPAY_KEY_SECRET || '').trim();
const GATEWAY_MODE: 'live' | 'sandbox' =
  RAZORPAY_KEY_ID && RAZORPAY_KEY_SECRET ? 'live' : 'sandbox';
const SANDBOX_HMAC_SECRET = crypto.randomBytes(32).toString('hex');

const TOKEN_TTL_MS = 1000 * 60 * 60 * 12;

interface StoredUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  permissions: StaffPermissions;
  email?: string;
  passwordSalt: string;
  passwordHash: string;
  active: boolean;
  createdAt: number;
  lastLoginAt: number | null;
  approvedByName?: string;
}

interface StoredAccountRequest extends AccountApprovalRequest {
  passwordSalt: string;
  passwordHash: string;
}

interface PendingUpiOrder {
  orderId: string;
  sessionId: string;
  amount: number;
  amountPaise: number;
  mode: 'live' | 'sandbox';
  createdAt: number;
  consumed: boolean;
}

interface ClubSettings {
  clubName: string;
  upiVpa: string;
  address: string;
  phone: string;
}

interface ClubStore {
  version: number;
  settings: ClubSettings;
  users: StoredUser[];
  accountRequests: StoredAccountRequest[];
  stations: Station[];
  sessions: GameSession[];
  payments: PaymentRecord[];
  drawerTransactions: CashDrawerTransaction[];
  activityLogs: ActivityLog[];
  ownerAlerts: OwnerAlert[];
  pendingUpiOrders: PendingUpiOrder[];
  counters: {
    receipt: number;
    session: number;
    offline: number;
  };
}

// --- Password Hashing ---
function hashPassword(password: string, saltHex?: string): { salt: string; hash: string } {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

// --- Bearer Tokens ---
interface TokenPayload {
  uid: string;
  username: string;
  displayName: string;
  role: UserRole;
  exp: number;
}

function signToken(user: Pick<StoredUser, 'id' | 'username' | 'displayName' | 'role'>): string {
  const payload: TokenPayload = {
    uid: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string): TokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [encoded, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', SESSION_SECRET)
      .update(encoded)
      .digest('base64url');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as TokenPayload;
    if (!payload.exp || Date.now() > payload.exp) return null;
    return payload;
  } catch {
    return null;
  }
}

function genId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

function genQrToken(): string {
  return crypto.randomBytes(10).toString('hex');
}

function normalizePermissions(
  role: UserRole,
  incoming?: Partial<StaffPermissions>,
): StaffPermissions {
  if (role === 'dev' || role === 'owner') {
    return { ...FULL_PERMISSIONS };
  }
  return {
    ...DEFAULT_STAFF_PERMISSIONS,
    ...(incoming || {}),
  };
}

// --- Seed Initial Store ---
function createInitialStore(): ClubStore {
  const now = Date.now();
  const stations: Station[] = [
    {
      id: 'TBL-P01',
      name: 'Pool Table 1',
      number: 1,
      category: 'Table',
      subType: 'Pool',
      hourlyRate: 100,
      minimumCharge: 30,
      qrToken: 'rb-pool-1-a8f29c',
      status: 'Available',
      active: true,
      currentSessionId: null,
      imageKey: 'pool',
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
      qrToken: 'rb-pool-2-d41b7e',
      status: 'Available',
      active: true,
      currentSessionId: null,
      imageKey: 'pool',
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
      qrToken: 'rb-regent-1-c73e2a',
      status: 'Available',
      active: true,
      currentSessionId: null,
      imageKey: 'snooker',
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
      qrToken: 'rb-royal-1-f92d4b',
      status: 'Available',
      active: true,
      currentSessionId: null,
      imageKey: 'snooker',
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
      qrToken: 'rb-ps5-1-b64e8d',
      status: 'Available',
      active: true,
      currentSessionId: null,
      imageKey: 'ps5',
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
      qrToken: 'rb-ps5-2-e15a3f',
      status: 'Out of service',
      active: true,
      currentSessionId: null,
      imageKey: 'ps5',
      createdAt: now,
      updatedAt: now,
    },
  ];

  const drawerTransactions: CashDrawerTransaction[] = [
    {
      id: 'DRW-1001',
      type: 'opening_balance',
      amount: 0,
      expectedBalanceAfter: 0,
      actorUserId: 'system-seed',
      actorName: 'Club Setup',
      actorRole: 'dev',
      reason: 'Initial opening cash balance (₹0.00)',
      createdAt: now,
    },
  ];

  return {
    version: 2,
    settings: {
      clubName: 'The Royal Break',
      upiVpa: 'theroyalbreak@upi',
      address: 'Main Lounge Floor, Snooker & Gaming Club',
      phone: '+91 98000 00000',
    },
    users: [],
    accountRequests: [],
    stations,
    sessions: [],
    payments: [],
    drawerTransactions,
    activityLogs: [
      {
        id: 'LOG-1001',
        actorUserId: 'system-seed',
        actorName: 'System',
        actorRole: 'system',
        action: 'Club Initialized',
        details: 'Loaded 4 tables (Pool 1, Pool 2, Regent 1, Royal 1) and 2 PS5 stations.',
        createdAt: now,
      },
    ],
    ownerAlerts: [],
    pendingUpiOrders: [],
    counters: {
      receipt: 1000,
      session: 1000,
      offline: 1000,
    },
  };
}

function recalculateDrawerRunningBalances(txs: CashDrawerTransaction[]): void {
  // Sort ascending chronologically to recompute expectedBalanceAfter cleanly
  const asc = [...txs].sort((a, b) => a.createdAt - b.createdAt);
  let running = 0;
  for (const tx of asc) {
    if (tx.type === 'opening_balance') running += tx.amount;
    else if (tx.type === 'customer_cash') running += tx.amount;
    else if (tx.type === 'offline_game') running += tx.amount;
    else if (tx.type === 'owner_add') running += tx.amount;
    else if (tx.type === 'expense_withdrawal') running -= Math.abs(tx.amount);
    else if (tx.type === 'cash_refund') running -= Math.abs(tx.amount);
    running = round2(running);
    tx.expectedBalanceAfter = running;
    if (tx.type === 'reconciliation' && typeof tx.actualCounted === 'number') {
      tx.discrepancy = round2(tx.actualCounted - running);
    }
  }
}

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function saveStore(data: ClubStore): void {
  ensureDataDir();
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, STORE_PATH);
}

function migrateStore(parsed: ClubStore): boolean {
  let dirty = false;

  if (!Array.isArray(parsed.accountRequests)) {
    parsed.accountRequests = [];
    dirty = true;
  }
  if (!parsed.counters) {
    parsed.counters = { receipt: 1000, session: 1000, offline: 1000 };
    dirty = true;
  }
  if (typeof parsed.counters.offline !== 'number') {
    parsed.counters.offline = 1000;
    dirty = true;
  }

  // Migrate existing main admin account ("owner-main" or username "dev") to role 'dev'
  for (const u of parsed.users) {
    if ((u.id === 'owner-main' || u.username.toLowerCase() === 'dev') && u.role !== 'dev') {
      u.role = 'dev';
      dirty = true;
    }
    const nextPerms = normalizePermissions(u.role, u.permissions);
    if (!u.permissions || Object.keys(u.permissions).length !== Object.keys(nextPerms).length) {
      u.permissions = nextPerms;
      dirty = true;
    }
  }

  // Reset unmodified seeded opening balance DRW-1001 from 2000 to 0 as requested
  const seedOpening = parsed.drawerTransactions.find(
    (t) => t.id === 'DRW-1001' && t.actorUserId === 'system-seed' && t.type === 'opening_balance',
  );
  if (seedOpening && seedOpening.amount === 2000) {
    seedOpening.amount = 0;
    seedOpening.reason = 'Initial opening cash balance (₹0.00)';
    recalculateDrawerRunningBalances(parsed.drawerTransactions);
    dirty = true;
  }

  if (parsed.version < 2) {
    parsed.version = 2;
    dirty = true;
  }

  return dirty;
}

function loadStore(): ClubStore {
  ensureDataDir();
  if (fs.existsSync(STORE_PATH)) {
    try {
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      const parsed = JSON.parse(raw) as ClubStore;
      if (parsed && Array.isArray(parsed.stations) && Array.isArray(parsed.sessions)) {
        const migrated = migrateStore(parsed);
        if (migrated) saveStore(parsed);
        return parsed;
      }
    } catch (err) {
      console.error('Failed to read store file, creating fresh store:', err);
    }
  }
  const initial = createInitialStore();
  saveStore(initial);
  return initial;
}

const store = loadStore();

function nextSessionId(): string {
  store.counters.session += 1;
  return `SES-${store.counters.session}`;
}

function nextReceiptId(): string {
  store.counters.receipt += 1;
  return `RB-${new Date().getFullYear()}-${store.counters.receipt}`;
}

function nextOfflineId(): string {
  store.counters.offline += 1;
  return `OFF-${store.counters.offline}`;
}

function logActivity(entry: Omit<ActivityLog, 'id' | 'createdAt'>): void {
  store.activityLogs.unshift({
    id: genId('LOG'),
    createdAt: Date.now(),
    ...entry,
  });
  if (store.activityLogs.length > 500) {
    store.activityLogs.length = 500;
  }
}

function addOwnerAlert(entry: Omit<OwnerAlert, 'id' | 'createdAt' | 'acknowledged'>): void {
  store.ownerAlerts.unshift({
    id: genId('ALT'),
    createdAt: Date.now(),
    acknowledged: false,
    ...entry,
  });
  if (store.ownerAlerts.length > 100) {
    store.ownerAlerts.length = 100;
  }
}

function getExpectedCashBalance(): number {
  let opening = 0;
  let customerCash = 0;
  let offlineGameCash = 0;
  let cashAdded = 0;
  let cashWithdrawals = 0;
  let cashRefunds = 0;
  for (const tx of store.drawerTransactions) {
    if (tx.type === 'opening_balance') opening += tx.amount;
    else if (tx.type === 'customer_cash') customerCash += tx.amount;
    else if (tx.type === 'offline_game') offlineGameCash += tx.amount;
    else if (tx.type === 'owner_add') cashAdded += tx.amount;
    else if (tx.type === 'expense_withdrawal') cashWithdrawals += Math.abs(tx.amount);
    else if (tx.type === 'cash_refund') cashRefunds += Math.abs(tx.amount);
  }
  return round2(opening + customerCash + offlineGameCash + cashAdded - cashWithdrawals - cashRefunds);
}

function buildDrawerSummary(): DrawerSummary {
  recalculateDrawerRunningBalances(store.drawerTransactions);
  let openingBalance = 0;
  let customerCashCollected = 0;
  let offlineGameCash = 0;
  let cashAdded = 0;
  let cashWithdrawals = 0;
  let cashRefunds = 0;
  let lastActualCashBalance: number | null = null;
  let lastDiscrepancy: number | null = null;
  let lastReconciledAt: number | null = null;

  const sorted = [...store.drawerTransactions].sort((a, b) => b.createdAt - a.createdAt);
  for (const tx of sorted) {
    if (tx.type === 'opening_balance') openingBalance += tx.amount;
    else if (tx.type === 'customer_cash') customerCashCollected += tx.amount;
    else if (tx.type === 'offline_game') offlineGameCash += tx.amount;
    else if (tx.type === 'owner_add') cashAdded += tx.amount;
    else if (tx.type === 'expense_withdrawal') cashWithdrawals += Math.abs(tx.amount);
    else if (tx.type === 'cash_refund') cashRefunds += Math.abs(tx.amount);
    else if (tx.type === 'reconciliation' && lastReconciledAt === null) {
      lastActualCashBalance = tx.actualCounted ?? null;
      lastDiscrepancy = tx.discrepancy ?? null;
      lastReconciledAt = tx.createdAt;
    }
  }

  return {
    openingBalance: round2(openingBalance),
    customerCashCollected: round2(customerCashCollected),
    offlineGameCash: round2(offlineGameCash),
    cashAdded: round2(cashAdded),
    cashWithdrawals: round2(cashWithdrawals),
    cashRefunds: round2(cashRefunds),
    expectedCashBalance: round2(
      openingBalance + customerCashCollected + offlineGameCash + cashAdded - cashWithdrawals - cashRefunds,
    ),
    lastActualCashBalance,
    lastDiscrepancy,
    lastReconciledAt,
    transactions: sorted,
  };
}

function toPublicStation(st: Station): PublicStationView {
  return {
    id: st.id,
    name: st.name,
    number: st.number,
    category: st.category,
    subType: st.subType,
    hourlyRate: st.hourlyRate,
    minimumCharge: st.minimumCharge,
    ps5TwoPlayerHourlyRate: st.ps5TwoPlayerHourlyRate,
    ps5TwoPlayerMinCharge: st.ps5TwoPlayerMinCharge,
    ps5FourPlayerHourlyRate: st.ps5FourPlayerHourlyRate,
    ps5FourPlayerMinCharge: st.ps5FourPlayerMinCharge,
    status: st.status,
    active: st.active,
    currentSessionId: st.currentSessionId,
    imageKey: st.imageKey,
  };
}

function toPublicUser(u: StoredUser): StaffAccountPublic {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    role: u.role,
    permissions: normalizePermissions(u.role, u.permissions),
    active: u.active,
    createdAt: u.createdAt,
    lastLoginAt: u.lastLoginAt,
    approvedByName: u.approvedByName,
  };
}

function toPublicRequest(r: StoredAccountRequest): AccountApprovalRequest {
  return {
    id: r.id,
    username: r.username,
    displayName: r.displayName,
    requestedRole: r.requestedRole,
    requestedByUserId: r.requestedByUserId,
    requestedByName: r.requestedByName,
    requestedByRole: r.requestedByRole,
    status: r.status,
    reviewedByName: r.reviewedByName,
    reviewedAt: r.reviewedAt,
    reviewNote: r.reviewNote,
    createdAt: r.createdAt,
  };
}

function hasPrivilegedAccount(): boolean {
  return store.users.some((u) => (u.role === 'dev' || u.role === 'owner') && u.active);
}

function isDevOrOwner(role: UserRole): boolean {
  return role === 'dev' || role === 'owner';
}

function userHasPower(user: AuthUser, power: keyof StaffPermissions): boolean {
  if (isDevOrOwner(user.role)) return true;
  return Boolean(user.permissions?.[power]);
}

function getEffectivePaymentSummary(session: GameSession): {
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  amountPaid: number;
  refundedAmount: number;
  outstandingBalance: number;
} {
  const sessionPayments = store.payments.filter((p) => p.sessionId === session.id);
  let grossPaid = 0;
  let refunded = 0;
  let hasCash = false;
  let hasUpi = false;

  for (const p of sessionPayments) {
    grossPaid += p.amount;
    if (p.method === 'Cash') hasCash = true;
    if (p.method === 'UPI') hasUpi = true;
    if (p.status === 'Refunded') refunded += p.amount;
  }

  grossPaid = round2(grossPaid);
  refunded = round2(refunded);
  const netPaid = round2(Math.max(0, grossPaid - refunded));
  const outstanding = round2(Math.max(0, session.finalBill - netPaid));

  let paymentMethod: PaymentMethod = 'None';
  if (hasCash && hasUpi) paymentMethod = 'Split';
  else if (hasUpi) paymentMethod = 'UPI';
  else if (hasCash) paymentMethod = 'Cash';

  let paymentStatus: PaymentStatus = 'Pending';
  if (refunded > 0 && netPaid <= 0 && grossPaid >= session.finalBill && session.finalBill > 0) {
    paymentStatus = 'Refunded';
  } else if (session.finalBill > 0 && netPaid >= session.finalBill - 0.01) {
    paymentStatus = 'Paid';
  } else if (netPaid > 0 && netPaid < session.finalBill - 0.01) {
    paymentStatus = 'Partially paid';
  } else if (session.closedAsUnpaid) {
    paymentStatus = 'Unpaid';
  } else {
    paymentStatus = 'Pending';
  }

  return { paymentStatus, paymentMethod, amountPaid: netPaid, refundedAmount: refunded, outstandingBalance: outstanding };
}

function recalculateSessionBillLive(session: GameSession, nowMs: number): GameSession {
  if ((session.state === 'active' || session.state === 'waiting_end_approval') && session.startTime !== null) {
    const endRef = session.state === 'waiting_end_approval' ? session.endRequestedAt || nowMs : nowMs;
    const secs = Math.max(0, Math.floor((endRef - session.startTime) / 1000));
    const est = calculateBillFromSeconds(secs, session.hourlyRate, session.minimumCharge);
    return {
      ...session,
      durationSeconds: secs,
      calculatedBill: est,
      finalBill: est,
      outstandingBalance: round2(Math.max(0, est - session.amountPaid)),
    };
  }
  return session;
}

function buildFinancialReport(fromTs: number, toTs: number, rangeLabel: string): FinancialReport {
  const inRangePayments = store.payments.filter(
    (p) => p.recordedAt >= fromTs && p.recordedAt <= toTs,
  );
  const inRangeSessions = store.sessions.filter((s) => {
    const ts = s.endTime || s.startTime || s.requestedAt;
    return ts >= fromTs && ts <= toTs;
  });

  let totalCashCollections = 0;
  let totalUpiCollections = 0;
  let totalRefunds = 0;
  const staffMap = new Map<
    string,
    { userId: string; staffName: string; cashCollected: number; upiVerified: number; total: number; count: number }
  >();
  const dailyMap = new Map<string, { date: string; cash: number; upi: number; total: number }>();
  const refunds: PaymentRecord[] = [];

  for (const p of inRangePayments) {
    const dayKey = new Date(p.recordedAt).toLocaleDateString('en-CA');
    const dayEntry = dailyMap.get(dayKey) || { date: dayKey, cash: 0, upi: 0, total: 0 };
    if (p.method === 'Cash') {
      totalCashCollections += p.amount;
      dayEntry.cash += p.amount;
    } else {
      totalUpiCollections += p.amount;
      dayEntry.upi += p.amount;
    }
    dayEntry.total += p.amount;
    dailyMap.set(dayKey, dayEntry);

    if (p.status === 'Refunded') {
      totalRefunds += p.amount;
      refunds.push(p);
    }

    const actorKey = p.collectedByUserId || p.collectedByName || 'gateway';
    const existingStaff = staffMap.get(actorKey) || {
      userId: actorKey,
      staffName: p.collectedByName || 'UPI Gateway',
      cashCollected: 0,
      upiVerified: 0,
      total: 0,
      count: 0,
    };
    if (p.method === 'Cash') existingStaff.cashCollected += p.amount;
    else existingStaff.upiVerified += p.amount;
    existingStaff.total += p.amount;
    existingStaff.count += 1;
    staffMap.set(actorKey, existingStaff);
  }

  let outstandingUnpaidBills = 0;
  let unpaidSessionCount = 0;
  let completedGamesCount = 0;
  const revenueByCategory = { Table: 0, PS5: 0 };
  const stationMap = new Map<
    string,
    {
      stationId: string;
      stationName: string;
      category: StationCategory;
      sessions: number;
      collected: number;
      outstanding: number;
    }
  >();

  for (const st of store.stations) {
    stationMap.set(st.id, {
      stationId: st.id,
      stationName: st.name,
      category: st.category,
      sessions: 0,
      collected: 0,
      outstanding: 0,
    });
  }

  for (const s of inRangeSessions) {
    if (s.state === 'ended') {
      completedGamesCount += 1;
      const entry = stationMap.get(s.stationId) || {
        stationId: s.stationId,
        stationName: s.stationName,
        category: s.category,
        sessions: 0,
        collected: 0,
        outstanding: 0,
      };
      entry.sessions += 1;
      entry.collected = round2(entry.collected + s.amountPaid);
      if (s.outstandingBalance > 0.01) {
        entry.outstanding = round2(entry.outstanding + s.outstandingBalance);
        outstandingUnpaidBills += s.outstandingBalance;
        unpaidSessionCount += 1;
      }
      stationMap.set(s.stationId, entry);
      revenueByCategory[s.category] = round2(revenueByCategory[s.category] + s.amountPaid);
    }
  }

  const activeGamesCount = store.sessions.filter(
    (s) => s.state === 'active' || s.state === 'waiting_end_approval',
  ).length;
  const waitingRequestsCount = store.sessions.filter(
    (s) => s.state === 'waiting_approval' || s.state === 'waiting_end_approval',
  ).length;
  const totalCollectedRevenue = round2(totalCashCollections + totalUpiCollections);
  const cashDrawerDiscrepancies = store.drawerTransactions.filter(
    (t) =>
      t.type === 'reconciliation' &&
      t.createdAt >= fromTs &&
      t.createdAt <= toTs &&
      Math.abs(t.discrepancy || 0) > 0.001,
  );

  return {
    rangeLabel,
    fromTs,
    toTs,
    totalCollectedRevenue,
    totalCashCollections: round2(totalCashCollections),
    totalUpiCollections: round2(totalUpiCollections),
    totalRefunds: round2(totalRefunds),
    netCollectedRevenue: round2(totalCollectedRevenue - totalRefunds),
    outstandingUnpaidBills: round2(outstandingUnpaidBills),
    unpaidSessionCount,
    completedGamesCount,
    activeGamesCount,
    waitingRequestsCount,
    revenueByCategory,
    revenueByStation: Array.from(stationMap.values()),
    staffCollections: Array.from(staffMap.values()).map((sc) => ({
      ...sc,
      cashCollected: round2(sc.cashCollected),
      upiVerified: round2(sc.upiVerified),
      total: round2(sc.total),
    })),
    dailyTrend: Array.from(dailyMap.values())
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({
        ...d,
        cash: round2(d.cash),
        upi: round2(d.upi),
        total: round2(d.total),
      })),
    refunds: refunds.sort((a, b) => (b.refundedAt || b.recordedAt) - (a.refundedAt || a.recordedAt)),
    cashDrawerDiscrepancies: cashDrawerDiscrepancies.sort((a, b) => b.createdAt - a.createdAt),
  };
}

// --- Express App & HTTP + WebSocket Server ---
const app = express();
app.use(express.json({ limit: '1mb' }));

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });
server.on('upgrade', (request, socket, head) => {
  const pathname = request.url ? request.url.split('?')[0] : '';
  if (pathname !== '/ws') {
    return;
  }
  wss.handleUpgrade(request, socket, head, (ws) => {
    wss.emit('connection', ws, request);
  });
});

interface TaggedSocket extends WebSocket {
  role?: UserRole | 'customer';
  userId?: string;
}

function broadcastEvent(
  eventType: string,
  payload: Record<string, unknown>,
  audience: 'all' | 'staff_and_owner' | 'owner' = 'all',
): void {
  const message = JSON.stringify({ type: eventType, serverTime: Date.now(), ...payload });
  wss.clients.forEach((client) => {
    const ws = client as TaggedSocket;
    if (ws.readyState !== WebSocket.OPEN) return;
    if (audience === 'owner' && ws.role !== 'owner' && ws.role !== 'dev') return;
    if (
      audience === 'staff_and_owner' &&
      ws.role !== 'owner' &&
      ws.role !== 'dev' &&
      ws.role !== 'staff'
    ) {
      return;
    }
    ws.send(message);
  });
}

function broadcastStationsUpdate(): void {
  broadcastEvent(
    'stations:updated',
    { stations: store.stations.map(toPublicStation) },
    'all',
  );
}

function broadcastSessionUpdate(session: GameSession): void {
  broadcastEvent('session:updated', { session }, 'all');
}

wss.on('connection', (ws: TaggedSocket) => {
  ws.role = 'customer';
  ws.send(
    JSON.stringify({
      type: 'init',
      serverTime: Date.now(),
      stations: store.stations.map(toPublicStation),
    }),
  );

  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(String(raw)) as { type?: string; token?: string };
      if (msg.type === 'auth' && typeof msg.token === 'string') {
        const verified = verifyToken(msg.token);
        if (verified) {
          const user = store.users.find((u) => u.id === verified.uid && u.active);
          if (user || (verified.uid === 'env-owner' && OWNER_PASSWORD_ENV)) {
            ws.role = verified.role;
            ws.userId = verified.uid;
            ws.send(JSON.stringify({ type: 'auth:ok', role: verified.role }));
          }
        }
      } else if (msg.type === 'logout') {
        ws.role = 'customer';
        ws.userId = undefined;
      }
    } catch {
      // ignore malformed ws message
    }
  });
});

// --- Auth & Permission Middleware ---
interface AuthedRequest extends Request {
  auth?: AuthUser;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  const token = header.slice(7).trim();
  const payload = verifyToken(token);
  if (!payload) {
    res.status(401).json({ error: 'Session expired or invalid token.' });
    return;
  }
  if (payload.uid === 'env-owner' && OWNER_PASSWORD_ENV) {
    req.auth = {
      id: 'env-owner',
      username: payload.username,
      displayName: payload.displayName,
      role: 'dev',
      permissions: { ...FULL_PERMISSIONS },
    };
    next();
    return;
  }
  const user = store.users.find((u) => u.id === payload.uid && u.active);
  if (!user) {
    res.status(401).json({ error: 'Account is inactive or removed.' });
    return;
  }
  req.auth = {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    role: user.role,
    permissions: normalizePermissions(user.role, user.permissions),
    email: user.email,
  };
  next();
}

function requireRole(...roles: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth || !roles.includes(req.auth.role)) {
      res.status(403).json({ error: 'You do not have permission for this action.' });
      return;
    }
    next();
  };
}

function requirePower(power: keyof StaffPermissions) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.auth || !userHasPower(req.auth, power)) {
      res.status(403).json({ error: 'Your account does not have permission for this action.' });
      return;
    }
    next();
  };
}

// ==================================================
// PUBLIC ROUTES (Customer QR Flow)
// ==================================================

app.get('/api/public/info', (_req, res) => {
  res.json({
    clubName: store.settings.clubName,
    upiVpa: store.settings.upiVpa,
    address: store.settings.address,
    phone: store.settings.phone,
    gatewayMode: GATEWAY_MODE,
    needsOwnerSetup: !hasPrivilegedAccount() && !OWNER_PASSWORD_ENV,
    ownerEnvManaged: Boolean(OWNER_PASSWORD_ENV),
    serverTime: Date.now(),
    stations: store.stations.filter((s) => s.active).map(toPublicStation),
  });
});

app.get('/api/time', (_req, res) => {
  res.json({ serverTime: Date.now() });
});

app.get('/api/public/station/:id', (req, res) => {
  const id = String(req.params.id || '').trim();
  const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  const station = store.stations.find((s) => s.id.toLowerCase() === id.toLowerCase());
  if (!station) {
    res.status(404).json({ error: 'Table or PS5 station not found.' });
    return;
  }
  if (!station.active) {
    res.status(400).json({ error: 'This station is currently deactivated.' });
    return;
  }
  const tokenVerified = token ? station.qrToken === token : false;
  let currentSession: GameSession | null = null;
  if (station.currentSessionId) {
    const found = store.sessions.find((s) => s.id === station.currentSessionId);
    if (found) currentSession = recalculateSessionBillLive(found, Date.now());
  }
  res.json({
    serverTime: Date.now(),
    station: toPublicStation(station),
    qrVerified: tokenVerified,
    currentSession,
  });
});

app.get('/api/public/sessions/:id', (req, res) => {
  const id = String(req.params.id || '').trim();
  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: 'Session not found.' });
    return;
  }
  const payments = store.payments.filter((p) => p.sessionId === session.id);
  res.json({
    serverTime: Date.now(),
    session: recalculateSessionBillLive(session, Date.now()),
    payments,
  });
});

const requestGameSchema = z.object({
  stationId: z.string().min(2).max(40),
  qrToken: z.string().max(80).optional(),
  playerMode: z.enum(['2P', '4P']).optional(),
  customerName: z.string().max(80).optional(),
  customerPhone: z.string().max(24).optional(),
});

app.post('/api/public/sessions/request', (req, res) => {
  const parsed = requestGameSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid request details.' });
    return;
  }
  const { stationId, qrToken, playerMode, customerName, customerPhone } = parsed.data;
  const station = store.stations.find((s) => s.id === stationId);
  if (!station || !station.active) {
    res.status(404).json({ error: 'Station not found or inactive.' });
    return;
  }
  if (qrToken && station.qrToken !== qrToken) {
    res.status(400).json({ error: 'QR code does not match this station. Please re-scan.' });
    return;
  }
  if (station.status === 'Out of service') {
    res.status(400).json({ error: 'This station is currently out of service.' });
    return;
  }
  if (station.currentSessionId || station.status !== 'Available') {
    res.status(409).json({
      error: `This station is currently "${station.status}". Please check with the desk.`,
      currentSessionId: station.currentSessionId,
    });
    return;
  }

  const chosenMode: PS5PlayerMode | undefined =
    station.category === 'PS5' ? playerMode || '2P' : undefined;
  const rates = getStationRateForMode(station, chosenMode);
  const now = Date.now();
  const sessionId = nextSessionId();
  const receiptId = nextReceiptId();

  const newSession: GameSession = {
    id: sessionId,
    receiptId,
    stationId: station.id,
    stationName: station.name,
    stationNumber: station.number,
    category: station.category,
    subType: station.subType,
    playerMode: chosenMode,
    customerName: (customerName || '').trim() || 'Walk-in Guest',
    customerPhone: (customerPhone || '').trim(),
    state: 'waiting_approval',
    hourlyRate: rates.hourlyRate,
    minimumCharge: rates.minimumCharge,
    requestedAt: now,
    approvedAt: null,
    approvedByUserId: null,
    approvedByName: null,
    rejectedAt: null,
    rejectedByName: null,
    startTime: null,
    endRequestedAt: null,
    endRequestedByName: null,
    endTime: null,
    endedByUserId: null,
    endedByName: null,
    durationSeconds: 0,
    calculatedBill: rates.minimumCharge,
    finalBill: rates.minimumCharge,
    amountPaid: 0,
    refundedAmount: 0,
    outstandingBalance: rates.minimumCharge,
    paymentMethod: 'None',
    paymentStatus: 'Pending',
    closedAsUnpaid: false,
    source: 'app',
  };

  store.sessions.unshift(newSession);
  station.status = 'Waiting for approval';
  station.currentSessionId = sessionId;
  station.updatedAt = now;

  logActivity({
    actorUserId: 'customer',
    actorName: newSession.customerName,
    actorRole: 'customer',
    action: 'Game Requested',
    details: `Requested ${station.name}${chosenMode ? ` (${chosenMode})` : ''} at ₹${rates.hourlyRate}/hr (min ₹${rates.minimumCharge}).`,
    stationId: station.id,
    stationName: station.name,
    sessionId,
  });

  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(newSession);
  broadcastEvent('request:created', { session: newSession }, 'staff_and_owner');

  res.status(201).json({ serverTime: now, session: newSession, station: toPublicStation(station) });
});

// Compulsory Close Approval: Customer requests to end game — cannot self-close!
function handleCustomerRequestEnd(req: Request, res: Response): void {
  const id = String(req.params.id || '').trim();
  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: 'Session not found.' });
    return;
  }
  if (session.state === 'waiting_end_approval') {
    res.json({ serverTime: Date.now(), session: recalculateSessionBillLive(session, Date.now()) });
    return;
  }
  if (session.state !== 'active' || session.startTime === null) {
    res.status(400).json({ error: 'Only an active game session can request to close.' });
    return;
  }

  const now = Date.now();
  session.state = 'waiting_end_approval';
  session.endRequestedAt = now;
  session.endRequestedByName = session.customerName || 'Customer';

  const durationSeconds = Math.max(0, Math.floor((now - session.startTime) / 1000));
  const estBill = calculateBillFromSeconds(durationSeconds, session.hourlyRate, session.minimumCharge);
  session.durationSeconds = durationSeconds;
  session.calculatedBill = estBill;
  session.finalBill = estBill;
  session.outstandingBalance = round2(Math.max(0, estBill - session.amountPaid));

  const station = store.stations.find((s) => s.id === session.stationId);
  if (station) {
    station.status = 'Waiting for close approval';
    station.updatedAt = now;
  }

  logActivity({
    actorUserId: 'customer',
    actorName: session.customerName || 'Customer',
    actorRole: 'customer',
    action: 'Close Requested',
    details: `Requested to end ${session.stationName} after ${durationSeconds}s. Waiting for staff/owner approval.`,
    stationId: session.stationId,
    stationName: session.stationName,
    sessionId: session.id,
  });

  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  broadcastEvent('end_request:created', { session }, 'staff_and_owner');

  res.json({ serverTime: now, session });
}

app.post('/api/public/sessions/:id/request-end', handleCustomerRequestEnd);
app.post('/api/public/sessions/:id/end', handleCustomerRequestEnd);

// ==================================================
// UPI PAYMENT GATEWAY ROUTES
// ==================================================

app.post('/api/payments/upi/create-order', async (req, res) => {
  const schema = z.object({
    sessionId: z.string().min(2).max(40),
    amount: z.number().positive().max(200000).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payment order request.' });
    return;
  }

  const session = store.sessions.find((s) => s.id === parsed.data.sessionId);
  if (!session) {
    res.status(404).json({ error: 'Session not found.' });
    return;
  }
  if (session.state !== 'ended') {
    res.status(400).json({ error: 'Game close must be approved before paying.' });
    return;
  }
  const summary = getEffectivePaymentSummary(session);
  if (summary.outstandingBalance <= 0.01) {
    res.status(409).json({ error: 'This bill is already fully paid.' });
    return;
  }

  const requestedAmount = parsed.data.amount
    ? round2(Math.min(parsed.data.amount, summary.outstandingBalance))
    : summary.outstandingBalance;
  const amountPaise = Math.round(requestedAmount * 100);

  if (GATEWAY_MODE === 'live') {
    try {
      const authHeader = Buffer.from(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`).toString('base64');
      const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
        method: 'POST',
        headers: {
          Authorization: `Basic ${authHeader}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          amount: amountPaise,
          currency: 'INR',
          receipt: session.receiptId,
          notes: { sessionId: session.id, stationName: session.stationName },
        }),
      });
      if (!rzpRes.ok) {
        res.status(502).json({ error: 'Payment gateway could not create UPI order.' });
        return;
      }
      const orderData = (await rzpRes.json()) as { id: string; amount: number; currency: string };
      store.pendingUpiOrders.push({
        orderId: orderData.id,
        sessionId: session.id,
        amount: requestedAmount,
        amountPaise: orderData.amount,
        mode: 'live',
        createdAt: Date.now(),
        consumed: false,
      });
      saveStore(store);
      res.json({
        mode: 'live',
        keyId: RAZORPAY_KEY_ID,
        orderId: orderData.id,
        amount: requestedAmount,
        amountPaise: orderData.amount,
        currency: 'INR',
        upiVpa: store.settings.upiVpa,
        receiptId: session.receiptId,
      });
      return;
    } catch {
      res.status(502).json({ error: 'Could not reach UPI payment gateway.' });
      return;
    }
  }

  const orderId = `order_sbx_${crypto.randomBytes(6).toString('hex')}`;
  store.pendingUpiOrders.push({
    orderId,
    sessionId: session.id,
    amount: requestedAmount,
    amountPaise,
    mode: 'sandbox',
    createdAt: Date.now(),
    consumed: false,
  });
  saveStore(store);

  res.json({
    mode: 'sandbox',
    orderId,
    amount: requestedAmount,
    amountPaise,
    currency: 'INR',
    upiVpa: store.settings.upiVpa,
    receiptId: session.receiptId,
  });
});

app.post('/api/payments/upi/sandbox-authorize', (req, res) => {
  if (GATEWAY_MODE !== 'sandbox') {
    res.status(403).json({ error: 'Sandbox authorization is disabled in live gateway mode.' });
    return;
  }
  const parsed = z.object({ orderId: z.string().min(4).max(80) }).safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid order ID.' });
    return;
  }
  const order = store.pendingUpiOrders.find((o) => o.orderId === parsed.data.orderId);
  if (!order || order.mode !== 'sandbox' || order.consumed) {
    res.status(404).json({ error: 'Pending sandbox order not found or already used.' });
    return;
  }
  const paymentId = `pay_sbx_${crypto.randomBytes(6).toString('hex')}`;
  const signature = crypto
    .createHmac('sha256', SANDBOX_HMAC_SECRET)
    .update(`${order.orderId}|${paymentId}`)
    .digest('hex');

  res.json({ orderId: order.orderId, paymentId, signature });
});

app.post('/api/payments/upi/verify', (req, res) => {
  const schema = z.object({
    sessionId: z.string().min(2).max(40),
    orderId: z.string().min(4).max(120),
    paymentId: z.string().min(4).max(120),
    signature: z.string().min(16).max(200),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Incomplete payment verification payload.' });
    return;
  }
  const { sessionId, orderId, paymentId, signature } = parsed.data;
  const order = store.pendingUpiOrders.find(
    (o) => o.orderId === orderId && o.sessionId === sessionId,
  );
  if (!order) {
    res.status(404).json({ error: 'UPI order not found for this session.' });
    return;
  }
  if (order.consumed) {
    res.status(409).json({ error: 'This payment order has already been processed.' });
    return;
  }
  if (store.payments.some((p) => p.transactionId === paymentId)) {
    res.status(409).json({ error: 'Duplicate transaction ID detected.' });
    return;
  }

  const secret = order.mode === 'live' ? RAZORPAY_KEY_SECRET : SANDBOX_HMAC_SECRET;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');
  const sigBuf = Buffer.from(signature, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    res.status(400).json({ error: 'UPI payment signature verification failed.' });
    return;
  }

  const session = store.sessions.find((s) => s.id === sessionId);
  if (!session) {
    res.status(404).json({ error: 'Session not found.' });
    return;
  }

  const summaryBefore = getEffectivePaymentSummary(session);
  const settledAmount = round2(Math.min(order.amount, summaryBefore.outstandingBalance));
  if (settledAmount <= 0) {
    order.consumed = true;
    saveStore(store);
    res.status(409).json({ error: 'Bill is already settled.' });
    return;
  }

  const now = Date.now();
  order.consumed = true;

  const payment: PaymentRecord = {
    id: genId('PAY'),
    receiptId: session.receiptId,
    sessionId: session.id,
    stationId: session.stationId,
    stationName: session.stationName,
    category: session.category,
    method: 'UPI',
    amount: settledAmount,
    status: 'Paid',
    transactionId: paymentId,
    gatewayOrderId: orderId,
    gatewayMode: order.mode,
    collectedByUserId: 'upi-gateway',
    collectedByName: order.mode === 'live' ? 'Razorpay UPI' : 'UPI Gateway (Test)',
    recordedAt: now,
    source: 'app',
  };
  store.payments.unshift(payment);
  session.lastTransactionId = paymentId;

  const summaryAfter = getEffectivePaymentSummary(session);
  Object.assign(session, summaryAfter);
  if (summaryAfter.outstandingBalance <= 0.01) {
    session.closedAsUnpaid = false;
  }

  const station = store.stations.find((s) => s.id === session.stationId);
  if (station && station.currentSessionId === session.id && summaryAfter.outstandingBalance <= 0.01) {
    station.status = 'Available';
    station.currentSessionId = null;
    station.updatedAt = now;
  }

  logActivity({
    actorUserId: 'upi-gateway',
    actorName: payment.collectedByName,
    actorRole: 'system',
    action: 'UPI Payment Verified',
    details: `Verified ₹${settledAmount.toFixed(2)} for ${session.stationName} (${paymentId}).`,
    stationId: session.stationId,
    stationName: session.stationName,
    sessionId: session.id,
  });

  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  res.json({ serverTime: now, payment, session });
});

// ==================================================
// AUTH ROUTES
// ==================================================

app.post('/api/auth/setup-owner', (req, res) => {
  if (OWNER_PASSWORD_ENV) {
    res.status(409).json({
      error: 'Dev/Owner password is managed via environment secret OWNER_PASSWORD.',
    });
    return;
  }
  if (hasPrivilegedAccount()) {
    res.status(409).json({ error: 'Main dev account is already set up.' });
    return;
  }

  const schema = z.object({
    username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._@-]+$/),
    displayName: z.string().trim().min(2).max(60),
    password: z.string().min(6).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: 'Provide a valid username (3+ chars), display name, and password (6+ chars).',
    });
    return;
  }

  const { salt, hash } = hashPassword(parsed.data.password);
  const now = Date.now();
  const devUser: StoredUser = {
    id: 'owner-main',
    username: parsed.data.username.toLowerCase(),
    displayName: parsed.data.displayName,
    role: 'dev',
    permissions: { ...FULL_PERMISSIONS },
    email: parsed.data.username.includes('@') ? parsed.data.username.toLowerCase() : undefined,
    passwordSalt: salt,
    passwordHash: hash,
    active: true,
    createdAt: now,
    lastLoginAt: now,
  };
  store.users.push(devUser);

  logActivity({
    actorUserId: devUser.id,
    actorName: devUser.displayName,
    actorRole: 'dev',
    action: 'Dev Account Created',
    details: `Main dev account (${devUser.username}) claimed during initial setup.`,
  });

  saveStore(store);
  const token = signToken(devUser);
  res.status(201).json({
    token,
    user: {
      id: devUser.id,
      username: devUser.username,
      displayName: devUser.displayName,
      role: devUser.role,
      permissions: devUser.permissions,
      email: devUser.email,
    },
  });
});

app.post('/api/auth/login', (req, res) => {
  const schema = z.object({
    username: z.string().trim().min(1).max(80),
    password: z.string().min(1).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Username and password are required.' });
    return;
  }
  const normalized = parsed.data.username.toLowerCase();

  if (OWNER_PASSWORD_ENV && (normalized === 'dev' || normalized === 'owner' || normalized === 'admin')) {
    const a = Buffer.from(parsed.data.password, 'utf8');
    const b = Buffer.from(OWNER_PASSWORD_ENV, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      const envDev = {
        id: 'env-owner',
        username: normalized,
        displayName: 'Dev Admin',
        role: 'dev' as UserRole,
        permissions: { ...FULL_PERMISSIONS },
      };
      res.json({ token: signToken(envDev), user: envDev });
      return;
    }
  }

  const user = store.users.find((u) => u.username.toLowerCase() === normalized);
  if (!user || !user.active) {
    res.status(401).json({ error: 'Invalid credentials or account deactivated.' });
    return;
  }
  if (!verifyPassword(parsed.data.password, user.passwordSalt, user.passwordHash)) {
    res.status(401).json({ error: 'Invalid credentials.' });
    return;
  }

  user.lastLoginAt = Date.now();
  saveStore(store);

  res.json({
    token: signToken(user),
    user: {
      id: user.id,
      username: user.username,
      displayName: user.displayName,
      role: user.role,
      permissions: normalizePermissions(user.role, user.permissions),
      email: user.email,
    },
  });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.auth });
});

// ==================================================
// CONSOLE OVERVIEW (Permission-scoped for dev, owner & staff)
// ==================================================

app.get('/api/admin/overview', requireAuth, (req: AuthedRequest, res) => {
  const now = Date.now();
  const auth = req.auth!;
  const privileged = isDevOrOwner(auth.role);

  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);
  const todayFrom = startOfDay.getTime();

  const liveSessions = store.sessions.map((s) => recalculateSessionBillLive(s, now));
  const pendingRequests = liveSessions.filter((s) => s.state === 'waiting_approval');
  const pendingEndRequests = liveSessions.filter((s) => s.state === 'waiting_end_approval');
  const activeSessions = liveSessions.filter(
    (s) => s.state === 'active' || s.state === 'waiting_end_approval',
  );
  const paymentPendingSessions = liveSessions.filter(
    (s) => s.state === 'ended' && s.outstandingBalance > 0.01 && !s.closedAsUnpaid,
  );
  const unpaidSessions = liveSessions.filter(
    (s) => s.state === 'ended' && s.closedAsUnpaid && s.outstandingBalance > 0.01,
  );

  const myTodayCash = round2(
    store.payments
      .filter(
        (p) =>
          p.recordedAt >= todayFrom &&
          p.method === 'Cash' &&
          p.collectedByUserId === auth.id &&
          p.status !== 'Refunded',
      )
      .reduce((sum, p) => sum + p.amount, 0),
  );
  const todayUpiTotal = round2(
    store.payments
      .filter((p) => p.recordedAt >= todayFrom && p.method === 'UPI' && p.status !== 'Refunded')
      .reduce((sum, p) => sum + p.amount, 0),
  );

  const payload: Record<string, unknown> = {
    serverTime: now,
    stations:
      privileged || userHasPower(auth, 'canViewQr') || userHasPower(auth, 'canManageTables')
        ? store.stations
        : store.stations.map(toPublicStation),
    pendingRequests,
    pendingEndRequests,
    activeSessions,
    paymentPendingSessions,
    unpaidSessions,
    recentSessions: liveSessions.slice(0, privileged ? 150 : 60),
    recentPayments: store.payments.slice(0, privileged ? 150 : 40),
    staffSummary: {
      myTodayCash,
      todayUpiTotal,
      pendingRequestsCount: pendingRequests.length + pendingEndRequests.length,
      activeGamesCount: activeSessions.length,
    },
    settings: {
      clubName: store.settings.clubName,
      upiVpa: store.settings.upiVpa,
      address: store.settings.address,
      phone: store.settings.phone,
      gatewayMode: GATEWAY_MODE,
    },
  };

  if (userHasPower(auth, 'canManageDrawer')) {
    payload.drawer = buildDrawerSummary();
  }
  if (userHasPower(auth, 'canManageStaff') || privileged) {
    payload.staff = store.users.map(toPublicUser);
  }
  if (privileged) {
    payload.accountRequests = store.accountRequests
      .slice()
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(toPublicRequest);
    payload.activityLogs = store.activityLogs.slice(0, 200);
    payload.ownerAlerts = store.ownerAlerts.slice(0, 60);
    payload.todayReport = buildFinancialReport(todayFrom, now + 60000, 'Today');
  }

  res.json(payload);
});

// ==================================================
// START & CLOSE APPROVAL ROUTES
// ==================================================

app.post('/api/admin/sessions/:id/approve', requireAuth, requirePower('canApproveStart'), (req: AuthedRequest, res) => {
  const id = String(req.params.id || '').trim();
  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: 'Session request not found.' });
    return;
  }
  if (session.state !== 'waiting_approval') {
    res.status(400).json({ error: 'Only waiting requests can be approved.' });
    return;
  }
  const station = store.stations.find((s) => s.id === session.stationId);
  if (!station) {
    res.status(404).json({ error: 'Associated station not found.' });
    return;
  }
  const otherActive = store.sessions.find(
    (s) =>
      s.id !== session.id &&
      s.stationId === station.id &&
      (s.state === 'active' || s.state === 'waiting_end_approval'),
  );
  if (otherActive) {
    res.status(409).json({ error: 'Another session is already active on this station.' });
    return;
  }

  const now = Date.now();
  session.state = 'active';
  session.approvedAt = now;
  session.approvedByUserId = req.auth!.id;
  session.approvedByName = req.auth!.displayName;
  session.startTime = now;

  station.status = 'Occupied';
  station.currentSessionId = session.id;
  station.updatedAt = now;

  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Game Approved',
    details: `Approved ${session.stationName}${session.playerMode ? ` (${session.playerMode})` : ''} for ${session.customerName}. Timer started.`,
    stationId: station.id,
    stationName: station.name,
    sessionId: session.id,
  });

  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  res.json({ serverTime: now, session, station });
});

app.post('/api/admin/sessions/:id/reject', requireAuth, requirePower('canApproveStart'), (req: AuthedRequest, res) => {
  const id = String(req.params.id || '').trim();
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 160) : '';
  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: 'Session request not found.' });
    return;
  }
  if (session.state !== 'waiting_approval') {
    res.status(400).json({ error: 'Only waiting requests can be rejected.' });
    return;
  }

  const now = Date.now();
  session.state = 'rejected';
  session.rejectedAt = now;
  session.rejectedByName = req.auth!.displayName;
  session.rejectionReason = reason || 'Declined by club desk';
  session.outstandingBalance = 0;

  const station = store.stations.find((s) => s.id === session.stationId);
  if (station && station.currentSessionId === session.id) {
    station.status = 'Available';
    station.currentSessionId = null;
    station.updatedAt = now;
  }

  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Game Rejected',
    details: `Rejected ${session.stationName} request from ${session.customerName}.`,
    stationId: session.stationId,
    stationName: session.stationName,
    sessionId: session.id,
  });

  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  res.json({ serverTime: now, session });
});

// Approve customer close request (compulsory close approval)
function finalizeEndSession(
  session: GameSession,
  actor: AuthUser,
  endTimeOverride?: number,
): GameSession {
  const now = Date.now();
  const officialEnd = endTimeOverride && endTimeOverride >= (session.startTime || 0)
    ? endTimeOverride
    : now;
  const durationSeconds = Math.max(0, Math.floor((officialEnd - (session.startTime || officialEnd)) / 1000));
  const finalBill = calculateBillFromSeconds(
    durationSeconds,
    session.hourlyRate,
    session.minimumCharge,
  );

  session.state = 'ended';
  session.endTime = officialEnd;
  session.endedByUserId = actor.id;
  session.endedByName = actor.displayName;
  session.endApprovedByUserId = actor.id;
  session.endApprovedByName = actor.displayName;
  session.durationSeconds = durationSeconds;
  session.calculatedBill = finalBill;
  session.finalBill = finalBill;

  const summary = getEffectivePaymentSummary(session);
  Object.assign(session, summary);

  const station = store.stations.find((s) => s.id === session.stationId);
  if (station) {
    station.status = summary.outstandingBalance > 0.01 ? 'Payment pending' : 'Available';
    station.currentSessionId = summary.outstandingBalance > 0.01 ? session.id : null;
    station.updatedAt = now;
  }

  logActivity({
    actorUserId: actor.id,
    actorName: actor.displayName,
    actorRole: actor.role,
    action: 'Game Close Approved',
    details: `Approved closing ${session.stationName} (${durationSeconds}s). Final bill ₹${finalBill.toFixed(2)}.`,
    stationId: session.stationId,
    stationName: session.stationName,
    sessionId: session.id,
  });

  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  return session;
}

app.post('/api/admin/sessions/:id/approve-end', requireAuth, requirePower('canApproveEnd'), (req: AuthedRequest, res) => {
  const id = String(req.params.id || '').trim();
  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: 'Session not found.' });
    return;
  }
  if (session.state !== 'waiting_end_approval' && session.state !== 'active') {
    res.status(400).json({ error: 'Only active or close-pending sessions can be approved to end.' });
    return;
  }
  const finalized = finalizeEndSession(session, req.auth!, session.endRequestedAt || undefined);
  res.json({ serverTime: Date.now(), session: finalized });
});

app.post('/api/admin/sessions/:id/reject-end', requireAuth, requirePower('canApproveEnd'), (req: AuthedRequest, res) => {
  const id = String(req.params.id || '').trim();
  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: 'Session not found.' });
    return;
  }
  if (session.state !== 'waiting_end_approval') {
    res.status(400).json({ error: 'No pending close request on this session.' });
    return;
  }
  const now = Date.now();
  session.state = 'active';
  session.endRequestedAt = null;
  session.endRequestedByName = null;

  const station = store.stations.find((s) => s.id === session.stationId);
  if (station) {
    station.status = 'Occupied';
    station.updatedAt = now;
  }

  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Close Request Declined',
    details: `Resumed active session on ${session.stationName}.`,
    stationId: session.stationId,
    stationName: session.stationName,
    sessionId: session.id,
  });

  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  res.json({ serverTime: now, session });
});

app.post('/api/admin/sessions/:id/end', requireAuth, requirePower('canApproveEnd'), (req: AuthedRequest, res) => {
  const id = String(req.params.id || '').trim();
  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: 'Session not found.' });
    return;
  }
  if (session.state !== 'active' && session.state !== 'waiting_end_approval') {
    res.status(400).json({ error: 'Only an active session can be ended.' });
    return;
  }
  const finalized = finalizeEndSession(session, req.auth!, session.endRequestedAt || undefined);
  res.json({ serverTime: Date.now(), session: finalized });
});

app.post('/api/admin/sessions/start-walkin', requireAuth, requirePower('canApproveStart'), (req: AuthedRequest, res) => {
  const schema = z.object({
    stationId: z.string().min(2).max(40),
    playerMode: z.enum(['2P', '4P']).optional(),
    customerName: z.string().max(80).optional(),
    customerPhone: z.string().max(24).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid walk-in session details.' });
    return;
  }
  const station = store.stations.find((s) => s.id === parsed.data.stationId);
  if (!station || !station.active) {
    res.status(404).json({ error: 'Station not found or deactivated.' });
    return;
  }
  if (station.status !== 'Available' || station.currentSessionId) {
    res.status(409).json({ error: `Station is currently "${station.status}".` });
    return;
  }

  const chosenMode: PS5PlayerMode | undefined =
    station.category === 'PS5' ? parsed.data.playerMode || '2P' : undefined;
  const rates = getStationRateForMode(station, chosenMode);
  const now = Date.now();
  const sessionId = nextSessionId();
  const receiptId = nextReceiptId();

  const session: GameSession = {
    id: sessionId,
    receiptId,
    stationId: station.id,
    stationName: station.name,
    stationNumber: station.number,
    category: station.category,
    subType: station.subType,
    playerMode: chosenMode,
    customerName: (parsed.data.customerName || '').trim() || 'Walk-in Guest',
    customerPhone: (parsed.data.customerPhone || '').trim(),
    state: 'active',
    hourlyRate: rates.hourlyRate,
    minimumCharge: rates.minimumCharge,
    requestedAt: now,
    approvedAt: now,
    approvedByUserId: req.auth!.id,
    approvedByName: req.auth!.displayName,
    rejectedAt: null,
    rejectedByName: null,
    startTime: now,
    endRequestedAt: null,
    endRequestedByName: null,
    endTime: null,
    endedByUserId: null,
    endedByName: null,
    durationSeconds: 0,
    calculatedBill: rates.minimumCharge,
    finalBill: rates.minimumCharge,
    amountPaid: 0,
    refundedAmount: 0,
    outstandingBalance: rates.minimumCharge,
    paymentMethod: 'None',
    paymentStatus: 'Pending',
    closedAsUnpaid: false,
    source: 'app',
  };

  store.sessions.unshift(session);
  station.status = 'Occupied';
  station.currentSessionId = session.id;
  station.updatedAt = now;

  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Walk-in Session Started',
    details: `Started ${station.name}${chosenMode ? ` (${chosenMode})` : ''} for ${session.customerName}.`,
    stationId: station.id,
    stationName: station.name,
    sessionId: session.id,
  });

  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  res.status(201).json({ serverTime: now, session });
});

app.post('/api/admin/sessions/:id/close-unpaid', requireAuth, requirePower('canCloseUnpaid'), (req: AuthedRequest, res) => {
  const id = String(req.params.id || '').trim();
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 200) : '';
  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: 'Session not found.' });
    return;
  }
  if (session.state !== 'ended') {
    res.status(400).json({ error: 'Approve closing the session before marking unpaid.' });
    return;
  }
  const summary = getEffectivePaymentSummary(session);
  if (summary.outstandingBalance <= 0.01) {
    res.status(400).json({ error: 'Session is already fully paid.' });
    return;
  }

  const now = Date.now();
  session.closedAsUnpaid = true;
  session.closedUnpaidAt = now;
  session.closedUnpaidByName = req.auth!.displayName;
  session.closedUnpaidNote = note || 'Customer left without paying';
  Object.assign(session, getEffectivePaymentSummary(session));

  const station = store.stations.find((s) => s.id === session.stationId);
  if (station && station.currentSessionId === session.id) {
    station.status = 'Available';
    station.currentSessionId = null;
    station.updatedAt = now;
  }

  addOwnerAlert({
    type: 'unpaid_close',
    title: `Unpaid bill on ${session.stationName}`,
    message: `${req.auth!.displayName} closed ${session.receiptId} as unpaid (₹${session.outstandingBalance.toFixed(2)} due from ${session.customerName}). ${session.closedUnpaidNote}`,
    sessionId: session.id,
    stationName: session.stationName,
    amount: session.outstandingBalance,
  });

  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Closed as Unpaid',
    details: `Closed ${session.stationName} (${session.receiptId}) with ₹${session.outstandingBalance.toFixed(2)} outstanding.`,
    stationId: session.stationId,
    stationName: session.stationName,
    sessionId: session.id,
  });

  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  broadcastEvent('alert:owner', { alert: store.ownerAlerts[0] }, 'owner');
  res.json({ serverTime: now, session });
});

app.post('/api/admin/sessions/:id/pay-cash', requireAuth, requirePower('canCollectCash'), (req: AuthedRequest, res) => {
  const id = String(req.params.id || '').trim();
  const parsed = z
    .object({
      amount: z.number().positive().max(200000),
      note: z.string().max(200).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid cash amount.' });
    return;
  }

  const session = store.sessions.find((s) => s.id === id);
  if (!session) {
    res.status(404).json({ error: 'Session not found.' });
    return;
  }
  if (session.state !== 'ended') {
    res.status(400).json({ error: 'Approve closing the session before recording payment.' });
    return;
  }

  const summaryBefore = getEffectivePaymentSummary(session);
  if (summaryBefore.outstandingBalance <= 0.01) {
    res.status(409).json({ error: 'This session is already fully paid.' });
    return;
  }

  const received = round2(parsed.data.amount);
  const applied = round2(Math.min(received, summaryBefore.outstandingBalance));
  const changeDue = round2(Math.max(0, received - summaryBefore.outstandingBalance));
  const now = Date.now();

  const payment: PaymentRecord = {
    id: genId('PAY'),
    receiptId: session.receiptId,
    sessionId: session.id,
    stationId: session.stationId,
    stationName: session.stationName,
    category: session.category,
    method: 'Cash',
    amount: applied,
    status: 'Paid',
    collectedByUserId: req.auth!.id,
    collectedByName: req.auth!.displayName,
    recordedAt: now,
    note:
      parsed.data.note?.trim() ||
      (changeDue > 0 ? `Tendered ₹${received.toFixed(2)}, change ₹${changeDue.toFixed(2)}` : undefined),
    source: session.source || 'app',
  };
  store.payments.unshift(payment);

  const newExpected = round2(getExpectedCashBalance() + applied);
  const drawerTx: CashDrawerTransaction = {
    id: genId('DRW'),
    type: 'customer_cash',
    amount: applied,
    expectedBalanceAfter: newExpected,
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    reason: `Cash collected for ${session.stationName} (${session.receiptId})`,
    stationName: session.stationName,
    customerName: session.customerName,
    relatedSessionId: session.id,
    relatedReceiptId: session.receiptId,
    relatedPaymentId: payment.id,
    createdAt: now,
  };
  store.drawerTransactions.unshift(drawerTx);

  const summaryAfter = getEffectivePaymentSummary(session);
  Object.assign(session, summaryAfter);
  if (summaryAfter.outstandingBalance <= 0.01) {
    session.closedAsUnpaid = false;
  }

  const station = store.stations.find((s) => s.id === session.stationId);
  if (station && station.currentSessionId === session.id && summaryAfter.outstandingBalance <= 0.01) {
    station.status = 'Available';
    station.currentSessionId = null;
    station.updatedAt = now;
  }

  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Cash Payment Recorded',
    details: `Collected ₹${applied.toFixed(2)} cash for ${session.stationName} (${session.receiptId}).`,
    stationId: session.stationId,
    stationName: session.stationName,
    sessionId: session.id,
  });

  saveStore(store);
  broadcastStationsUpdate();
  broadcastSessionUpdate(session);
  broadcastEvent('drawer:updated', { expectedCashBalance: newExpected }, 'owner');
  res.json({ serverTime: now, payment, session, changeDue, drawerTx });
});

// ==================================================
// FINANCIAL REPORTS & EXPORTS
// ==================================================

app.get('/api/owner/reports', requireAuth, requirePower('canViewFinancials'), (req, res) => {
  const period = String(req.query.period || 'today');
  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);

  let fromTs = startOfToday.getTime();
  let toTs = now + 60000;
  let label = 'Today';

  if (period === 'week') {
    fromTs = startOfToday.getTime() - 6 * 24 * 60 * 60 * 1000;
    label = 'Last 7 Days';
  } else if (period === 'month') {
    fromTs = startOfToday.getTime() - 29 * 24 * 60 * 60 * 1000;
    label = 'Last 30 Days';
  } else if (period === 'custom') {
    const fromParam = typeof req.query.from === 'string' ? Date.parse(req.query.from) : NaN;
    const toParam = typeof req.query.to === 'string' ? Date.parse(req.query.to) : NaN;
    if (!Number.isNaN(fromParam)) fromTs = fromParam;
    if (!Number.isNaN(toParam)) toTs = toParam + 24 * 60 * 60 * 1000 - 1;
    label = 'Custom Range';
  } else if (period === 'all') {
    fromTs = 0;
    label = 'All Time';
  }

  res.json(buildFinancialReport(fromTs, toTs, label));
});

app.get('/api/owner/reports/export', requireAuth, requirePower('canViewFinancials'), (req, res) => {
  const period = String(req.query.period || 'month');
  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  let fromTs = 0;
  if (period === 'today') fromTs = startOfToday.getTime();
  else if (period === 'week') fromTs = startOfToday.getTime() - 6 * 24 * 60 * 60 * 1000;
  else if (period === 'month') fromTs = startOfToday.getTime() - 29 * 24 * 60 * 60 * 1000;

  const rows = store.sessions.filter(
    (s) => (s.endTime || s.requestedAt) >= fromTs && (s.endTime || s.requestedAt) <= now,
  );
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const header = [
    'Session ID',
    'Receipt ID',
    'Source',
    'Station',
    'Category',
    'Customer',
    'Start Time',
    'End Time',
    'Duration (s)',
    'Final Bill',
    'Paid',
    'Outstanding',
    'Payment Method',
    'Payment Status',
    'Approved By',
  ].join(',');

  const lines = rows.map((s) =>
    [
      s.id,
      s.receiptId,
      s.source || 'app',
      s.stationName,
      s.category,
      s.customerName,
      s.startTime ? new Date(s.startTime).toISOString() : '',
      s.endTime ? new Date(s.endTime).toISOString() : '',
      s.durationSeconds,
      s.finalBill.toFixed(2),
      s.amountPaid.toFixed(2),
      s.outstandingBalance.toFixed(2),
      s.paymentMethod,
      s.paymentStatus,
      s.approvedByName || '',
    ]
      .map(esc)
      .join(','),
  );

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="the-royal-break-${period}-report.csv"`);
  res.send([header, ...lines].join('\n'));
});

// ==================================================
// CASH DRAWER, INITIAL BALANCE & OFFLINE GAMES
// ==================================================

// Directly set the initial opening cash balance (e.g. ₹0 or exact starting float)
app.post('/api/owner/drawer/set-opening', requireAuth, requireRole('dev', 'owner'), (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      amount: z.number().min(0).max(10000000),
      reason: z.string().trim().max(200).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Enter a valid non-negative initial balance.' });
    return;
  }

  const nextOpening = round2(parsed.data.amount);
  const now = Date.now();
  // Remove previous opening_balance records and replace with single authoritative opening entry
  const existingOpening = store.drawerTransactions.find((t) => t.type === 'opening_balance');
  if (existingOpening) {
    existingOpening.amount = nextOpening;
    existingOpening.actorUserId = req.auth!.id;
    existingOpening.actorName = req.auth!.displayName;
    existingOpening.actorRole = req.auth!.role;
    existingOpening.reason =
      parsed.data.reason?.trim() || `Initial opening cash balance set to ₹${nextOpening.toFixed(2)}`;
    // Keep only this opening_balance entry so sum is exact
    store.drawerTransactions = store.drawerTransactions.filter(
      (t) => t.type !== 'opening_balance' || t.id === existingOpening.id,
    );
  } else {
    store.drawerTransactions.push({
      id: genId('DRW'),
      type: 'opening_balance',
      amount: nextOpening,
      expectedBalanceAfter: nextOpening,
      actorUserId: req.auth!.id,
      actorName: req.auth!.displayName,
      actorRole: req.auth!.role,
      reason:
        parsed.data.reason?.trim() || `Initial opening cash balance set to ₹${nextOpening.toFixed(2)}`,
      createdAt: now - 1000,
    });
  }

  recalculateDrawerRunningBalances(store.drawerTransactions);
  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Initial Cash Balance Set',
    details: `Set initial cash drawer balance to ₹${nextOpening.toFixed(2)}.`,
  });

  saveStore(store);
  const drawer = buildDrawerSummary();
  broadcastEvent('drawer:updated', { expectedCashBalance: drawer.expectedCashBalance }, 'owner');
  res.json({ drawer });
});

// Log an offline game (not played via the app) directly into the cash drawer + history
app.post('/api/owner/drawer/offline-game', requireAuth, requirePower('canManageDrawer'), (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      stationId: z.string().max(40).optional(),
      stationName: z.string().trim().min(2).max(80),
      category: z.enum(['Table', 'PS5']).default('Table'),
      customerName: z.string().trim().max(80).optional(),
      durationMinutes: z.number().min(0).max(1440).optional(),
      amount: z.number().positive().max(200000),
      note: z.string().trim().max(200).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid station name and positive cash amount.' });
    return;
  }

  const d = parsed.data;
  const now = Date.now();
  const amount = round2(d.amount);
  const matchedStation = d.stationId ? store.stations.find((s) => s.id === d.stationId) : undefined;
  const sessionId = nextOfflineId();
  const receiptId = `OFF-${new Date().getFullYear()}-${store.counters.offline}`;
  const durSecs = Math.round((d.durationMinutes || 0) * 60);
  const customerLabel = d.customerName || 'Offline Walk-in';
  const durationLabel = d.durationMinutes ? `${d.durationMinutes} min` : 'Offline';

  // Record in sessions so History & Cash Reports also reflect offline games clearly
  const offlineSession: GameSession = {
    id: sessionId,
    receiptId,
    stationId: matchedStation?.id || 'OFFLINE',
    stationName: matchedStation?.name || d.stationName,
    stationNumber: matchedStation?.number || 0,
    category: matchedStation?.category || d.category,
    subType: matchedStation?.subType || (d.category === 'PS5' ? 'PS5' : 'Pool'),
    customerName: customerLabel,
    customerPhone: '',
    state: 'ended',
    hourlyRate: matchedStation?.hourlyRate || 0,
    minimumCharge: 0,
    requestedAt: now,
    approvedAt: now,
    approvedByUserId: req.auth!.id,
    approvedByName: req.auth!.displayName,
    rejectedAt: null,
    rejectedByName: null,
    startTime: now - durSecs * 1000,
    endTime: now,
    endedByUserId: req.auth!.id,
    endedByName: req.auth!.displayName,
    durationSeconds: durSecs,
    calculatedBill: amount,
    finalBill: amount,
    amountPaid: amount,
    refundedAmount: 0,
    outstandingBalance: 0,
    paymentMethod: 'Cash',
    paymentStatus: 'Paid',
    closedAsUnpaid: false,
    notes: d.note || 'Offline cash game added in cash drawer',
    source: 'offline',
  };
  store.sessions.unshift(offlineSession);

  const payment: PaymentRecord = {
    id: genId('PAY'),
    receiptId,
    sessionId,
    stationId: offlineSession.stationId,
    stationName: offlineSession.stationName,
    category: offlineSession.category,
    method: 'Cash',
    amount,
    status: 'Paid',
    collectedByUserId: req.auth!.id,
    collectedByName: req.auth!.displayName,
    recordedAt: now,
    note: d.note || `Offline game (${durationLabel})`,
    source: 'offline',
  };
  store.payments.unshift(payment);

  const tx: CashDrawerTransaction = {
    id: genId('DRW'),
    type: 'offline_game',
    amount,
    expectedBalanceAfter: round2(getExpectedCashBalance() + amount),
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    reason: d.note
      ? `Offline game · ${offlineSession.stationName}: ${d.note}`
      : `Offline game · ${offlineSession.stationName} (${customerLabel}, ${durationLabel})`,
    stationName: offlineSession.stationName,
    customerName: customerLabel,
    durationNote: durationLabel,
    relatedSessionId: sessionId,
    relatedReceiptId: receiptId,
    relatedPaymentId: payment.id,
    createdAt: now,
  };
  store.drawerTransactions.unshift(tx);

  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Offline Game Cash Added',
    details: `Logged offline game on ${offlineSession.stationName} (${customerLabel}) — ₹${amount.toFixed(2)} cash added to drawer.`,
    stationId: offlineSession.stationId,
    stationName: offlineSession.stationName,
    sessionId,
  });

  saveStore(store);
  const drawer = buildDrawerSummary();
  broadcastEvent('drawer:updated', { expectedCashBalance: drawer.expectedCashBalance }, 'owner');
  res.status(201).json({ drawer, transaction: tx, session: offlineSession });
});

app.post('/api/owner/drawer/transaction', requireAuth, requirePower('canManageDrawer'), (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      type: z.enum(['opening_balance', 'owner_add', 'expense_withdrawal', 'reconciliation']),
      amount: z.number().min(0).max(1000000),
      reason: z.string().trim().min(2).max(200),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a valid amount and reason.' });
    return;
  }

  const now = Date.now();
  const currentExpected = getExpectedCashBalance();
  let tx: CashDrawerTransaction;

  if (parsed.data.type === 'reconciliation') {
    const actualCounted = round2(parsed.data.amount);
    const discrepancy = round2(actualCounted - currentExpected);
    tx = {
      id: genId('DRW'),
      type: 'reconciliation',
      amount: 0,
      expectedBalanceAfter: currentExpected,
      actualCounted,
      discrepancy,
      actorUserId: req.auth!.id,
      actorName: req.auth!.displayName,
      actorRole: req.auth!.role,
      reason: parsed.data.reason,
      createdAt: now,
    };
    if (Math.abs(discrepancy) > 0.01) {
      addOwnerAlert({
        type: 'cash_discrepancy',
        title: `Cash drawer discrepancy: ${discrepancy >= 0 ? '+' : ''}₹${discrepancy.toFixed(2)}`,
        message: `Expected ₹${currentExpected.toFixed(2)}, counted ₹${actualCounted.toFixed(2)}. Note: ${parsed.data.reason}`,
        amount: discrepancy,
      });
    }
  } else {
    const signedAmount =
      parsed.data.type === 'expense_withdrawal'
        ? -round2(parsed.data.amount)
        : round2(parsed.data.amount);
    tx = {
      id: genId('DRW'),
      type: parsed.data.type,
      amount: signedAmount,
      expectedBalanceAfter: round2(currentExpected + signedAmount),
      actorUserId: req.auth!.id,
      actorName: req.auth!.displayName,
      actorRole: req.auth!.role,
      reason: parsed.data.reason,
      createdAt: now,
    };
  }

  store.drawerTransactions.unshift(tx);
  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: `Drawer: ${parsed.data.type.replace('_', ' ')}`,
    details: `${parsed.data.reason} (₹${parsed.data.amount.toFixed(2)})`,
  });

  saveStore(store);
  res.status(201).json({ drawer: buildDrawerSummary(), transaction: tx });
});

app.post('/api/owner/payments/:id/refund', requireAuth, requirePower('canApproveRefunds'), (req: AuthedRequest, res) => {
  const id = String(req.params.id || '').trim();
  const parsed = z
    .object({
      reason: z.string().trim().min(2).max(200),
      method: z.enum(['Cash', 'UPI']).default('Cash'),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide a refund reason.' });
    return;
  }

  const payment = store.payments.find((p) => p.id === id);
  if (!payment) {
    res.status(404).json({ error: 'Payment record not found.' });
    return;
  }
  if (payment.status === 'Refunded') {
    res.status(409).json({ error: 'Payment is already refunded.' });
    return;
  }

  const now = Date.now();
  payment.status = 'Refunded';
  payment.refundedAt = now;
  payment.refundedByUserId = req.auth!.id;
  payment.refundedByName = req.auth!.displayName;
  payment.refundReason = parsed.data.reason;
  payment.refundMethod = parsed.data.method;

  if (parsed.data.method === 'Cash') {
    const newExpected = round2(getExpectedCashBalance() - payment.amount);
    store.drawerTransactions.unshift({
      id: genId('DRW'),
      type: 'cash_refund',
      amount: -payment.amount,
      expectedBalanceAfter: newExpected,
      actorUserId: req.auth!.id,
      actorName: req.auth!.displayName,
      actorRole: req.auth!.role,
      reason: `Cash refund for ${payment.receiptId}: ${parsed.data.reason}`,
      relatedSessionId: payment.sessionId,
      relatedReceiptId: payment.receiptId,
      relatedPaymentId: payment.id,
      createdAt: now,
    });
  }

  const session = store.sessions.find((s) => s.id === payment.sessionId);
  if (session) {
    Object.assign(session, getEffectivePaymentSummary(session));
    broadcastSessionUpdate(session);
  }

  addOwnerAlert({
    type: 'refund',
    title: `Refund approved: ₹${payment.amount.toFixed(2)}`,
    message: `${payment.receiptId} refunded via ${parsed.data.method}. Reason: ${parsed.data.reason}`,
    sessionId: payment.sessionId,
    stationName: payment.stationName,
    amount: payment.amount,
  });

  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Refund Approved',
    details: `Refunded ₹${payment.amount.toFixed(2)} (${parsed.data.method}) for ${payment.receiptId}: ${parsed.data.reason}`,
    stationId: payment.stationId,
    stationName: payment.stationName,
    sessionId: payment.sessionId,
  });

  saveStore(store);
  res.json({ payment, session, drawer: buildDrawerSummary() });
});

// ==================================================
// TABLE & PS5 MANAGEMENT
// ==================================================

const stationCreateSchema = z.object({
  category: z.enum(['Table', 'PS5']),
  subType: z.enum(['Pool', 'Regent', 'Royal', 'PS5']),
  number: z.number().int().min(1).max(999),
  name: z.string().trim().min(2).max(60).optional(),
  hourlyRate: z.number().positive().max(10000).optional(),
  minimumCharge: z.number().min(0).max(10000).optional(),
  ps5TwoPlayerHourlyRate: z.number().positive().max(10000).optional(),
  ps5TwoPlayerMinCharge: z.number().min(0).max(10000).optional(),
  ps5FourPlayerHourlyRate: z.number().positive().max(10000).optional(),
  ps5FourPlayerMinCharge: z.number().min(0).max(10000).optional(),
  status: z.enum(['Available', 'Out of service']).optional(),
});

app.post('/api/owner/stations', requireAuth, requirePower('canManageTables'), (req: AuthedRequest, res) => {
  const parsed = stationCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid table/PS5 configuration.' });
    return;
  }
  const d = parsed.data;
  const isPs5 = d.category === 'PS5';
  const subType: TableSubType | 'PS5' = isPs5 ? 'PS5' : d.subType === 'PS5' ? 'Pool' : d.subType;
  const defaultName = isPs5 ? `PS5 Station ${d.number}` : `${subType} Table ${d.number}`;
  const idPrefix = isPs5 ? 'PS5' : subType === 'Pool' ? 'TBL-P' : subType === 'Regent' ? 'TBL-RG' : 'TBL-RY';
  let candidateId = `${idPrefix}${String(d.number).padStart(2, '0')}`;
  if (store.stations.some((s) => s.id === candidateId)) {
    candidateId = `${idPrefix}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  }
  const defaultRates: Record<string, { hr: number; min: number }> = {
    Pool: { hr: 100, min: 30 },
    Regent: { hr: 150, min: 50 },
    Royal: { hr: 200, min: 75 },
    PS5: { hr: 120, min: 40 },
  };
  const now = Date.now();
  const station: Station = {
    id: candidateId,
    name: d.name || defaultName,
    number: d.number,
    category: d.category,
    subType,
    hourlyRate: round2(d.ps5TwoPlayerHourlyRate ?? d.hourlyRate ?? defaultRates[subType].hr),
    minimumCharge: round2(d.ps5TwoPlayerMinCharge ?? d.minimumCharge ?? defaultRates[subType].min),
    ...(isPs5
      ? {
          ps5TwoPlayerHourlyRate: round2(d.ps5TwoPlayerHourlyRate ?? 120),
          ps5TwoPlayerMinCharge: round2(d.ps5TwoPlayerMinCharge ?? 40),
          ps5FourPlayerHourlyRate: round2(d.ps5FourPlayerHourlyRate ?? 200),
          ps5FourPlayerMinCharge: round2(d.ps5FourPlayerMinCharge ?? 60),
        }
      : {}),
    qrToken: genQrToken(),
    status: d.status || 'Available',
    active: true,
    currentSessionId: null,
    imageKey: isPs5 ? 'ps5' : subType === 'Pool' ? 'pool' : 'snooker',
    createdAt: now,
    updatedAt: now,
  };
  store.stations.push(station);
  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: isPs5 ? 'PS5 Station Added' : 'Table Added',
    details: `Added ${station.name} (${station.id}) with unique QR code.`,
    stationId: station.id,
    stationName: station.name,
  });
  saveStore(store);
  broadcastStationsUpdate();
  res.status(201).json({ station });
});

app.patch('/api/owner/stations/:id', requireAuth, requirePower('canManageTables'), (req: AuthedRequest, res) => {
  const id = String(req.params.id || '').trim();
  const station = store.stations.find((s) => s.id === id);
  if (!station) {
    res.status(404).json({ error: 'Station not found.' });
    return;
  }
  const parsed = z
    .object({
      name: z.string().trim().min(2).max(60).optional(),
      number: z.number().int().min(1).max(999).optional(),
      hourlyRate: z.number().positive().max(10000).optional(),
      minimumCharge: z.number().min(0).max(10000).optional(),
      ps5TwoPlayerHourlyRate: z.number().positive().max(10000).optional(),
      ps5TwoPlayerMinCharge: z.number().min(0).max(10000).optional(),
      ps5FourPlayerHourlyRate: z.number().positive().max(10000).optional(),
      ps5FourPlayerMinCharge: z.number().min(0).max(10000).optional(),
      status: z.enum(['Available', 'Out of service']).optional(),
      active: z.boolean().optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid station update values.' });
    return;
  }
  const d = parsed.data;
  if (d.active === false && station.currentSessionId) {
    res.status(409).json({ error: 'End or settle the current session before deactivating.' });
    return;
  }
  if (d.status && station.currentSessionId && station.status !== d.status) {
    res.status(409).json({ error: 'Cannot change status while a session is active or pending.' });
    return;
  }
  if (d.name !== undefined) station.name = d.name;
  if (d.number !== undefined) station.number = d.number;
  if (d.hourlyRate !== undefined) station.hourlyRate = round2(d.hourlyRate);
  if (d.minimumCharge !== undefined) station.minimumCharge = round2(d.minimumCharge);
  if (station.category === 'PS5') {
    if (d.ps5TwoPlayerHourlyRate !== undefined) {
      station.ps5TwoPlayerHourlyRate = round2(d.ps5TwoPlayerHourlyRate);
      station.hourlyRate = station.ps5TwoPlayerHourlyRate;
    }
    if (d.ps5TwoPlayerMinCharge !== undefined) {
      station.ps5TwoPlayerMinCharge = round2(d.ps5TwoPlayerMinCharge);
      station.minimumCharge = station.ps5TwoPlayerMinCharge;
    }
    if (d.ps5FourPlayerHourlyRate !== undefined) {
      station.ps5FourPlayerHourlyRate = round2(d.ps5FourPlayerHourlyRate);
    }
    if (d.ps5FourPlayerMinCharge !== undefined) {
      station.ps5FourPlayerMinCharge = round2(d.ps5FourPlayerMinCharge);
    }
  }
  if (d.status !== undefined) station.status = d.status as StationStatus;
  if (d.active !== undefined) station.active = d.active;
  station.updatedAt = Date.now();

  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Station Updated',
    details: `Updated ${station.name} (${station.id}) pricing/status.`,
    stationId: station.id,
    stationName: station.name,
  });
  saveStore(store);
  broadcastStationsUpdate();
  res.json({ station });
});

app.post('/api/owner/stations/:id/regenerate-qr', requireAuth, requireRole('dev', 'owner'), (req: AuthedRequest, res) => {
  const id = String(req.params.id || '').trim();
  const station = store.stations.find((s) => s.id === id);
  if (!station) {
    res.status(404).json({ error: 'Station not found.' });
    return;
  }
  station.qrToken = genQrToken();
  station.updatedAt = Date.now();
  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'QR Code Regenerated',
    details: `Generated a new unique QR code for ${station.name}.`,
    stationId: station.id,
    stationName: station.name,
  });
  saveStore(store);
  res.json({ station });
});

app.delete('/api/owner/stations/:id', requireAuth, requireRole('dev', 'owner'), (req: AuthedRequest, res) => {
  const id = String(req.params.id || '').trim();
  const idx = store.stations.findIndex((s) => s.id === id);
  if (idx === -1) {
    res.status(404).json({ error: 'Station not found.' });
    return;
  }
  const station = store.stations[idx];
  const blockingSession = store.sessions.find(
    (ses) =>
      ses.stationId === id &&
      (ses.state === 'waiting_approval' ||
        ses.state === 'active' ||
        ses.state === 'waiting_end_approval' ||
        (ses.state === 'ended' && !ses.closedAsUnpaid && ses.outstandingBalance > 0.01)),
  );
  if (station.currentSessionId || blockingSession) {
    res.status(409).json({
      error: `Cannot delete ${station.name} while a game or pending payment is still active. Finish or close the session first.`,
    });
    return;
  }

  store.stations.splice(idx, 1);
  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Station Deleted',
    details: `Deleted ${station.category} "${station.name}" (${station.id}). Past game history and receipts were preserved.`,
    stationId: station.id,
    stationName: station.name,
  });
  saveStore(store);
  broadcastStationsUpdate();
  res.json({ deletedId: station.id, name: station.name });
});

// ==================================================
// STAFF ACCOUNTS, GRANULAR POWERS & OWNER/ADMIN APPROVAL QUEUE
// ==================================================

const permissionsSchema = z
  .object({
    canApproveStart: z.boolean().optional(),
    canApproveEnd: z.boolean().optional(),
    canCollectCash: z.boolean().optional(),
    canCloseUnpaid: z.boolean().optional(),
    canViewQr: z.boolean().optional(),
    canViewHistory: z.boolean().optional(),
    canManageDrawer: z.boolean().optional(),
    canManageTables: z.boolean().optional(),
    canViewFinancials: z.boolean().optional(),
    canApproveRefunds: z.boolean().optional(),
    canManageStaff: z.boolean().optional(),
  })
  .optional();

// Create a staff account directly with customizable powers
app.post('/api/owner/staff', requireAuth, requirePower('canManageStaff'), (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._@-]+$/),
      displayName: z.string().trim().min(2).max(60),
      password: z.string().min(6).max(128),
      permissions: permissionsSchema,
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide username (3+ chars), name, and password (6+ chars).' });
    return;
  }
  const normalized = parsed.data.username.toLowerCase();
  if (store.users.some((u) => u.username.toLowerCase() === normalized)) {
    res.status(409).json({ error: 'Username is already taken.' });
    return;
  }

  const { salt, hash } = hashPassword(parsed.data.password);
  const now = Date.now();
  const staff: StoredUser = {
    id: genId('STF'),
    username: normalized,
    displayName: parsed.data.displayName,
    role: 'staff',
    permissions: normalizePermissions('staff', parsed.data.permissions),
    passwordSalt: salt,
    passwordHash: hash,
    active: true,
    createdAt: now,
    lastLoginAt: null,
    approvedByName: req.auth!.displayName,
  };
  store.users.push(staff);

  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Staff Account Created',
    details: `Created staff account for ${staff.displayName} (${staff.username}) with custom permissions.`,
  });

  saveStore(store);
  res.status(201).json({ staff: toPublicUser(staff) });
});

// Update staff/owner status, displayName, password, or granular powers
app.patch('/api/owner/staff/:id', requireAuth, requirePower('canManageStaff'), (req: AuthedRequest, res) => {
  const id = String(req.params.id || '').trim();
  const user = store.users.find((u) => u.id === id);
  if (!user) {
    res.status(404).json({ error: 'Account not found.' });
    return;
  }
  // Protect dev accounts and require dev/owner to touch owner accounts
  if (user.role === 'dev' && req.auth!.role !== 'dev') {
    res.status(403).json({ error: 'Only a Dev account can modify a Dev account.' });
    return;
  }
  if (user.role === 'owner' && !isDevOrOwner(req.auth!.role)) {
    res.status(403).json({ error: 'Only Dev or Owner accounts can modify an Owner account.' });
    return;
  }

  const parsed = z
    .object({
      active: z.boolean().optional(),
      displayName: z.string().trim().min(2).max(60).optional(),
      newPassword: z.string().min(6).max(128).optional(),
      permissions: permissionsSchema,
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid account update payload.' });
    return;
  }
  if (parsed.data.active !== undefined && user.role !== 'dev') {
    user.active = parsed.data.active;
  }
  if (parsed.data.displayName !== undefined) user.displayName = parsed.data.displayName;
  if (parsed.data.permissions && user.role === 'staff') {
    user.permissions = normalizePermissions('staff', {
      ...user.permissions,
      ...parsed.data.permissions,
    });
  }
  if (parsed.data.newPassword) {
    const { salt, hash } = hashPassword(parsed.data.newPassword);
    user.passwordSalt = salt;
    user.passwordHash = hash;
  }

  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: parsed.data.newPassword
      ? 'Account Password Reset'
      : parsed.data.permissions
        ? 'Account Powers Updated'
        : 'Account Updated',
    details: `Updated ${user.displayName} (${user.username}, role: ${user.role}).`,
  });

  saveStore(store);
  res.json({ staff: toPublicUser(user) });
});

// Request creation of a new Owner/Admin account (ALWAYS requires approval by dev or owner)
app.post('/api/owner/accounts/request-owner', requireAuth, requireRole('dev', 'owner'), (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      username: z.string().trim().min(3).max(40).regex(/^[a-zA-Z0-9._@-]+$/),
      displayName: z.string().trim().min(2).max(60),
      password: z.string().min(6).max(128),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Provide username (3+ chars), name, and password (6+ chars).' });
    return;
  }
  const normalized = parsed.data.username.toLowerCase();
  if (store.users.some((u) => u.username.toLowerCase() === normalized)) {
    res.status(409).json({ error: 'Username is already registered.' });
    return;
  }
  if (
    store.accountRequests.some(
      (r) => r.username.toLowerCase() === normalized && r.status === 'pending',
    )
  ) {
    res.status(409).json({ error: 'An approval request for this username is already pending.' });
    return;
  }

  const { salt, hash } = hashPassword(parsed.data.password);
  const now = Date.now();
  const requestRecord: StoredAccountRequest = {
    id: genId('REQ'),
    username: normalized,
    displayName: parsed.data.displayName,
    requestedRole: 'owner',
    requestedByUserId: req.auth!.id,
    requestedByName: req.auth!.displayName,
    requestedByRole: req.auth!.role,
    status: 'pending',
    passwordSalt: salt,
    passwordHash: hash,
    createdAt: now,
  };
  store.accountRequests.unshift(requestRecord);

  addOwnerAlert({
    type: 'account_request',
    title: `New Owner/Admin account requested`,
    message: `${req.auth!.displayName} (${req.auth!.role}) requested a new Owner account for ${requestRecord.displayName} (@${requestRecord.username}). Dev or Owner approval required.`,
  });

  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Owner Account Requested',
    details: `Submitted pending Owner/Admin account request for ${requestRecord.displayName} (@${requestRecord.username}).`,
  });

  saveStore(store);
  broadcastEvent('alert:owner', { alert: store.ownerAlerts[0] }, 'owner');
  res.status(201).json({ request: toPublicRequest(requestRecord) });
});

// Approve pending Owner/Admin account request (ONLY dev or owner can approve)
app.post('/api/owner/accounts/:id/approve', requireAuth, requireRole('dev', 'owner'), (req: AuthedRequest, res) => {
  const id = String(req.params.id || '').trim();
  const reqRec = store.accountRequests.find((r) => r.id === id);
  if (!reqRec) {
    res.status(404).json({ error: 'Account request not found.' });
    return;
  }
  if (reqRec.status !== 'pending') {
    res.status(409).json({ error: 'This request has already been reviewed.' });
    return;
  }
  if (store.users.some((u) => u.username.toLowerCase() === reqRec.username.toLowerCase())) {
    reqRec.status = 'rejected';
    reqRec.reviewNote = 'Username already exists';
    saveStore(store);
    res.status(409).json({ error: 'Username already exists.' });
    return;
  }

  const now = Date.now();
  const newOwner: StoredUser = {
    id: genId('OWN'),
    username: reqRec.username,
    displayName: reqRec.displayName,
    role: 'owner',
    permissions: { ...FULL_PERMISSIONS },
    passwordSalt: reqRec.passwordSalt,
    passwordHash: reqRec.passwordHash,
    active: true,
    createdAt: now,
    lastLoginAt: null,
    approvedByName: `${req.auth!.displayName} (${req.auth!.role})`,
  };
  store.users.push(newOwner);

  reqRec.status = 'approved';
  reqRec.reviewedByName = `${req.auth!.displayName} (${req.auth!.role})`;
  reqRec.reviewedAt = now;

  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Owner Account Approved',
    details: `Approved new Owner/Admin account ${newOwner.displayName} (@${newOwner.username}).`,
  });

  saveStore(store);
  res.json({ staff: toPublicUser(newOwner), request: toPublicRequest(reqRec) });
});

app.post('/api/owner/accounts/:id/reject', requireAuth, requireRole('dev', 'owner'), (req: AuthedRequest, res) => {
  const id = String(req.params.id || '').trim();
  const reqRec = store.accountRequests.find((r) => r.id === id);
  if (!reqRec || reqRec.status !== 'pending') {
    res.status(404).json({ error: 'Pending account request not found.' });
    return;
  }
  const now = Date.now();
  reqRec.status = 'rejected';
  reqRec.reviewedByName = `${req.auth!.displayName} (${req.auth!.role})`;
  reqRec.reviewedAt = now;
  reqRec.reviewNote = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 160) : 'Rejected';

  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Owner Account Rejected',
    details: `Rejected Owner/Admin account request for @${reqRec.username}.`,
  });

  saveStore(store);
  res.json({ request: toPublicRequest(reqRec) });
});

app.patch('/api/owner/settings', requireAuth, requireRole('dev', 'owner'), (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      clubName: z.string().trim().min(2).max(80).optional(),
      upiVpa: z.string().trim().min(3).max(80).optional(),
      address: z.string().trim().max(180).optional(),
      phone: z.string().trim().max(30).optional(),
    })
    .safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid settings payload.' });
    return;
  }
  Object.assign(store.settings, parsed.data);
  logActivity({
    actorUserId: req.auth!.id,
    actorName: req.auth!.displayName,
    actorRole: req.auth!.role,
    action: 'Club Settings Updated',
    details: `Updated club profile & UPI settings.`,
  });
  saveStore(store);
  res.json({ settings: { ...store.settings, gatewayMode: GATEWAY_MODE } });
});

app.post('/api/owner/alerts/:id/ack', requireAuth, requireRole('dev', 'owner'), (req, res) => {
  const id = String(req.params.id || '').trim();
  const alert = store.ownerAlerts.find((a) => a.id === id);
  if (alert) {
    alert.acknowledged = true;
    saveStore(store);
  }
  res.json({ ok: true });
});

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found.' });
});

async function startServer(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`The Royal Break server running on http://localhost:${PORT} (gateway: ${GATEWAY_MODE})`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
