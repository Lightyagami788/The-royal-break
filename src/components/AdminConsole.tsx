import {
  AlertTriangle,
  Banknote,
  BarChart3,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Gamepad2,
  History,
  LayoutGrid,
  LogOut,
  Play,
  QrCode,
  Settings,
  Square,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import {
  publishLiveStations,
  signInWithGoogleForBackup,
  subscribeFirebaseAuth,
  subscribeLiveRequests,
  updateLiveRequestDoc,
  type LiveRequestDoc,
} from '../lib/firebase';
import {
  calculateBillFromSeconds,
  formatCurrency,
  formatDuration,
  formatDurationReadable,
  getElapsedSeconds,
} from '../lib/billing';
import type {
  AccountApprovalRequest,
  ActivityLog,
  AuthUser,
  DrawerSummary,
  FinancialReport,
  GameSession,
  OwnerAlert,
  PS5PlayerMode,
  PaymentRecord,
  PublicStationView,
  StaffAccountPublic,
  StaffPermissions,
  Station,
  StationCategory,
} from '../types';
import { CashDrawerPanel } from './CashDrawerPanel';
import {
  ActivityLogsPanel,
  HistoryPanel,
  SetupSettingsPanel,
  StaffManagementPanel,
  StationsManagementPanel,
} from './ManagementPanels';
import { OwnerFinancials } from './OwnerFinancials';
import { QrCodeModal } from './QrCodeModal';
import { QrDirectoryPanel } from './QrDirectoryPanel';
import { stationStatusTone } from './StatusText';

type ConsoleTab =
  | 'floor'
  | 'qrs'
  | 'financials'
  | 'drawer'
  | 'stations'
  | 'history'
  | 'staff'
  | 'logs'
  | 'settings';

interface AdminConsoleProps {
  user: AuthUser;
  serverOffsetMs: number;
  realtimeTick: number;
  onLogout: () => void;
  onBackToCustomer: () => void;
}

export function AdminConsole({
  user,
  serverOffsetMs,
  realtimeTick,
  onLogout,
  onBackToCustomer,
}: AdminConsoleProps) {
  const isPrivileged = user.role === 'dev' || user.role === 'owner';
  const can = useCallback(
    (p: keyof StaffPermissions) => isPrivileged || Boolean(user.permissions?.[p]),
    [isPrivileged, user.permissions],
  );

  const [tab, setTab] = useState<ConsoleTab>('floor');
  const [mobileNavExpanded, setMobileNavExpanded] = useState(true);
  const [floorCategory, setFloorCategory] = useState<'All' | StationCategory>('All');
  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);

  const [stations, setStations] = useState<(Station | PublicStationView)[]>([]);
  const [pendingRequests, setPendingRequests] = useState<GameSession[]>([]);
  const [pendingEndRequests, setPendingEndRequests] = useState<GameSession[]>([]);
  const [activeSessions, setActiveSessions] = useState<GameSession[]>([]);
  const [paymentPendingSessions, setPaymentPendingSessions] = useState<GameSession[]>([]);
  const [unpaidSessions, setUnpaidSessions] = useState<GameSession[]>([]);
  const [recentSessions, setRecentSessions] = useState<GameSession[]>([]);
  const [recentPayments, setRecentPayments] = useState<PaymentRecord[]>([]);
  const [staffSummary, setStaffSummary] = useState({
    myTodayCash: 0,
    todayUpiTotal: 0,
    pendingRequestsCount: 0,
    activeGamesCount: 0,
  });
  const [drawer, setDrawer] = useState<DrawerSummary | null>(null);
  const [staffList, setStaffList] = useState<StaffAccountPublic[]>([]);
  const [accountRequests, setAccountRequests] = useState<AccountApprovalRequest[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLog[]>([]);
  const [ownerAlerts, setOwnerAlerts] = useState<OwnerAlert[]>([]);
  const [todayReport, setTodayReport] = useState<FinancialReport | null>(null);
  const [settings, setSettings] = useState({
    clubName: 'The Royal Break',
    upiVpa: 'theroyalbreak@upi',
    address: '',
    phone: '',
    gatewayMode: 'sandbox' as 'live' | 'sandbox',
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Cash payment collection modal
  const [cashModalSession, setCashModalSession] = useState<GameSession | null>(null);
  const [cashAmount, setCashAmount] = useState('');
  const [cashNote, setCashNote] = useState('');

  // Walk-in start modal
  const [walkinStation, setWalkinStation] = useState<(Station | PublicStationView) | null>(null);
  const [walkinName, setWalkinName] = useState('');
  const [walkinPhone, setWalkinPhone] = useState('');
  const [walkinMode, setWalkinMode] = useState<PS5PlayerMode>('2P');

  // Unpaid close modal
  const [unpaidTarget, setUnpaidTarget] = useState<GameSession | null>(null);
  const [unpaidNote, setUnpaidNote] = useState('');

  // Quick QR modal on Live Floor
  const [quickQrStation, setQuickQrStation] = useState<Station | null>(null);

  const [actionBusy, setActionBusy] = useState(false);

  // Two-device Mobile Live Sync state (Firestore bridge between Expo Go and web console)
  const [fbUserEmail, setFbUserEmail] = useState<string | null>(null);
  const [fbAuthReady, setFbAuthReady] = useState(false);
  const [liveSyncError, setLiveSyncError] = useState('');
  const [liveSyncBusy, setLiveSyncBusy] = useState(false);
  const liveRequestsRef = useRef<LiveRequestDoc[]>([]);
  const processingLiveIdsRef = useRef<Set<string>>(new Set());
  const lastStationsSigRef = useRef<string>('');
  const lastSessionSyncSigRef = useRef<Map<string, string>>(new Map());

  const loadOverview = useCallback(async () => {
    try {
      const data = await api.getAdminOverview();
      setStations(data.stations);
      setPendingRequests(data.pendingRequests);
      setPendingEndRequests(data.pendingEndRequests || []);
      setActiveSessions(data.activeSessions);
      setPaymentPendingSessions(data.paymentPendingSessions);
      setUnpaidSessions(data.unpaidSessions);
      setRecentSessions(data.recentSessions);
      setRecentPayments(data.recentPayments);
      setStaffSummary(data.staffSummary);
      setSettings(data.settings);
      if (data.drawer) setDrawer(data.drawer);
      if (data.staff) setStaffList(data.staff);
      if (data.accountRequests) setAccountRequests(data.accountRequests);
      if (data.activityLogs) setActivityLogs(data.activityLogs);
      if (data.ownerAlerts) setOwnerAlerts(data.ownerAlerts);
      if (data.todayReport) setTodayReport(data.todayReport);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load club console.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, realtimeTick]);

  useEffect(() => {
    const id = setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => clearInterval(id);
  }, [serverOffsetMs]);

  useEffect(() => {
    const unsub = subscribeFirebaseAuth((fbUser) => {
      setFbUserEmail(fbUser?.email || null);
      setFbAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Subscribe to live table/PS5 requests pushed from Expo Go mobile app
  useEffect(() => {
    if (!fbAuthReady || !fbUserEmail) return;
    const unsub = subscribeLiveRequests(
      async (docs) => {
        liveRequestsRef.current = docs;
        setLiveSyncError('');
        let changed = false;
        for (const reqDoc of docs) {
          if (processingLiveIdsRef.current.has(reqDoc.id)) continue;
          if (reqDoc.syncStatus === 'pending_start' && !reqDoc.serverSessionId) {
            processingLiveIdsRef.current.add(reqDoc.id);
            try {
              const res = await api.requestGame({
                stationId: reqDoc.stationId,
                playerMode: reqDoc.category === 'PS5' ? reqDoc.playerMode || '2P' : undefined,
                customerName: reqDoc.customerName,
              });
              await updateLiveRequestDoc(reqDoc.id, {
                serverSessionId: res.session.id,
                receiptId: res.session.receiptId,
                state: res.session.state,
                syncStatus: 'synced',
                hourlyRate: res.session.hourlyRate,
                minimumCharge: res.session.minimumCharge,
                paymentStatus: res.session.paymentStatus,
              });
              changed = true;
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Could not start request on web server.';
              await updateLiveRequestDoc(reqDoc.id, {
                syncStatus: 'error',
                syncError: msg.slice(0, 200),
              }).catch(() => {});
            } finally {
              processingLiveIdsRef.current.delete(reqDoc.id);
            }
          } else if (reqDoc.syncStatus === 'pending_end' && reqDoc.serverSessionId) {
            processingLiveIdsRef.current.add(reqDoc.id);
            try {
              const res = await api.requestEndGameCustomer(reqDoc.serverSessionId);
              await updateLiveRequestDoc(reqDoc.id, {
                state: res.session.state,
                syncStatus: 'synced',
                ...(res.session.endRequestedAt ? { endRequestedAtMs: res.session.endRequestedAt } : {}),
                finalBill: res.session.finalBill,
                outstandingBalance: res.session.outstandingBalance,
              });
              changed = true;
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Could not forward close request.';
              await updateLiveRequestDoc(reqDoc.id, {
                syncStatus: 'error',
                syncError: msg.slice(0, 200),
              }).catch(() => {});
            } finally {
              processingLiveIdsRef.current.delete(reqDoc.id);
            }
          }
        }
        if (changed) {
          loadOverview();
        }
      },
      (err) => {
        setLiveSyncError(
          err instanceof Error && err.message.includes('insufficient permissions')
            ? 'Please sign in with a verified Google account to enable mobile live sync.'
            : 'Mobile live sync temporarily paused.',
        );
      },
    );
    return () => unsub();
  }, [fbAuthReady, fbUserEmail, loadOverview]);

  // Mirror station availability/rates to Firestore whenever stations change
  useEffect(() => {
    if (!fbAuthReady || !fbUserEmail || stations.length === 0) return;
    const sig = JSON.stringify(
      stations.map((s) => [
        s.id,
        s.name,
        s.status,
        s.active,
        s.hourlyRate,
        s.minimumCharge,
        s.currentSessionId,
        s.ps5TwoPlayerHourlyRate,
        s.ps5FourPlayerHourlyRate,
      ]),
    );
    if (sig === lastStationsSigRef.current) return;
    lastStationsSigRef.current = sig;
    publishLiveStations(stations).catch(() => {
      // ignore transient network glitches; next change retries
      lastStationsSigRef.current = '';
    });
  }, [fbAuthReady, fbUserEmail, stations]);

  // Mirror server-side session updates back to matching Firestore liveRequests docs
  useEffect(() => {
    if (!fbAuthReady || !fbUserEmail || liveRequestsRef.current.length === 0) return;
    const allSessions = [
      ...pendingRequests,
      ...pendingEndRequests,
      ...activeSessions,
      ...paymentPendingSessions,
      ...unpaidSessions,
      ...recentSessions,
    ];
    const byId = new Map<string, GameSession>();
    for (const s of allSessions) {
      if (!byId.has(s.id)) byId.set(s.id, s);
    }
    for (const reqDoc of liveRequestsRef.current) {
      if (!reqDoc.serverSessionId || reqDoc.syncStatus !== 'synced') continue;
      const ses = byId.get(reqDoc.serverSessionId);
      if (!ses) continue;
      const sig = `${ses.state}|${ses.startTime}|${ses.endRequestedAt}|${ses.endTime}|${ses.durationSeconds}|${ses.finalBill}|${ses.amountPaid}|${ses.outstandingBalance}|${ses.paymentStatus}|${ses.approvedByName}`;
      if (lastSessionSyncSigRef.current.get(reqDoc.id) === sig) continue;
      lastSessionSyncSigRef.current.set(reqDoc.id, sig);
      updateLiveRequestDoc(reqDoc.id, {
        receiptId: ses.receiptId,
        state: ses.state,
        syncStatus: 'synced',
        ...(ses.startTime ? { startTimeMs: ses.startTime } : {}),
        ...(ses.endRequestedAt ? { endRequestedAtMs: ses.endRequestedAt } : {}),
        ...(ses.endTime ? { endTimeMs: ses.endTime } : {}),
        durationSeconds: ses.durationSeconds,
        finalBill: ses.finalBill,
        amountPaid: ses.amountPaid,
        outstandingBalance: ses.outstandingBalance,
        paymentStatus: ses.paymentStatus,
        ...(ses.approvedByName ? { approvedByName: ses.approvedByName } : {}),
      }).catch(() => {
        lastSessionSyncSigRef.current.delete(reqDoc.id);
      });
    }
  }, [
    fbAuthReady,
    fbUserEmail,
    pendingRequests,
    pendingEndRequests,
    activeSessions,
    paymentPendingSessions,
    unpaidSessions,
    recentSessions,
  ]);

  const handleConnectMobileSync = async () => {
    setLiveSyncBusy(true);
    setLiveSyncError('');
    try {
      const fbUser = await signInWithGoogleForBackup();
      setFbUserEmail(fbUser.email || null);
      flash(`Mobile live sync enabled (${fbUser.email || 'connected'}).`);
    } catch (err) {
      setLiveSyncError(
        err instanceof Error ? err.message : 'Could not connect Google account for live sync.',
      );
    } finally {
      setLiveSyncBusy(false);
    }
  };

  const flash = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(''), 3500);
  };

  const handleApprove = async (id: string) => {
    setActionBusy(true);
    setError('');
    try {
      await api.approveSession(id);
      flash('Game approved. Server timer started.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleReject = async (id: string) => {
    setActionBusy(true);
    setError('');
    try {
      await api.rejectSession(id, 'Declined by club desk');
      flash('Request rejected and station released.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reject failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleApproveEnd = async (id: string) => {
    setActionBusy(true);
    setError('');
    try {
      const res = await api.approveEndSession(id);
      flash(`Close approved. Final bill: ${formatCurrency(res.session.finalBill)}`);
      if (can('canCollectCash')) {
        setCashModalSession(res.session);
        setCashAmount(String(res.session.outstandingBalance.toFixed(2)));
      }
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not approve close.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRejectEnd = async (id: string) => {
    setActionBusy(true);
    setError('');
    try {
      await api.rejectEndSession(id);
      flash('Close declined. Game timer resumed.');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not resume game.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleEndSession = async (id: string) => {
    setActionBusy(true);
    setError('');
    try {
      const res = await api.endSessionAdmin(id);
      flash(`Session ended. Final bill: ${formatCurrency(res.session.finalBill)}`);
      if (can('canCollectCash')) {
        setCashModalSession(res.session);
        setCashAmount(String(res.session.outstandingBalance.toFixed(2)));
      }
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not end session.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCashSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cashModalSession) return;
    const amt = Number(cashAmount);
    if (!Number.isFinite(amt) || amt <= 0) {
      setError('Enter a valid cash amount.');
      return;
    }
    setActionBusy(true);
    setError('');
    try {
      const res = await api.recordCashPayment(cashModalSession.id, {
        amount: amt,
        note: cashNote.trim() || undefined,
      });
      const changeMsg = res.changeDue > 0 ? ` Return change: ${formatCurrency(res.changeDue)}.` : '';
      flash(`Cash recorded (${formatCurrency(res.payment.amount)}).${changeMsg}`);
      setCashModalSession(null);
      setCashAmount('');
      setCashNote('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cash recording failed.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleStartWalkin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!walkinStation) return;
    setActionBusy(true);
    setError('');
    try {
      await api.startWalkinSession({
        stationId: walkinStation.id,
        playerMode: walkinStation.category === 'PS5' ? walkinMode : undefined,
        customerName: walkinName.trim() || undefined,
        customerPhone: walkinPhone.trim() || undefined,
      });
      flash(`Started walk-in session on ${walkinStation.name}.`);
      setWalkinStation(null);
      setWalkinName('');
      setWalkinPhone('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start walk-in session.');
    } finally {
      setActionBusy(false);
    }
  };

  const handleCloseUnpaid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unpaidTarget) return;
    setActionBusy(true);
    setError('');
    try {
      await api.closeSessionUnpaid(unpaidTarget.id, unpaidNote.trim() || undefined);
      flash(`Closed ${unpaidTarget.receiptId} as unpaid. Owner alerted.`);
      setUnpaidTarget(null);
      setUnpaidNote('');
      await loadOverview();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not close session as unpaid.');
    } finally {
      setActionBusy(false);
    }
  };

  const unackedAlerts = ownerAlerts.filter((a) => !a.acknowledged);
  const pendingOwnerReqsCount = accountRequests.filter((r) => r.status === 'pending').length;
  const totalFloorQueue = pendingRequests.length + pendingEndRequests.length;

  const navItems: {
    id: ConsoleTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    visible: boolean;
    count?: number;
  }[] = [
    { id: 'floor', label: 'Live Floor', icon: LayoutGrid, visible: true, count: totalFloorQueue || undefined },
    { id: 'qrs', label: 'QR Codes', icon: QrCode, visible: can('canViewQr') },
    { id: 'financials', label: 'Financials', icon: BarChart3, visible: can('canViewFinancials') },
    { id: 'drawer', label: 'Cash Drawer', icon: Wallet, visible: can('canManageDrawer') },
    { id: 'stations', label: 'Tables & PS5', icon: Gamepad2, visible: can('canManageTables') },
    { id: 'history', label: 'History', icon: History, visible: can('canViewHistory') },
    {
      id: 'staff',
      label: 'Staff & Powers',
      icon: Users,
      visible: can('canManageStaff') || isPrivileged,
      count: isPrivileged && pendingOwnerReqsCount > 0 ? pendingOwnerReqsCount : undefined,
    },
    { id: 'logs', label: 'Activity Logs', icon: ClipboardList, visible: isPrivileged },
    { id: 'settings', label: 'Settings', icon: Settings, visible: isPrivileged },
  ];

  const visibleNav = navItems.filter((item) => item.visible);
  const activeNavItem = visibleNav.find((item) => item.id === tab) || visibleNav[0];
  const filteredFloorStations = stations.filter(
    (s) => s.active && (floorCategory === 'All' || s.category === floorCategory),
  );

  const roleLabel =
    user.role === 'dev'
      ? 'Dev Account'
      : user.role === 'owner'
        ? 'Owner / Admin'
        : 'Staff Account';

  return (
    <div className="mx-auto max-w-[1440px] px-3 py-4 sm:px-6 sm:py-6">
      <div className="grid gap-5 lg:grid-cols-[240px_1fr]">
        {/* Responsive Sidebar / Wrapping Navigation Menu */}
        <aside className="border border-[#194A35] bg-[#071911] p-3.5 sm:p-4 flex flex-col gap-4 h-fit lg:sticky lg:top-20">
          <div className="flex items-center justify-between gap-3 border-b border-[#194A35] pb-3">
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-[#D4AF37]">{roleLabel}</p>
              <p className="mt-0.5 font-medium text-[#F4F1E8] truncate text-sm">{user.displayName}</p>
              <p className="font-mono text-[11px] text-[#84968B]">@{user.username}</p>
            </div>
            <button
              type="button"
              onClick={() => setMobileNavExpanded((v) => !v)}
              className="lg:hidden inline-flex items-center gap-1 border border-[#194A35] bg-[#050E0A] px-2.5 py-1.5 text-xs text-[#E2C056] shrink-0 cursor-pointer"
            >
              <span>{activeNavItem?.label || 'Menu'}</span>
              {mobileNavExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          </div>

          {/* All tabs visible in a wrapping grid on small/medium screens, vertical stack on lg+ */}
          <nav
            className={`${
              mobileNavExpanded ? 'grid' : 'hidden'
            } grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:flex lg:flex-col gap-1.5 lg:gap-1`}
          >
            {visibleNav.map((item) => {
              const Icon = item.icon;
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex items-center justify-between gap-1.5 px-2.5 sm:px-3 py-2.5 text-left text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'bg-[#D4AF37] text-[#06140E] font-semibold'
                      : 'border border-[#194A35]/60 lg:border-0 text-[#B7C4BC] hover:bg-[#0C261B] hover:text-[#F4F1E8]'
                  }`}
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.count ? (
                    <span className={`font-mono text-[11px] shrink-0 ${active ? 'text-[#06140E]' : 'text-[#F0D98B]'}`}>
                      {item.count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="border-t border-[#194A35] pt-3 flex flex-wrap lg:flex-col gap-2">
            <button
              type="button"
              onClick={onBackToCustomer}
              className="flex-1 lg:flex-none text-left px-3 py-2 text-xs text-[#B7C4BC] hover:text-[#F4F1E8] cursor-pointer"
            >
              Customer QR View
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="inline-flex items-center gap-2 px-3 py-2 text-xs text-[#F28482] hover:bg-[#F28482]/10 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          </div>
        </aside>

        {/* Main Workspace Viewport */}
        <main className="min-w-0 space-y-6">
          {error && (
            <div className="border border-[#F28482]/40 bg-[#F28482]/10 px-4 py-3 text-sm text-[#FAD2D1] flex justify-between items-center gap-3">
              <span>{error}</span>
              <button onClick={() => setError('')} className="cursor-pointer shrink-0"><X className="h-4 w-4" /></button>
            </div>
          )}
          {notice && (
            <div className="border border-[#D4AF37]/40 bg-[#D4AF37]/10 px-4 py-3 text-sm text-[#F0D98B]">
              {notice}
            </div>
          )}

          {/* Compact Two-Device Mobile Sync Bar */}
          {isPrivileged && tab === 'floor' && (
            <div className="flex flex-wrap items-center justify-between gap-2 border border-[#194A35] bg-[#071911] px-4 py-2.5 text-xs">
              <span className={fbUserEmail ? 'text-[#7BE0A8]' : 'text-[#B7C4BC]'}>
                {fbUserEmail
                  ? `Mobile live sync active (${fbUserEmail})`
                  : 'Connect Google to receive live requests from the Expo Go mobile app'}
              </span>
              {!fbUserEmail && (
                <button
                  type="button"
                  disabled={liveSyncBusy}
                  onClick={handleConnectMobileSync}
                  className="bg-[#D4AF37] px-3 py-1.5 text-xs font-semibold text-[#06140E] hover:bg-[#E2C056] cursor-pointer"
                >
                  {liveSyncBusy ? 'Connecting…' : 'Enable Mobile Sync'}
                </button>
              )}
              {liveSyncError && (
                <span className="w-full text-[#F28482]">{liveSyncError}</span>
              )}
            </div>
          )}

          {/* Dev / Owner Alerts Banner */}
          {isPrivileged && unackedAlerts.length > 0 && tab === 'floor' && (
            <div className="border border-[#F5A66B]/40 bg-[#F5A66B]/10 p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#F5A66B]">
                <AlertTriangle className="h-4 w-4" />
                Attention Required ({unackedAlerts.length})
              </div>
              {unackedAlerts.slice(0, 3).map((alert) => (
                <div key={alert.id} className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#F4F1E8] border-t border-[#F5A66B]/20 pt-2">
                  <span>
                    <strong>{alert.title}:</strong> {alert.message}
                  </span>
                  <button
                    type="button"
                    onClick={() => api.ackAlert(alert.id).then(loadOverview)}
                    className="border border-[#F5A66B]/50 px-2.5 py-1 text-[11px] hover:bg-[#F5A66B]/20 cursor-pointer"
                  >
                    Acknowledge
                  </button>
                </div>
              ))}
            </div>
          )}

          {loading ? (
            <div className="py-16 text-center text-sm text-[#84968B]">
              Loading live club floor…
            </div>
          ) : (
            <>
              {/* ========== TAB: LIVE FLOOR ========== */}
              {tab === 'floor' && (
                <div className="space-y-6">
                  {/* Top Summary Strip */}
                  <div className="grid grid-cols-2 lg:grid-cols-4 border border-[#194A35] bg-[#091E15]">
                    <div className="p-4 border-b border-r lg:border-b-0 border-[#194A35]">
                      <p className="text-xs text-[#84968B]">Start / Close Approvals</p>
                      <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#F0D98B]">
                        {pendingRequests.length} / {pendingEndRequests.length}
                      </p>
                    </div>
                    <div className="p-4 border-b lg:border-b-0 lg:border-r border-[#194A35]">
                      <p className="text-xs text-[#84968B]">Active Games</p>
                      <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#7BE0A8]">
                        {activeSessions.length}
                      </p>
                    </div>
                    <div className="p-4 border-r border-[#194A35]">
                      <p className="text-xs text-[#84968B]">
                        {can('canManageDrawer') ? 'Cash Drawer Balance' : 'My Cash Today'}
                      </p>
                      <p className="mt-1 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#E2C056] break-all">
                        {formatCurrency(can('canManageDrawer') ? drawer?.expectedCashBalance ?? 0 : staffSummary.myTodayCash)}
                      </p>
                    </div>
                    <div className="p-4">
                      <p className="text-xs text-[#84968B]">UPI Verified Today</p>
                      <p className="mt-1 font-mono text-xl sm:text-2xl font-semibold tabular-nums text-[#F4F1E8] break-all">
                        {formatCurrency(staffSummary.todayUpiTotal)}
                      </p>
                    </div>
                  </div>

                  {/* Pending Start Approvals Queue */}
                  {pendingRequests.length > 0 && (
                    <section className="border border-[#D4AF37]/50 bg-[#0C261B] p-4 sm:p-5 space-y-3">
                      <h2 className="font-display text-xl font-semibold text-[#F0D98B]">
                        Game Start Requests ({pendingRequests.length})
                      </h2>
                      <div className="divide-y divide-[#194A35]">
                        {pendingRequests.map((req) => (
                          <div key={req.id} className="py-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                            <div>
                              <p className="font-medium text-[#F4F1E8]">
                                {req.stationName}
                                {req.playerMode ? ` · ${req.playerMode}` : ''} · {req.customerName}
                              </p>
                              <p className="mt-0.5 font-mono text-xs tabular-nums text-[#B7C4BC]">
                                {req.id} · {formatCurrency(req.hourlyRate)}/hr · Min {formatCurrency(req.minimumCharge)}
                              </p>
                            </div>
                            {can('canApproveStart') ? (
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => handleApprove(req.id)}
                                  className="inline-flex min-h-[40px] items-center gap-1.5 bg-[#D4AF37] px-4 text-xs font-semibold text-[#06140E] hover:bg-[#E2C056] cursor-pointer"
                                >
                                  <Check className="h-4 w-4" />
                                  Approve & Start
                                </button>
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => handleReject(req.id)}
                                  className="inline-flex min-h-[40px] items-center gap-1.5 border border-[#F28482]/50 px-3 text-xs text-[#F28482] hover:bg-[#F28482]/10 cursor-pointer"
                                >
                                  <X className="h-4 w-4" />
                                  Reject
                                </button>
                              </div>
                            ) : (
                              <span className="text-xs text-[#84968B]">Requires start-approval power</span>
                            )}
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Pending Close Approval Requests Queue */}
                  {pendingEndRequests.length > 0 && (
                    <section className="border border-[#F5A66B]/60 bg-[#0C261B] p-4 sm:p-5 space-y-3">
                      <h2 className="font-display text-xl font-semibold text-[#F5A66B]">
                        Close Game Approval Requests ({pendingEndRequests.length})
                      </h2>
                      <div className="divide-y divide-[#194A35]">
                        {pendingEndRequests.map((req) => {
                          const frozenElapsed = getElapsedSeconds(req, nowMs);
                          const estFinal = calculateBillFromSeconds(
                            frozenElapsed,
                            req.hourlyRate,
                            req.minimumCharge,
                          );
                          return (
                            <div key={req.id} className="py-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                              <div>
                                <p className="font-medium text-[#F4F1E8]">
                                  {req.stationName}
                                  {req.playerMode ? ` · ${req.playerMode}` : ''} · {req.customerName}
                                </p>
                                <p className="mt-0.5 font-mono text-xs tabular-nums text-[#B7C4BC]">
                                  {req.id} · Paused at {formatDurationReadable(frozenElapsed)} · Bill{' '}
                                  <span className="text-[#E2C056]">{formatCurrency(estFinal)}</span>
                                </p>
                              </div>
                              {can('canApproveEnd') ? (
                                <div className="flex flex-wrap gap-2">
                                  <button
                                    type="button"
                                    disabled={actionBusy}
                                    onClick={() => handleApproveEnd(req.id)}
                                    className="inline-flex min-h-[40px] items-center gap-1.5 bg-[#D4AF37] px-4 text-xs font-semibold text-[#06140E] hover:bg-[#E2C056] cursor-pointer"
                                  >
                                    <Check className="h-4 w-4" />
                                    Approve Close & Bill
                                  </button>
                                  <button
                                    type="button"
                                    disabled={actionBusy}
                                    onClick={() => handleRejectEnd(req.id)}
                                    className="inline-flex min-h-[40px] items-center gap-1.5 border border-[#194A35] bg-[#050E0A] px-3 text-xs text-[#B7C4BC] hover:text-[#F4F1E8] cursor-pointer"
                                  >
                                    <Play className="h-3.5 w-3.5" />
                                    Resume Game
                                  </button>
                                </div>
                              ) : (
                                <span className="text-xs text-[#84968B]">Requires close-approval power</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  )}

                  {/* Payment Pending Queue */}
                  {paymentPendingSessions.length > 0 && (
                    <section className="border border-[#F5A66B]/40 bg-[#091E15] p-4 sm:p-5 space-y-3">
                      <h2 className="font-display text-xl font-semibold text-[#F5A66B]">
                        Payment Pending ({paymentPendingSessions.length})
                      </h2>
                      <div className="divide-y divide-[#194A35]">
                        {paymentPendingSessions.map((ses) => (
                          <div key={ses.id} className="py-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                            <div>
                              <p className="font-medium text-[#F4F1E8]">
                                {ses.stationName} · {ses.customerName} ({ses.receiptId})
                              </p>
                              <p className="mt-0.5 font-mono text-xs tabular-nums text-[#B7C4BC]">
                                Played {formatDurationReadable(ses.durationSeconds)} · Due{' '}
                                <span className="text-[#E2C056]">{formatCurrency(ses.outstandingBalance)}</span>
                              </p>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {can('canCollectCash') && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCashModalSession(ses);
                                    setCashAmount(String(ses.outstandingBalance.toFixed(2)));
                                  }}
                                  className="inline-flex min-h-[38px] items-center gap-1.5 bg-[#D4AF37] px-3.5 text-xs font-semibold text-[#06140E] cursor-pointer"
                                >
                                  <Banknote className="h-4 w-4" />
                                  Collect Cash
                                </button>
                              )}
                              {can('canCloseUnpaid') && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setUnpaidTarget(ses);
                                    setUnpaidNote('');
                                  }}
                                  className="inline-flex min-h-[38px] items-center gap-1.5 border border-[#F28482]/40 px-3 text-xs text-[#F28482] hover:bg-[#F28482]/10 cursor-pointer"
                                >
                                  Close as Unpaid
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </section>
                  )}

                  {/* Station Floor Board */}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-[#194A35] pb-3">
                    <h2 className="font-display text-2xl font-semibold text-[#F4F1E8]">
                      Live Floor Board
                    </h2>
                    <div className="flex items-center gap-1 border border-[#194A35] bg-[#050E0A] p-1 self-start">
                      {(['All', 'Table', 'PS5'] as const).map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => setFloorCategory(cat)}
                          className={`px-3.5 py-1.5 text-xs font-medium cursor-pointer ${
                            floorCategory === cat
                              ? 'bg-[#D4AF37] text-[#06140E] font-semibold'
                              : 'text-[#B7C4BC] hover:text-[#F4F1E8]'
                          }`}
                        >
                          {cat === 'Table' ? 'Tables' : cat}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {filteredFloorStations.map((st) => {
                      const ses =
                        pendingEndRequests.find((s) => s.stationId === st.id) ||
                        activeSessions.find((s) => s.stationId === st.id) ||
                        pendingRequests.find((s) => s.stationId === st.id) ||
                        paymentPendingSessions.find((s) => s.stationId === st.id);
                      const isLiveOrPaused =
                        ses && (ses.state === 'active' || ses.state === 'waiting_end_approval');
                      const elapsed = isLiveOrPaused ? getElapsedSeconds(ses, nowMs) : 0;
                      const estBill = isLiveOrPaused
                        ? calculateBillFromSeconds(elapsed, ses.hourlyRate, ses.minimumCharge)
                        : 0;

                      return (
                        <div key={st.id} className="border border-[#194A35] bg-[#091E15] p-4 sm:p-5 flex flex-col gap-3">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs text-[#84968B]">
                                {st.category} · {st.subType} · <span className="font-mono">{st.id}</span>
                              </p>
                              <h3 className="mt-1 font-display text-xl font-semibold text-[#F4F1E8] truncate">
                                {st.name}
                              </h3>
                            </div>
                            <span className={`text-xs font-medium text-right ${stationStatusTone(st.status)}`}>
                              {st.status}
                            </span>
                          </div>

                          {isLiveOrPaused ? (
                            <div className="border-y border-[#194A35] py-3 space-y-1">
                              <div className="flex items-baseline justify-between gap-2">
                                <span className="font-mono text-2xl font-semibold tabular-nums text-[#F4F1E8]">
                                  {formatDuration(elapsed)}
                                </span>
                                <span className="font-mono text-lg font-semibold tabular-nums text-[#E2C056]">
                                  {formatCurrency(estBill)}
                                </span>
                              </div>
                              <p className="text-xs text-[#B7C4BC]">
                                {ses.customerName}
                                {ses.playerMode ? ` · ${ses.playerMode}` : ''} ·{' '}
                                {ses.state === 'waiting_end_approval'
                                  ? 'Close requested (paused)'
                                  : `Approved by ${ses.approvedByName}`}
                              </p>
                            </div>
                          ) : st.category === 'PS5' ? (
                            <div className="font-mono text-xs tabular-nums text-[#B7C4BC]">
                              2P: {formatCurrency(st.ps5TwoPlayerHourlyRate ?? st.hourlyRate)}/hr · 4P:{' '}
                              {formatCurrency(st.ps5FourPlayerHourlyRate ?? 200)}/hr
                            </div>
                          ) : (
                            <div className="font-mono text-xs tabular-nums text-[#B7C4BC]">
                              {formatCurrency(st.hourlyRate)}/hr · Min {formatCurrency(st.minimumCharge)}
                            </div>
                          )}

                          <div className="mt-auto pt-2 flex flex-wrap gap-2">
                            {st.status === 'Available' && can('canApproveStart') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setWalkinStation(st);
                                  setWalkinMode('2P');
                                }}
                                className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 border border-[#D4AF37]/60 bg-[#0C261B] px-3 text-xs font-medium text-[#E2C056] hover:bg-[#D4AF37] hover:text-[#06140E] cursor-pointer"
                              >
                                <Play className="h-3.5 w-3.5" />
                                Start Walk-in
                              </button>
                            )}
                            {ses && ses.state === 'waiting_end_approval' && can('canApproveEnd') && (
                              <>
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => handleApproveEnd(ses.id)}
                                  className="flex-1 min-h-[38px] bg-[#D4AF37] px-3 text-xs font-semibold text-[#06140E] hover:bg-[#E2C056] cursor-pointer"
                                >
                                  Approve Close
                                </button>
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => handleRejectEnd(ses.id)}
                                  className="min-h-[38px] border border-[#194A35] px-2.5 text-xs text-[#B7C4BC] hover:text-[#F4F1E8] cursor-pointer"
                                >
                                  Resume
                                </button>
                              </>
                            )}
                            {ses && ses.state === 'active' && can('canApproveEnd') && (
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() => handleEndSession(ses.id)}
                                className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 bg-[#D4AF37] px-3 text-xs font-semibold text-[#06140E] hover:bg-[#E2C056] cursor-pointer"
                              >
                                <Square className="h-3.5 w-3.5 fill-current" />
                                End & Bill
                              </button>
                            )}
                            {ses && ses.state === 'waiting_approval' && can('canApproveStart') && (
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() => handleApprove(ses.id)}
                                className="flex-1 min-h-[38px] bg-[#D4AF37] px-3 text-xs font-semibold text-[#06140E] cursor-pointer"
                              >
                                Approve Start
                              </button>
                            )}
                            {ses && ses.state === 'ended' && ses.outstandingBalance > 0.01 && can('canCollectCash') && (
                              <button
                                type="button"
                                onClick={() => {
                                  setCashModalSession(ses);
                                  setCashAmount(String(ses.outstandingBalance.toFixed(2)));
                                }}
                                className="flex-1 min-h-[38px] bg-[#D4AF37] px-3 text-xs font-semibold text-[#06140E] cursor-pointer"
                              >
                                Collect Cash
                              </button>
                            )}
                            {can('canViewQr') && (
                              <button
                                type="button"
                                onClick={() => setQuickQrStation(st as Station)}
                                className="min-h-[38px] inline-flex items-center justify-center gap-1.5 border border-[#194A35] bg-[#06140E] px-2.5 text-xs text-[#B7C4BC] hover:border-[#D4AF37]/60 hover:text-[#F4F1E8] cursor-pointer"
                                title="View / Print Station QR"
                              >
                                <QrCode className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {unpaidSessions.length > 0 && (
                    <div className="border border-[#194A35] bg-[#071911] p-4">
                      <p className="text-xs font-medium text-[#F28482]">
                        Outstanding Unpaid Sessions ({unpaidSessions.length})
                      </p>
                      <div className="mt-2 space-y-1.5 text-xs">
                        {unpaidSessions.slice(0, 5).map((u) => (
                          <div key={u.id} className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-[#D9D5C7]">
                              {u.receiptId} · {u.stationName} · {u.customerName}
                            </span>
                            <div className="flex items-center gap-3">
                              <span className="font-mono tabular-nums text-[#F28482]">
                                {formatCurrency(u.outstandingBalance)}
                              </span>
                              {can('canCollectCash') && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCashModalSession(u);
                                    setCashAmount(String(u.outstandingBalance.toFixed(2)));
                                  }}
                                  className="text-[#E2C056] hover:underline cursor-pointer"
                                >
                                  Settle
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === 'qrs' && can('canViewQr') && (
                <QrDirectoryPanel
                  stations={stations as Station[]}
                  clubName={settings.clubName}
                  isOwner={isPrivileged || can('canManageTables')}
                  onRefresh={loadOverview}
                />
              )}

              {tab === 'financials' && can('canViewFinancials') && (
                <OwnerFinancials drawer={drawer} initialReport={todayReport} />
              )}

              {tab === 'drawer' && can('canManageDrawer') && drawer && (
                <CashDrawerPanel
                  drawer={drawer}
                  stations={stations}
                  isPrivileged={isPrivileged}
                  onUpdated={(next) => {
                    setDrawer(next);
                    loadOverview();
                  }}
                />
              )}

              {tab === 'stations' && can('canManageTables') && (
                <StationsManagementPanel
                  stations={stations as Station[]}
                  clubName={settings.clubName}
                  canDelete={isPrivileged}
                  onRefresh={loadOverview}
                />
              )}

              {tab === 'history' && can('canViewHistory') && (
                <HistoryPanel
                  sessions={recentSessions}
                  payments={recentPayments}
                  canCollectCash={can('canCollectCash')}
                  canApproveRefunds={can('canApproveRefunds')}
                  clubName={settings.clubName}
                  onCollectCash={(ses) => {
                    setCashModalSession(ses);
                    setCashAmount(String(ses.outstandingBalance.toFixed(2)));
                  }}
                  onRefresh={loadOverview}
                />
              )}

              {tab === 'staff' && (can('canManageStaff') || isPrivileged) && (
                <StaffManagementPanel
                  staff={staffList}
                  accountRequests={accountRequests}
                  currentUser={user}
                  onRefresh={loadOverview}
                />
              )}

              {tab === 'logs' && isPrivileged && <ActivityLogsPanel logs={activityLogs} />}

              {tab === 'settings' && isPrivileged && (
                <SetupSettingsPanel
                  settings={settings}
                  stationsCount={stations.length}
                  sessionsCount={recentSessions.length}
                  totalRevenue={todayReport?.totalCollectedRevenue ?? 0}
                  drawer={drawer}
                  onRefresh={loadOverview}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Cash Payment Modal */}
      {cashModalSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleCashSubmit}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto border border-[#D4AF37]/40 bg-[#071911] p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-xl font-semibold text-[#F4F1E8]">
                  Record Cash Payment
                </h3>
                <p className="text-xs text-[#B7C4BC]">
                  {cashModalSession.stationName} · {cashModalSession.receiptId}
                </p>
              </div>
              <button type="button" onClick={() => setCashModalSession(null)} className="text-[#84968B] hover:text-[#F4F1E8] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="border-y border-[#194A35] py-3 flex justify-between text-sm">
              <span className="text-[#B7C4BC]">Outstanding Balance</span>
              <span className="font-mono font-semibold tabular-nums text-[#E2C056]">
                {formatCurrency(cashModalSession.outstandingBalance)}
              </span>
            </div>

            <div>
              <label className="block text-xs text-[#B7C4BC]">
                Cash Received (₹) — enter less for partial payment
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={cashAmount}
                onChange={(e) => setCashAmount(e.target.value)}
                className="mt-1.5 min-h-[44px] w-full border border-[#194A35] bg-[#050E0A] px-3 font-mono text-base text-[#F4F1E8]"
              />
            </div>

            <div>
              <label className="block text-xs text-[#B7C4BC]">Note (optional)</label>
              <input
                type="text"
                value={cashNote}
                onChange={(e) => setCashNote(e.target.value)}
                placeholder="e.g. Paid by Rahul's group"
                className="mt-1.5 min-h-[40px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
              />
            </div>

            <p className="text-[11px] text-[#84968B]">
              Collected cash is added to the common shop cash drawer under {user.displayName}.
            </p>

            <div className="flex flex-wrap gap-3 pt-2">
              <button
                type="submit"
                disabled={actionBusy}
                className="flex-1 min-h-[44px] bg-[#D4AF37] px-4 text-sm font-semibold text-[#06140E] hover:bg-[#E2C056] cursor-pointer"
              >
                {actionBusy ? 'Saving…' : 'Confirm Cash Payment'}
              </button>
              <button
                type="button"
                onClick={() => setCashModalSession(null)}
                className="border border-[#194A35] px-4 min-h-[44px] text-sm text-[#B7C4BC] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Walk-in Session Modal */}
      {walkinStation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleStartWalkin}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto border border-[#D4AF37]/40 bg-[#071911] p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-display text-xl font-semibold text-[#F4F1E8]">
                  Start Walk-in Session
                </h3>
                <p className="text-xs text-[#B7C4BC]">{walkinStation.name}</p>
              </div>
              <button type="button" onClick={() => setWalkinStation(null)} className="text-[#84968B] hover:text-[#F4F1E8] cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>

            {walkinStation.category === 'PS5' && (
              <div className="grid grid-cols-2 gap-2">
                {(['2P', '4P'] as PS5PlayerMode[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setWalkinMode(m)}
                    className={`min-h-[48px] border p-2.5 text-xs flex items-center justify-center gap-2 cursor-pointer ${
                      walkinMode === m
                        ? 'border-[#D4AF37] bg-[#D4AF37]/15 text-[#F4F1E8] font-semibold'
                        : 'border-[#194A35] bg-[#050E0A] text-[#B7C4BC]'
                    }`}
                  >
                    <Gamepad2 className="h-4 w-4 text-[#D4AF37]" />
                    {m === '2P' ? '2 Players' : '4 Players'}
                  </button>
                ))}
              </div>
            )}

            <input
              type="text"
              value={walkinName}
              onChange={(e) => setWalkinName(e.target.value)}
              placeholder="Customer name (optional)"
              className="min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
            />
            <input
              type="tel"
              value={walkinPhone}
              onChange={(e) => setWalkinPhone(e.target.value)}
              placeholder="Phone number (optional)"
              className="min-h-[42px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8]"
            />

            <button
              type="submit"
              disabled={actionBusy}
              className="w-full min-h-[44px] bg-[#D4AF37] text-sm font-semibold text-[#06140E] hover:bg-[#E2C056] cursor-pointer"
            >
              Start Server Timer Now
            </button>
          </form>
        </div>
      )}

      {/* Close as Unpaid Modal */}
      {unpaidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleCloseUnpaid}
            className="w-full max-w-md max-h-[90vh] overflow-y-auto border border-[#F28482]/40 bg-[#071911] p-5 sm:p-6 space-y-4"
          >
            <h3 className="font-display text-xl font-semibold text-[#F4F1E8]">
              Close Session as Unpaid
            </h3>
            <p className="text-xs text-[#B7C4BC]">
              {unpaidTarget.stationName} ({unpaidTarget.receiptId}) will become Available again while preserving the{' '}
              <span className="font-mono text-[#F28482]">{formatCurrency(unpaidTarget.outstandingBalance)}</span>{' '}
              outstanding balance. It will NOT count as collected revenue and the Owner / Dev will be notified.
            </p>
            <textarea
              rows={3}
              required
              minLength={3}
              value={unpaidNote}
              onChange={(e) => setUnpaidNote(e.target.value)}
              placeholder="Explain why the bill is unpaid (e.g. customer left promising to pay tomorrow)"
              className="w-full border border-[#194A35] bg-[#050E0A] p-3 text-sm text-[#F4F1E8]"
            />
            <div className="flex flex-wrap gap-3">
              <button
                type="submit"
                disabled={actionBusy}
                className="flex-1 min-h-[42px] bg-[#F28482] px-3 text-sm font-semibold text-[#06140E] cursor-pointer"
              >
                Mark Unpaid & Free Station
              </button>
              <button
                type="button"
                onClick={() => setUnpaidTarget(null)}
                className="border border-[#194A35] px-4 min-h-[42px] text-sm text-[#B7C4BC] cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      {quickQrStation && (
        <QrCodeModal
          station={quickQrStation}
          clubName={settings.clubName}
          onRegenerate={
            isPrivileged || can('canManageTables')
              ? async () => {
                  const res = await api.regenerateQr(quickQrStation.id);
                  setQuickQrStation(res.station);
                  await loadOverview();
                }
              : undefined
          }
          onClose={() => setQuickQrStation(null)}
        />
      )}
    </div>
  );
}
