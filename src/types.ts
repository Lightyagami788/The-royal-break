export type StationCategory = 'Table' | 'PS5';

export type TableSubType = 'Pool' | 'Regent' | 'Royal';

export type PS5PlayerMode = '2P' | '4P';

export type StationStatus =
  | 'Available'
  | 'Waiting for approval'
  | 'Occupied'
  | 'Waiting for close approval'
  | 'Payment pending'
  | 'Out of service';

export type PaymentStatus =
  | 'Pending'
  | 'Paid'
  | 'Partially paid'
  | 'Unpaid'
  | 'Refunded';

export type PaymentMethod = 'UPI' | 'Cash' | 'Split' | 'None';

export type SessionState =
  | 'waiting_approval'
  | 'active'
  | 'waiting_end_approval'
  | 'ended'
  | 'rejected';

export type UserRole = 'dev' | 'owner' | 'staff';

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

export const PERMISSION_LABELS: { key: keyof StaffPermissions; label: string; desc: string }[] = [
  { key: 'canApproveStart', label: 'Approve Game Start', desc: 'Approve or reject incoming game requests & start walk-ins' },
  { key: 'canApproveEnd', label: 'Approve Game Close', desc: 'Approve or reject requests to end active games' },
  { key: 'canCollectCash', label: 'Collect Cash', desc: 'Record full or partial cash payments' },
  { key: 'canCloseUnpaid', label: 'Close as Unpaid', desc: 'Close a bill as unpaid & alert owner' },
  { key: 'canViewQr', label: 'View & Print QRs', desc: 'Access permanent table and PS5 QR codes' },
  { key: 'canViewHistory', label: 'History & Receipts', desc: 'View game history and print receipts' },
  { key: 'canManageDrawer', label: 'Cash Drawer & Offline Games', desc: 'View drawer balance and log offline cash games' },
  { key: 'canManageTables', label: 'Tables & PS5 Pricing', desc: 'Add/edit tables, PS5 stations, and rates' },
  { key: 'canViewFinancials', label: 'Financial Reports', desc: 'Access revenue dashboards and CSV exports' },
  { key: 'canApproveRefunds', label: 'Approve Refunds', desc: 'Issue cash or UPI refunds' },
  { key: 'canManageStaff', label: 'Manage Staff', desc: 'Create/deactivate staff accounts (cannot approve admins/owners)' },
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
  imageKey?: 'pool' | 'snooker' | 'ps5';
  createdAt: number;
  updatedAt: number;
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
  transactionId?: string;
  gatewayOrderId?: string;
  gatewayMode?: 'live' | 'sandbox';
  collectedByUserId: string | null;
  collectedByName: string;
  recordedAt: number;
  refundedAt?: number;
  refundedByUserId?: string;
  refundedByName?: string;
  refundReason?: string;
  refundMethod?: 'Cash' | 'UPI';
  note?: string;
  source?: 'app' | 'offline';
}

export interface GameSession {
  id: string;
  receiptId: string;
  stationId: string;
  stationName: string;
  stationNumber: number;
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
  approvedByUserId: string | null;
  approvedByName: string | null;
  rejectedAt: number | null;
  rejectedByName: string | null;
  rejectionReason?: string;
  startTime: number | null;
  endRequestedAt?: number | null;
  endRequestedByName?: string | null;
  endTime: number | null;
  endedByUserId: string | null;
  endedByName: string | null;
  endApprovedByUserId?: string | null;
  endApprovedByName?: string | null;
  durationSeconds: number;
  calculatedBill: number;
  finalBill: number;
  amountPaid: number;
  refundedAmount: number;
  outstandingBalance: number;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  lastTransactionId?: string;
  closedAsUnpaid: boolean;
  closedUnpaidAt?: number;
  closedUnpaidByName?: string;
  closedUnpaidNote?: string;
  notes?: string;
  source?: 'app' | 'offline';
}

