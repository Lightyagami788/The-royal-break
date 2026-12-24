import type {
  AccountApprovalRequest,
  ActivityLog,
  AuthUser,
  CashDrawerTransaction,
  DrawerSummary,
  FinancialReport,
  GameSession,
  OwnerAlert,
  PS5PlayerMode,
  PaymentRecord,
  PublicClubInfo,
  PublicStationView,
  StaffAccountPublic,
  StaffPermissions,
  Station,
  StationCategory,
  TableSubType,
} from '../types';

let authToken: string | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }
  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data: unknown = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text || 'Unexpected server response' };
  }
  if (!res.ok) {
    const errMsg =
      typeof data === 'object' && data && 'error' in data
        ? String((data as { error: unknown }).error)
        : `Request failed (${res.status})`;
    throw new Error(errMsg);
  }
  return data as T;
}

export const api = {
  getPublicInfo: () => apiFetch<PublicClubInfo>('/api/public/info'),
  getServerTime: () => apiFetch<{ serverTime: number }>('/api/time'),
  getPublicStation: (id: string, token?: string) =>
    apiFetch<{
      serverTime: number;
      station: PublicStationView;
      qrVerified: boolean;
      currentSession: GameSession | null;
    }>(`/api/public/station/${encodeURIComponent(id)}${token ? `?token=${encodeURIComponent(token)}` : ''}`),

  getPublicSession: (id: string) =>
    apiFetch<{ serverTime: number; session: GameSession; payments: PaymentRecord[] }>(
      `/api/public/sessions/${encodeURIComponent(id)}`,
    ),

  requestGame: (payload: {
    stationId: string;
    qrToken?: string;
    playerMode?: PS5PlayerMode;
    customerName?: string;
    customerPhone?: string;
  }) =>
    apiFetch<{ serverTime: number; session: GameSession; station: PublicStationView }>(
      '/api/public/sessions/request',
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  requestEndGameCustomer: (sessionId: string) =>
    apiFetch<{ serverTime: number; session: GameSession }>(
      `/api/public/sessions/${encodeURIComponent(sessionId)}/request-end`,
      { method: 'POST' },
    ),

  createUpiOrder: (sessionId: string, amount?: number) =>
    apiFetch<{
      mode: 'live' | 'sandbox';
      keyId?: string;
      orderId: string;
      amount: number;
      amountPaise: number;
      currency: string;
      upiVpa: string;
      receiptId: string;
    }>('/api/payments/upi/create-order', {
      method: 'POST',
      body: JSON.stringify({ sessionId, ...(amount ? { amount } : {}) }),
    }),

  authorizeSandboxUpi: (orderId: string) =>
    apiFetch<{ orderId: string; paymentId: string; signature: string }>(
      '/api/payments/upi/sandbox-authorize',
      { method: 'POST', body: JSON.stringify({ orderId }) },
    ),

  verifyUpiPayment: (payload: {
    sessionId: string;
    orderId: string;
    paymentId: string;
    signature: string;
  }) =>
    apiFetch<{ serverTime: number; payment: PaymentRecord; session: GameSession }>(
      '/api/payments/upi/verify',
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  // Auth
  setupOwner: (payload: { username: string; displayName: string; password: string }) =>
    apiFetch<{ token: string; user: AuthUser }>('/api/auth/setup-owner', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  login: (payload: { username: string; password: string }) =>
    apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  me: () => apiFetch<{ user: AuthUser }>('/api/auth/me'),

  // Console
  getAdminOverview: () =>
    apiFetch<{
      serverTime: number;
      stations: (Station | PublicStationView)[];
      pendingRequests: GameSession[];
      pendingEndRequests: GameSession[];
      activeSessions: GameSession[];
      paymentPendingSessions: GameSession[];
      unpaidSessions: GameSession[];
      recentSessions: GameSession[];
      recentPayments: PaymentRecord[];
      staffSummary: {
        myTodayCash: number;
        todayUpiTotal: number;
        pendingRequestsCount: number;
        activeGamesCount: number;
      };
      settings: {
        clubName: string;
        upiVpa: string;
        address: string;
        phone: string;
        gatewayMode: 'live' | 'sandbox';
      };
      drawer?: DrawerSummary;
      staff?: StaffAccountPublic[];
      accountRequests?: AccountApprovalRequest[];
      activityLogs?: ActivityLog[];
      ownerAlerts?: OwnerAlert[];
      todayReport?: FinancialReport;
    }>('/api/admin/overview'),

  approveSession: (id: string) =>
    apiFetch<{ serverTime: number; session: GameSession }>(
      `/api/admin/sessions/${encodeURIComponent(id)}/approve`,
      { method: 'POST' },
    ),

  rejectSession: (id: string, reason?: string) =>
    apiFetch<{ serverTime: number; session: GameSession }>(
      `/api/admin/sessions/${encodeURIComponent(id)}/reject`,
      { method: 'POST', body: JSON.stringify({ reason }) },
    ),

  approveEndSession: (id: string) =>
    apiFetch<{ serverTime: number; session: GameSession }>(
      `/api/admin/sessions/${encodeURIComponent(id)}/approve-end`,
      { method: 'POST' },
    ),

  rejectEndSession: (id: string) =>
    apiFetch<{ serverTime: number; session: GameSession }>(
      `/api/admin/sessions/${encodeURIComponent(id)}/reject-end`,
      { method: 'POST' },
    ),

  startWalkinSession: (payload: {
    stationId: string;
    playerMode?: PS5PlayerMode;
    customerName?: string;
    customerPhone?: string;
  }) =>
    apiFetch<{ serverTime: number; session: GameSession }>(
      '/api/admin/sessions/start-walkin',
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  endSessionAdmin: (id: string) =>
    apiFetch<{ serverTime: number; session: GameSession }>(
      `/api/admin/sessions/${encodeURIComponent(id)}/end`,
      { method: 'POST' },
    ),

  closeSessionUnpaid: (id: string, note?: string) =>
    apiFetch<{ serverTime: number; session: GameSession }>(
      `/api/admin/sessions/${encodeURIComponent(id)}/close-unpaid`,
      { method: 'POST', body: JSON.stringify({ note }) },
    ),

  recordCashPayment: (id: string, payload: { amount: number; note?: string }) =>
    apiFetch<{
      serverTime: number;
      payment: PaymentRecord;
      session: GameSession;
      changeDue: number;
      drawerTx: CashDrawerTransaction;
    }>(`/api/admin/sessions/${encodeURIComponent(id)}/pay-cash`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Financials
  getReports: (period: string, from?: string, to?: string) => {
    const qs = new URLSearchParams({ period });
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    return apiFetch<FinancialReport>(`/api/owner/reports?${qs.toString()}`);
  },

  // Drawer
  setOpeningBalance: (payload: { amount: number; reason?: string }) =>
    apiFetch<{ drawer: DrawerSummary }>('/api/owner/drawer/set-opening', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  addOfflineGame: (payload: {
    stationId?: string;
    stationName: string;
    category: StationCategory;
    customerName?: string;
    durationMinutes?: number;
    amount: number;
    note?: string;
  }) =>
    apiFetch<{ drawer: DrawerSummary; transaction: CashDrawerTransaction; session: GameSession }>(
      '/api/owner/drawer/offline-game',
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  addDrawerTx: (payload: {
    type: 'opening_balance' | 'owner_add' | 'expense_withdrawal' | 'reconciliation';
    amount: number;
    reason: string;
  }) =>
    apiFetch<{ drawer: DrawerSummary; transaction: CashDrawerTransaction }>(
      '/api/owner/drawer/transaction',
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  refundPayment: (paymentId: string, payload: { reason: string; method: 'Cash' | 'UPI' }) =>
    apiFetch<{ payment: PaymentRecord; session: GameSession; drawer: DrawerSummary }>(
      `/api/owner/payments/${encodeURIComponent(paymentId)}/refund`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  // Stations
  createStation: (payload: {
    category: StationCategory;
    subType: TableSubType | 'PS5';
    number: number;
    name?: string;
    hourlyRate?: number;
    minimumCharge?: number;
    ps5TwoPlayerHourlyRate?: number;
    ps5TwoPlayerMinCharge?: number;
    ps5FourPlayerHourlyRate?: number;
    ps5FourPlayerMinCharge?: number;
    status?: 'Available' | 'Out of service';
  }) =>
    apiFetch<{ station: Station }>('/api/owner/stations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateStation: (
    id: string,
    payload: Partial<{
      name: string;
      number: number;
      hourlyRate: number;
      minimumCharge: number;
      ps5TwoPlayerHourlyRate: number;
      ps5TwoPlayerMinCharge: number;
      ps5FourPlayerHourlyRate: number;
      ps5FourPlayerMinCharge: number;
      status: 'Available' | 'Out of service';
      active: boolean;
    }>,
  ) =>
    apiFetch<{ station: Station }>(`/api/owner/stations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  regenerateQr: (id: string) =>
    apiFetch<{ station: Station }>(`/api/owner/stations/${encodeURIComponent(id)}/regenerate-qr`, {
      method: 'POST',
    }),

  deleteStation: (id: string) =>
    apiFetch<{ deletedId: string; name: string }>(`/api/owner/stations/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),

  // Staff & Account Approvals
  createStaff: (payload: {
    username: string;
    displayName: string;
    password: string;
    permissions?: Partial<StaffPermissions>;
  }) =>
    apiFetch<{ staff: StaffAccountPublic }>('/api/owner/staff', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateStaff: (
    id: string,
    payload: {
      active?: boolean;
      displayName?: string;
      newPassword?: string;
      permissions?: Partial<StaffPermissions>;
    },
  ) =>
    apiFetch<{ staff: StaffAccountPublic }>(`/api/owner/staff/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  requestOwnerAccount: (payload: { username: string; displayName: string; password: string }) =>
    apiFetch<{ request: AccountApprovalRequest }>('/api/owner/accounts/request-owner', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  approveAccountRequest: (id: string) =>
    apiFetch<{ staff: StaffAccountPublic; request: AccountApprovalRequest }>(
      `/api/owner/accounts/${encodeURIComponent(id)}/approve`,
      { method: 'POST' },
    ),

  rejectAccountRequest: (id: string, note?: string) =>
    apiFetch<{ request: AccountApprovalRequest }>(
      `/api/owner/accounts/${encodeURIComponent(id)}/reject`,
      { method: 'POST', body: JSON.stringify({ note }) },
    ),

  updateSettings: (payload: {
    clubName?: string;
    upiVpa?: string;
    address?: string;
    phone?: string;
  }) =>
    apiFetch<{
      settings: { clubName: string; upiVpa: string; address: string; phone: string; gatewayMode: 'live' | 'sandbox' };
    }>('/api/owner/settings', { method: 'PATCH', body: JSON.stringify(payload) }),

  ackAlert: (id: string) =>
    apiFetch<{ ok: boolean }>(`/api/owner/alerts/${encodeURIComponent(id)}/ack`, {
      method: 'POST',
    }),
};

export async function downloadReportCsv(period: string): Promise<void> {
  const headers: Record<string, string> = {};
  if (authToken) headers.Authorization = `Bearer ${authToken}`;
  const res = await fetch(`/api/owner/reports/export?period=${encodeURIComponent(period)}`, {
    headers,
  });
  if (!res.ok) throw new Error('Could not download report CSV.');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `the-royal-break-${period}-report.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
