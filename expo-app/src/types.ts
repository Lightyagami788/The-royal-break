export type StationCategory = 'Table' | 'PS5';
export type TableSubType = 'Pool' | 'Regent' | 'Royal';
export type PS5PlayerMode = '2P' | '4P';
export type UserRole = 'dev' | 'owner' | 'staff';

export type StationStatus =
  | 'Available'
  | 'Waiting for approval'
  | 'Occupied'
  | 'Waiting for close approval'
  | 'Payment pending'
  | 'Out of service';

export type SessionState =
  | 'waiting_approval'
  | 'active'
  | 'waiting_end_approval'
  | 'ended'
  | 'rejected';

export type PaymentStatus = 'Pending' | 'Paid' | 'Partially paid' | 'Unpaid' | 'Refunded';
export type PaymentMethod = 'UPI' | 'Cash' | 'Split' | 'None';

export interface StaffPermissions {
  canApproveStart: boolean;
  canApproveEnd: boolean;
  canCollectCash: boolean;
  canCloseUnpaid: boolean;
  canViewQr: boolean;
  canViewHistory: boolean;
  canManageDrawer: boolean;
  canManageTables: boolean;
  canViewFinancials: boolean;
  canApproveRefunds: boolean;
  canManageStaff: boolean;
}

export const DEFAULT_STAFF_PERMISSIONS: StaffPermissions = {
  canApproveStart: true,
  canApproveEnd: true,
  canCollectCash: true,
  canCloseUnpaid: true,
  canViewQr: true,
  canViewHistory: true,
  canManageDrawer: false,
  canManageTables: false,
  canViewFinancials: false,
  canApproveRefunds: false,
  canManageStaff: false,
};

export const FULL_PERMISSIONS: StaffPermissions = {
  canApproveStart: true,
  canApproveEnd: true,
  canCollectCash: true,
  canCloseUnpaid: true,
  canViewQr: true,
  canViewHistory: true,
  canManageDrawer: true,
  canManageTables: true,
  canViewFinancials: true,
  canApproveRefunds: true,
  canManageStaff: true,
};

export const PERMISSION_LABELS: { key: keyof StaffPermissions; label: string }[] = [
  { key: 'canApproveStart', label: 'Approve Start' },
  { key: 'canApproveEnd', label: 'Approve Close' },
  { key: 'canCollectCash', label: 'Collect Cash' },
  { key: 'canCloseUnpaid', label: 'Close Unpaid' },
  { key: 'canViewQr', label: 'View QRs' },
  { key: 'canViewHistory', label: 'History' },
  { key: 'canManageDrawer', label: 'Cash Drawer & Offline' },
  { key: 'canManageTables', label: 'Tables & PS5' },
  { key: 'canViewFinancials', label: 'Financials' },
  { key: 'canApproveRefunds', label: 'Refunds' },
  { key: 'canManageStaff', label: 'Manage Staff' },
];

export interface Station {
  id: string;
  name: string;
  number: number;
  category: StationCategory;
  subType: TableSubType | 'PS5';
  hourlyRate: number;
  minimumCharge: number;
  ps5TwoPlayerHourlyRate?: number;
  ps5TwoPlayerMinCharge?: number;
  ps5FourPlayerHourlyRate?: number;
  ps5FourPlayerMinCharge?: number;
  qrToken: string;
  status: StationStatus;
  active: boolean;
  currentSessionId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface GameSession {
  id: string;
  receiptId: string;
  stationId: string;
  stationName: string;
  category: StationCategory;
  subType: TableSubType | 'PS5';
  playerMode?: PS5PlayerMode;
  customerName: string;
  customerPhone: string;
  state: SessionState;
  hourlyRate: number;
  minimumCharge: number;
  requestedAt: number;
  approvedAt: number | null;
  approvedByName: string | null;
  startTime: number | null;
  endRequestedAt?: number | null;
  endTime: number | null;
  endApprovedByName?: string | null;
  durationSeconds: number;
  finalBill: number;
  amountPaid: number;
  outstandingBalance: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  closedAsUnpaid: boolean;
  closedUnpaidNote?: string;
  source?: 'app' | 'offline';
  remoteRequestId?: string;
  serverSessionId?: string;
}

export interface PaymentRecord {
  id: string;
  receiptId: string;
  sessionId: string;
  stationId: string;
  stationName: string;
  category: StationCategory;
  method: 'UPI' | 'Cash';
  amount: number;
  status: 'Paid' | 'Refunded';
  collectedByName: string;
  recordedAt: number;
  note?: string;
  source?: 'app' | 'offline';
}

export type DrawerTxType =
  | 'opening_balance'
  | 'customer_cash'
  | 'offline_game'
  | 'owner_add'
  | 'expense_withdrawal'
  | 'cash_refund';

export interface CashDrawerTransaction {
  id: string;
  type: DrawerTxType;
  amount: number;
  expectedBalanceAfter: number;
  actorName: string;
  reason: string;
  stationName?: string;
  customerName?: string;
  durationNote?: string;
  createdAt: number;
}

export interface StoredUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  permissions: StaffPermissions;
  salt: string;
  passwordHash: string;
  active: boolean;
  createdAt: number;
  lastLoginAt: number | null;
}

export interface AccountApprovalRequest {
  id: string;
  username: string;
  displayName: string;
  salt: string;
  passwordHash: string;
  requestedByName: string;
  requestedByRole: UserRole;
  status: 'pending' | 'approved' | 'rejected';
  reviewedByName?: string;
  reviewedAt?: number;
  createdAt: number;
}

export interface ClubSettings {
  clubName: string;
  upiVpa: string;
  address: string;
  phone: string;
  clubUrl?: string;
}

export interface SyncQueueItem {
  id: string;
  action: string;
  createdAt: number;
  payloadSummary: string;
}

export interface LocalDatabase {
  settings: ClubSettings;
  stations: Station[];
  sessions: GameSession[];
  payments: PaymentRecord[];
  drawerTransactions: CashDrawerTransaction[];
  users: StoredUser[];
  accountRequests: AccountApprovalRequest[];
  syncQueue: SyncQueueItem[];
  lastSyncedAt: number | null;
  counters: {
    sessionSeq: number;
    receiptSeq: number;
    paymentSeq: number;
    drawerSeq: number;
  };
}