export type DrawerTxType =
  | 'opening_balance'
  | 'customer_cash'
  | 'offline_game'
  | 'owner_add'
  | 'expense_withdrawal'
  | 'cash_refund'
  | 'reconciliation';

export interface CashDrawerTransaction {
  id: string;
  type: DrawerTxType;
  amount: number;
  expectedBalanceAfter: number;
  actualCounted?: number;
  discrepancy?: number;
  actorUserId: string;
  actorName: string;
  actorRole: UserRole;
  reason: string;
  stationName?: string;
  customerName?: string;
  durationNote?: string;
  relatedSessionId?: string;
  relatedReceiptId?: string;
  relatedPaymentId?: string;
  createdAt: number;
}

export interface ActivityLog {
  id: string;
  actorUserId: string;
  actorName: string;
  actorRole: UserRole | 'customer' | 'system';
  action: string;
  details: string;
  stationId?: string;
  stationName?: string;
  sessionId?: string;
  createdAt: number;
}

export interface OwnerAlert {
  id: string;
  type: 'unpaid_close' | 'cash_discrepancy' | 'refund' | 'account_request';
  title: string;
  message: string;
  sessionId?: string;
  stationName?: string;
  amount?: number;
  acknowledged: boolean;
  createdAt: number;
}

export interface StaffAccountPublic {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  permissions: StaffPermissions;
  active: boolean;
  createdAt: number;
  lastLoginAt: number | null;
  approvedByName?: string;
}

export interface AccountApprovalRequest {
  id: string;
  username: string;
  displayName: string;
  requestedRole: 'owner';
  requestedByUserId: string;
  requestedByName: string;
  requestedByRole: UserRole;
  status: 'pending' | 'approved' | 'rejected';
  reviewedByName?: string;
  reviewedAt?: number;
  reviewNote?: string;
  createdAt: number;
}

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  role: UserRole;
  permissions: StaffPermissions;
  email?: string;
}

export interface PublicClubInfo {
  clubName: string;
  upiVpa: string;
  address: string;
  phone: string;
  gatewayMode: 'live' | 'sandbox';
  needsOwnerSetup: boolean;
  ownerEnvManaged: boolean;
  serverTime: number;
  stations: PublicStationView[];
}

export interface PublicStationView {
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
  status: StationStatus;
  active: boolean;
  currentSessionId: string | null;
  imageKey?: 'pool' | 'snooker' | 'ps5';
}

export interface DrawerSummary {
  openingBalance: number;
  customerCashCollected: number;
  offlineGameCash: number;
  cashAdded: number;
  cashWithdrawals: number;
  cashRefunds: number;
  expectedCashBalance: number;
  lastActualCashBalance: number | null;
  lastDiscrepancy: number | null;
  lastReconciledAt: number | null;
  transactions: CashDrawerTransaction[];
}

export interface FinancialReport {
  rangeLabel: string;
  fromTs: number;
  toTs: number;
  totalCollectedRevenue: number;
  totalCashCollections: number;
  totalUpiCollections: number;
  totalRefunds: number;
  netCollectedRevenue: number;
  outstandingUnpaidBills: number;
  unpaidSessionCount: number;
  completedGamesCount: number;
  activeGamesCount: number;
  waitingRequestsCount: number;
  revenueByCategory: {
    Table: number;
    PS5: number;
  };
  revenueByStation: {
    stationId: string;
    stationName: string;
    category: StationCategory;
    sessions: number;
    collected: number;
    outstanding: number;
  }[];
  staffCollections: {
    userId: string;
    staffName: string;
    cashCollected: number;
    upiVerified: number;
    total: number;
    count: number;
  }[];
  dailyTrend: {
    date: string;
    cash: number;
    upi: number;
    total: number;
  }[];
  refunds: PaymentRecord[];
  cashDrawerDiscrepancies: CashDrawerTransaction[];
}
