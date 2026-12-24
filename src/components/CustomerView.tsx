import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  Clock,
  Gamepad2,
  QrCode,
  ReceiptText,
  Smartphone,
  Square,
  XCircle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import {
  calculateBillFromSeconds,
  formatCurrency,
  formatDateTime,
  formatDuration,
  formatDurationReadable,
  getElapsedSeconds,
  getStationRateForMode,
} from '../lib/billing';
import type {
  GameSession,
  PS5PlayerMode,
  PaymentRecord,
  PublicClubInfo,
  PublicStationView,
  StationCategory,
} from '../types';
import { QrScannerModal } from './QrScannerModal';
import { ReceiptModal } from './ReceiptModal';
import { HERO_IMAGE, getStationImage, paymentStatusTone, stationStatusTone } from './StatusText';

interface CustomerViewProps {
  clubInfo: PublicClubInfo | null;
  stations: PublicStationView[];
  serverOffsetMs: number;
  liveSessionEvent: GameSession | null;
  initialStationId?: string;
  initialQrToken?: string;
  onRefreshPublic: () => Promise<void>;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

function loadRazorpayScript(): Promise<boolean> {
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function CustomerView({
  clubInfo,
  stations,
  serverOffsetMs,
  liveSessionEvent,
  initialStationId,
  initialQrToken,
  onRefreshPublic,
}: CustomerViewProps) {
  const [categoryFilter, setCategoryFilter] = useState<'All' | StationCategory>('All');
  const [scannerOpen, setScannerOpen] = useState(false);

  const [selectedStation, setSelectedStation] = useState<PublicStationView | null>(null);
  const [qrToken, setQrToken] = useState<string | undefined>(undefined);
  const [qrVerified, setQrVerified] = useState(false);

  const [playerMode, setPlayerMode] = useState<PS5PlayerMode>('2P');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');

  const [activeSession, setActiveSession] = useState<GameSession | null>(null);
  const [sessionPayments, setSessionPayments] = useState<PaymentRecord[]>([]);
  const [nowMs, setNowMs] = useState(() => Date.now() + serverOffsetMs);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [receiptOpen, setReceiptOpen] = useState(false);

  // Sync live clock tick (1s) strictly for display; server always computes official duration & bill
  useEffect(() => {
    const id = setInterval(() => {
      setNowMs(Date.now() + serverOffsetMs);
    }, 1000);
    return () => clearInterval(id);
  }, [serverOffsetMs]);

  // Recover active session from URL query (?station=...&token=...) or last-used sessionId in sessionStorage
  useEffect(() => {
    if (initialStationId) {
      openStationById(initialStationId, initialQrToken);
      return;
    }
    const savedSessionId = sessionStorage.getItem('rb_active_session_id');
    if (savedSessionId) {
      api
        .getPublicSession(savedSessionId)
        .then((res) => {
          if (res.session && res.session.state !== 'rejected') {
            setActiveSession(res.session);
            setSessionPayments(res.payments || []);
            const st = stations.find((s) => s.id === res.session.stationId);
            if (st) setSelectedStation(st);
          } else {
            sessionStorage.removeItem('rb_active_session_id');
          }
        })
        .catch(() => {
          sessionStorage.removeItem('rb_active_session_id');
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialStationId, initialQrToken]);

  // Apply real-time WebSocket session updates immediately
  useEffect(() => {
    if (!liveSessionEvent) return;
    if (activeSession && liveSessionEvent.id === activeSession.id) {
      setActiveSession(liveSessionEvent);
      if (liveSessionEvent.state === 'active' && activeSession.state === 'waiting_approval') {
        setNotice('Approved by the club desk. Your timer has started.');
      } else if (liveSessionEvent.state === 'active' && activeSession.state === 'waiting_end_approval') {
        setNotice('Close request declined. Your game timer has resumed.');
      } else if (liveSessionEvent.state === 'ended' && activeSession.state === 'waiting_end_approval') {
        setNotice('Close approved. Final bill calculated securely on server.');
      } else if (liveSessionEvent.state === 'rejected') {
        setError(liveSessionEvent.rejectionReason || 'Your request was declined by the club desk.');
      } else if (
        liveSessionEvent.paymentStatus === 'Paid' &&
        activeSession.paymentStatus !== 'Paid'
      ) {
        setNotice('Payment confirmed. Thank you for playing at The Royal Break.');
        api
          .getPublicSession(liveSessionEvent.id)
          .then((res) => setSessionPayments(res.payments || []))
          .catch(() => {});
      }
      if (liveSessionEvent.paymentStatus === 'Paid' || liveSessionEvent.state === 'rejected') {
        sessionStorage.removeItem('rb_active_session_id');
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveSessionEvent]);

  const openStationById = async (stationId: string, token?: string) => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await api.getPublicStation(stationId, token);
      setSelectedStation(res.station);
      setQrToken(token);
      setQrVerified(res.qrVerified);
      setPlayerMode('2P');
      if (res.currentSession) {
        setActiveSession(res.currentSession);
        sessionStorage.setItem('rb_active_session_id', res.currentSession.id);
        const detail = await api.getPublicSession(res.currentSession.id);
        setSessionPayments(detail.payments || []);
      } else {
        setActiveSession(null);
        setSessionPayments([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Station not found.');
    } finally {
      setBusy(false);
    }
  };

  const handleRequestGame = async () => {
    if (!selectedStation) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await api.requestGame({
        stationId: selectedStation.id,
        qrToken,
        playerMode: selectedStation.category === 'PS5' ? playerMode : undefined,
        customerName: customerName.trim() || undefined,
        customerPhone: customerPhone.trim() || undefined,
      });
      setActiveSession(res.session);
      setSelectedStation(res.station);
      sessionStorage.setItem('rb_active_session_id', res.session.id);
      setNotice('Request sent to club desk. Waiting for approval before timer starts.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request game.');
    } finally {
      setBusy(false);
    }
  };

  const handleEndGame = async () => {
    if (!activeSession) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await api.requestEndGameCustomer(activeSession.id);
      setActiveSession(res.session);
      setNotice('Close request sent. Waiting for staff or owner approval to finalize bill.');
      await onRefreshPublic();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not request to end game.');
    } finally {
      setBusy(false);
    }
  };

  const handlePayUpi = async () => {
    if (!activeSession) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const order = await api.createUpiOrder(activeSession.id);
      if (order.mode === 'live' && order.keyId) {
        const ok = await loadRazorpayScript();
        if (!ok || !window.Razorpay) {
          throw new Error('Could not load UPI checkout SDK. Check your connection.');
        }
        const rzp = new window.Razorpay({
          key: order.keyId,
          amount: order.amountPaise,
          currency: order.currency,
          name: clubInfo?.clubName || 'The Royal Break',
          description: `${activeSession.stationName} (${activeSession.receiptId})`,
          order_id: order.orderId,
          prefill: {
            name: activeSession.customerName,
            contact: activeSession.customerPhone || undefined,
          },
          theme: { color: '#D4AF37' },
          handler: async (resp: {
            razorpay_order_id: string;
            razorpay_payment_id: string;
            razorpay_signature: string;
          }) => {
            try {
              const verified = await api.verifyUpiPayment({
                sessionId: activeSession.id,
                orderId: resp.razorpay_order_id,
                paymentId: resp.razorpay_payment_id,
                signature: resp.razorpay_signature,
              });
              setActiveSession(verified.session);
              setSessionPayments((prev) => [verified.payment, ...prev]);
              sessionStorage.removeItem('rb_active_session_id');
              setNotice('UPI payment verified and receipt issued.');
              await onRefreshPublic();
            } catch (verErr) {
              setError(verErr instanceof Error ? verErr.message : 'Verification failed.');
            }
          },
        });
        rzp.open();
      } else {
        // Server-signed sandbox verification handshake when live Razorpay secrets are unset
        const auth = await api.authorizeSandboxUpi(order.orderId);
        const verified = await api.verifyUpiPayment({
          sessionId: activeSession.id,
          orderId: auth.orderId,
          paymentId: auth.paymentId,
          signature: auth.signature,
        });
        setActiveSession(verified.session);
        setSessionPayments((prev) => [verified.payment, ...prev]);
        sessionStorage.removeItem('rb_active_session_id');
        setNotice(`Test UPI payment verified (${verified.payment.transactionId}).`);
        await onRefreshPublic();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'UPI payment failed.');
    } finally {
      setBusy(false);
    }
  };

  const resetToLobby = () => {
    setSelectedStation(null);
    setActiveSession(null);
    setSessionPayments([]);
    setQrToken(undefined);
    setQrVerified(false);
    setError('');
    setNotice('');
    sessionStorage.removeItem('rb_active_session_id');
    // Clean URL params smoothly without reload
    if (window.location.search) {
      window.history.replaceState({}, '', window.location.pathname);
    }
    onRefreshPublic();
  };

  const filteredStations = stations.filter(
    (s) => categoryFilter === 'All' || s.category === categoryFilter,
  );
  const tableCount = stations.filter((s) => s.category === 'Table').length;
  const ps5Count = stations.filter((s) => s.category === 'PS5').length;
  const availableCount = stations.filter((s) => s.status === 'Available').length;

  // --- Active Station / Session Flow ---
  if (selectedStation || activeSession) {
    const station =
      stations.find((s) => s.id === (activeSession?.stationId || selectedStation?.id)) ||
      selectedStation;
    const ratePreview = station ? getStationRateForMode(station, playerMode) : { hourlyRate: 0, minimumCharge: 0 };
    const elapsedSec = activeSession ? getElapsedSeconds(activeSession, nowMs) : 0;
    const liveEstBill =
      activeSession &&
      (activeSession.state === 'active' || activeSession.state === 'waiting_end_approval')
        ? calculateBillFromSeconds(
            elapsedSec,
            activeSession.hourlyRate,
            activeSession.minimumCharge,
          )
        : activeSession?.finalBill ?? 0;

    return (
      <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6 sm:py-10">
        <button
          onClick={resetToLobby}
          className="inline-flex min-h-[44px] items-center gap-2 text-sm text-[#B7C4BC] hover:text-[#D4AF37] transition-colors cursor-pointer"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to club floor
        </button>

        <div className="mt-4 overflow-hidden border border-[#194A35] bg-[#091E15]">
          {station && (
            <div className="relative h-44 w-full bg-[#050E0A]">
              <img
                src={getStationImage(station.imageKey, station.category)}
                alt={station.name}
                referrerPolicy="no-referrer"
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#091E15] via-[#091E15]/55 to-transparent" />
              <div className="absolute bottom-4 left-5 right-5 flex items-end justify-between gap-4">
                <div>
                  <p className="text-xs text-[#D4AF37]">
                    {station.category} · {station.subType} · ID {station.id}
                    {qrVerified ? ' · QR Verified' : ''}
                  </p>
                  <h1 className="font-display text-2xl sm:text-3xl font-semibold text-[#F4F1E8]">
                    {station.name}
                  </h1>
                </div>
                <span className={`text-sm font-medium whitespace-nowrap ${stationStatusTone(station.status)}`}>
                  {station.status}
                </span>
              </div>
            </div>
          )}

          <div className="p-5 sm:p-6">
            {error && (
              <div className="mb-4 border border-[#F28482]/40 bg-[#F28482]/10 px-4 py-3 text-sm text-[#FAD2D1]">
                {error}
              </div>
            )}
            {notice && (
              <div className="mb-4 border border-[#D4AF37]/40 bg-[#D4AF37]/10 px-4 py-3 text-sm text-[#F0D98B]">
                {notice}
              </div>
            )}

            {/* STEP 2: REQUEST GAME */}
            {!activeSession && station && (
              <div className="space-y-5">
                {station.category === 'PS5' && (
                  <div>
                    <p className="text-xs font-medium text-[#B7C4BC]">Select Player Mode</p>
                    <div className="mt-2 grid grid-cols-2 gap-3">
                      {(['2P', '4P'] as PS5PlayerMode[]).map((mode) => {
                        const r = getStationRateForMode(station, mode);
                        const selected = playerMode === mode;
                        return (
                          <button
                            key={mode}
                            type="button"
                            onClick={() => setPlayerMode(mode)}
                            className={`min-h-[76px] border p-3.5 text-left transition-colors cursor-pointer ${
                              selected
                                ? 'border-[#D4AF37] bg-[#D4AF37]/12 text-[#F4F1E8]'
                                : 'border-[#194A35] bg-[#06140E] text-[#B7C4BC] hover:border-[#226649]'
                            }`}
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-semibold">
                                {mode === '2P' ? '2 Players' : '4 Players'}
                              </span>
                              <Gamepad2 className="h-4 w-4 text-[#D4AF37]" />
                            </div>
                            <p className="mt-1 font-mono text-xs tabular-nums text-[#E2C056]">
                              {formatCurrency(r.hourlyRate)}/hr · Min {formatCurrency(r.minimumCharge)}
                            </p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-4 border-y border-[#194A35] py-4">
                  <div>
                    <p className="text-xs text-[#84968B]">Hourly Rate</p>
                    <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#E2C056]">
                      {formatCurrency(ratePreview.hourlyRate)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-[#84968B]">Minimum Charge</p>
                    <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-[#F4F1E8]">
                      {formatCurrency(ratePreview.minimumCharge)}
                    </p>
                  </div>
                </div>

                <p className="text-xs leading-relaxed text-[#B7C4BC]">
                  Billing uses exact elapsed seconds from the server clock:{' '}
                  <span className="text-[#F4F1E8]">
                    max(minimum charge, elapsed seconds × hourly rate ÷ 3600)
                  </span>
                  . Timer starts only after staff approval.
                </p>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs text-[#B7C4BC]">Your Name (optional)</label>
                    <input
                      type="text"
                      value={customerName}
                      onChange={(e) => setCustomerName(e.target.value)}
                      placeholder="e.g. Aarav"
                      maxLength={60}
                      className="mt-1.5 min-h-[44px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8] placeholder-[#5B7065] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#B7C4BC]">Phone Number (optional)</label>
                    <input
                      type="tel"
                      value={customerPhone}
                      onChange={(e) => setCustomerPhone(e.target.value)}
                      placeholder="e.g. 9876543210"
                      maxLength={16}
                      className="mt-1.5 min-h-[44px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8] placeholder-[#5B7065] focus:border-[#D4AF37] focus:outline-none"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  disabled={busy || station.status !== 'Available'}
                  onClick={handleRequestGame}
                  className="min-h-[48px] w-full bg-[#D4AF37] px-6 py-3 text-sm font-semibold text-[#06140E] hover:bg-[#E2C056] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  {station.status === 'Available'
                    ? busy
                      ? 'Sending Request…'
                      : 'Request to Start Game'
                    : `Currently ${station.status}`}
                </button>
              </div>
            )}

            {/* WAITING FOR APPROVAL */}
            {activeSession && activeSession.state === 'waiting_approval' && (
              <div className="py-6 text-center space-y-4">
                <div className="mx-auto flex h-14 w-14 items-center justify-center border border-[#D4AF37]/40 bg-[#D4AF37]/10 text-[#E2C056]">
                  <Clock className="h-7 w-7" />
                </div>
                <h2 className="font-display text-2xl font-semibold text-[#F4F1E8]">
                  Waiting for Admin Approval
                </h2>
                <p className="mx-auto max-w-sm text-sm text-[#B7C4BC]">
                  Your request for <span className="text-[#F4F1E8]">{activeSession.stationName}</span>
                  {activeSession.playerMode ? ` (${activeSession.playerMode})` : ''} has been sent.
                  Your timer will start automatically once approved.
                </p>
                <div className="mx-auto max-w-xs border-y border-[#194A35] py-3 text-xs font-mono text-[#B7C4BC] tabular-nums">
                  Session {activeSession.id} · {formatCurrency(activeSession.hourlyRate)}/hr · Min{' '}
                  {formatCurrency(activeSession.minimumCharge)}
                </div>
              </div>
            )}

            {/* REJECTED */}
            {activeSession && activeSession.state === 'rejected' && (
              <div className="py-6 text-center space-y-4">
                <div className="mx-auto flex h-14 w-14 items-center justify-center border border-[#F28482]/40 bg-[#F28482]/10 text-[#F28482]">
                  <XCircle className="h-7 w-7" />
                </div>
                <h2 className="font-display text-2xl font-semibold text-[#F4F1E8]">
                  Request Declined
                </h2>
                <p className="text-sm text-[#B7C4BC]">
                  {activeSession.rejectionReason || 'The club desk declined this request.'}
                </p>
                <button
                  onClick={resetToLobby}
                  className="min-h-[44px] bg-[#D4AF37] px-6 py-2.5 text-sm font-semibold text-[#06140E] hover:bg-[#E2C056] cursor-pointer"
                >
                  Choose Another Station
                </button>
              </div>
            )}

            {/* STEP 3: LIVE SERVER TIMER */}
            {activeSession && activeSession.state === 'active' && (
              <div className="space-y-6">
                <div className="text-center py-4 border-b border-[#194A35]">
                  <p className="text-xs font-medium text-[#7BE0A8]">
                    Session Active · Server Clock Synced
                  </p>
                  <p className="mt-3 font-mono text-5xl sm:text-6xl font-semibold tracking-tight tabular-nums text-[#F4F1E8]">
                    {formatDuration(elapsedSec)}
                  </p>
                  <p className="mt-2 text-xs font-mono text-[#84968B]">
                    Started {formatDateTime(activeSession.startTime)} · Approved by{' '}
                    {activeSession.approvedByName || 'Club Desk'}
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="border border-[#194A35] bg-[#06140E] p-4">
                    <p className="text-xs text-[#84968B]">Estimated Bill</p>
                    <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#E2C056]">
                      {formatCurrency(liveEstBill)}
                    </p>
                  </div>
                  <div className="border border-[#194A35] bg-[#06140E] p-4">
                    <p className="text-xs text-[#84968B]">Locked Rate</p>
                    <p className="mt-1 font-mono text-base font-semibold tabular-nums text-[#F4F1E8]">
                      {formatCurrency(activeSession.hourlyRate)}/hr
                    </p>
                    <p className="text-xs font-mono tabular-nums text-[#84968B]">
                      Min {formatCurrency(activeSession.minimumCharge)}
                    </p>
                  </div>
                </div>

                <p className="text-xs text-[#84968B] text-center">
                  Session {activeSession.id} is safely saved on the server. If your phone disconnects,
                  re-scan the QR code to resume your exact live timer.
                </p>

                <button
                  type="button"
                  disabled={busy}
                  onClick={handleEndGame}
                  className="min-h-[48px] w-full flex items-center justify-center gap-2 bg-[#D4AF37] px-6 py-3 text-sm font-semibold text-[#06140E] hover:bg-[#E2C056] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  <Square className="h-4 w-4 fill-current" />
                  {busy ? 'Requesting Close…' : 'Request to End Game'}
                </button>
              </div>
            )}

            {/* WAITING FOR CLOSE APPROVAL */}
            {activeSession && activeSession.state === 'waiting_end_approval' && (
              <div className="space-y-5 py-4 text-center">
                <div className="mx-auto flex h-14 w-14 items-center justify-center border border-[#F5A66B]/40 bg-[#F5A66B]/10 text-[#F5A66B]">
                  <Clock className="h-7 w-7" />
                </div>
                <div>
                  <h2 className="font-display text-2xl font-semibold text-[#F4F1E8]">
                    Waiting for Close Approval
                  </h2>
                  <p className="mt-2 mx-auto max-w-sm text-sm text-[#B7C4BC]">
                    A staff member or owner must approve closing your session before your final bill is issued. Your timer paused at request time.
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-4 text-left">
                  <div className="border border-[#194A35] bg-[#06140E] p-4">
                    <p className="text-xs text-[#84968B]">Paused Duration</p>
                    <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#F4F1E8]">
                      {formatDuration(elapsedSec)}
                    </p>
                  </div>
                  <div className="border border-[#194A35] bg-[#06140E] p-4">
                    <p className="text-xs text-[#84968B]">Estimated Bill</p>
                    <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#E2C056]">
                      {formatCurrency(liveEstBill)}
                    </p>
                  </div>
                </div>
                <p className="font-mono text-xs text-[#84968B]">
                  Session {activeSession.id} · Receipt {activeSession.receiptId}
                </p>
              </div>
            )}

            {/* STEP 4 & 5: FINAL BILL & PAYMENT */}
            {activeSession && activeSession.state === 'ended' && (
              <div className="space-y-5">
                <div className="border-b border-[#194A35] pb-4 text-center">
                  <p className={`text-sm font-medium ${paymentStatusTone(activeSession.paymentStatus)}`}>
                    Payment {activeSession.paymentStatus}
                  </p>
                  <p className="mt-2 font-mono text-4xl font-semibold tabular-nums text-[#E2C056]">
                    {formatCurrency(
                      activeSession.outstandingBalance > 0.01
                        ? activeSession.outstandingBalance
                        : activeSession.finalBill,
                    )}
                  </p>
                  <p className="mt-1 text-xs text-[#B7C4BC]">
                    {activeSession.outstandingBalance > 0.01 ? 'Amount due' : 'Total paid'} ·
                    Duration {formatDurationReadable(activeSession.durationSeconds)} · Receipt{' '}
                    {activeSession.receiptId}
                  </p>
                </div>

                <div className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-[#84968B]">Final Calculated Bill</span>
                    <span className="font-mono tabular-nums text-[#F4F1E8]">
                      {formatCurrency(activeSession.finalBill)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#84968B]">Paid So Far</span>
                    <span className="font-mono tabular-nums text-[#7BE0A8]">
                      {formatCurrency(activeSession.amountPaid)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#84968B]">Rate Applied</span>
                    <span className="font-mono tabular-nums text-[#B7C4BC]">
                      {formatCurrency(activeSession.hourlyRate)}/hr (Min{' '}
                      {formatCurrency(activeSession.minimumCharge)})
                    </span>
                  </div>
                </div>

                {activeSession.outstandingBalance > 0.01 ? (
                  <div className="space-y-3 pt-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handlePayUpi}
                      className="min-h-[48px] w-full flex items-center justify-center gap-2 bg-[#D4AF37] px-6 py-3 text-sm font-semibold text-[#06140E] hover:bg-[#E2C056] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      <Smartphone className="h-4 w-4" />
                      {busy
                        ? 'Processing UPI…'
                        : `Pay ${formatCurrency(activeSession.outstandingBalance)} via UPI`}
                    </button>
                    <p className="text-center text-xs text-[#84968B]">
                      {clubInfo?.gatewayMode === 'live'
                        ? `Server-verified UPI checkout (${clubInfo.upiVpa}). Payment updates automatically after gateway confirmation.`
                        : `Gateway test mode active — verifies via server HMAC handshake. Add Razorpay keys in Secrets for live UPI.`}
                    </p>

                    <div className="border border-[#194A35] bg-[#06140E] p-4 text-center">
                      <p className="text-sm font-medium text-[#F4F1E8]">Prefer paying cash?</p>
                      <p className="mt-1 text-xs text-[#B7C4BC]">
                        Hand {formatCurrency(activeSession.outstandingBalance)} to the club desk and
                        quote receipt <span className="font-mono text-[#E2C056]">{activeSession.receiptId}</span>.
                        Your receipt updates instantly once recorded.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex items-center justify-center gap-2 border border-[#7BE0A8]/30 bg-[#7BE0A8]/10 px-4 py-3 text-sm text-[#7BE0A8]">
                    <CheckCircle2 className="h-5 w-5" />
                    Settled via {activeSession.paymentMethod}
                    {activeSession.lastTransactionId ? ` · ${activeSession.lastTransactionId}` : ''}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setReceiptOpen(true)}
                  className="min-h-[44px] w-full flex items-center justify-center gap-2 border border-[#194A35] bg-[#0C261B] px-5 py-2.5 text-sm font-medium text-[#F4F1E8] hover:border-[#D4AF37]/60 cursor-pointer"
                >
                  <ReceiptText className="h-4 w-4 text-[#D4AF37]" />
                  View & Print Receipt
                </button>
              </div>
            )}
          </div>
        </div>

        {receiptOpen && activeSession && (
          <ReceiptModal
            session={activeSession}
            payments={sessionPayments}
            clubName={clubInfo?.clubName}
            clubAddress={clubInfo?.address}
            clubPhone={clubInfo?.phone}
            onClose={() => setReceiptOpen(false)}
          />
        )}
      </div>
    );
  }

  // --- Main Customer Club Lobby & Table/PS5 Grid ---
  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      {/* Split Hero with Balanced 2-Column Geometry */}
      <section className="grid gap-6 lg:grid-cols-12 items-stretch border border-[#194A35] bg-[#091E15] overflow-hidden">
        <div className="lg:col-span-5 flex flex-col justify-center p-6 sm:p-8 lg:p-10">
          <div>
            <p className="text-xs font-medium text-[#D4AF37]">
              Snooker · Pool · PlayStation 5
            </p>
            <h1 className="mt-3 font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-semibold leading-[1.12] text-[#F4F1E8] text-balance">
              Scan your table. Play on the clock.
            </h1>
          </div>

          <div className="mt-8 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setScannerOpen(true)}
              className="min-h-[48px] inline-flex items-center gap-2.5 bg-[#D4AF37] px-6 py-3 text-sm font-semibold text-[#06140E] hover:bg-[#E2C056] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Camera className="h-4 w-4" />
              Scan Table QR
            </button>
            <button
              type="button"
              onClick={() => {
                document.getElementById('club-floor')?.scrollIntoView({ behavior: 'smooth' });
              }}
              className="min-h-[48px] inline-flex items-center gap-2 border border-[#194A35] bg-[#06140E] px-5 py-3 text-sm font-medium text-[#F4F1E8] hover:border-[#D4AF37]/60 transition-colors cursor-pointer whitespace-nowrap"
            >
              <QrCode className="h-4 w-4 text-[#D4AF37]" />
              Select Station
            </button>
          </div>
        </div>

        <div className="lg:col-span-7 relative min-h-[240px] lg:min-h-[380px] bg-[#050E0A]">
          <img
            src={HERO_IMAGE}
            alt="The Royal Break championship snooker hall"
            referrerPolicy="no-referrer"
            className="h-full w-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#06140E]/80 via-transparent to-transparent lg:bg-gradient-to-r lg:from-[#091E15]/80 lg:via-transparent lg:to-transparent" />
        </div>
      </section>

      {/* Full-width 4-column club summary strip */}
      <section className="mt-6 grid grid-cols-2 lg:grid-cols-4 border border-[#194A35] divide-y lg:divide-y-0 lg:divide-x divide-[#194A35] bg-[#071911]">
        <div className="p-5">
          <p className="text-xs text-[#84968B]">Available Now</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#7BE0A8]">
            {availableCount} / {stations.length}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#84968B]">Pool & Snooker Tables</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#F4F1E8]">
            {tableCount}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#84968B]">PS5 Lounges</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#F4F1E8]">
            {ps5Count}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-[#84968B]">Rates Start At</p>
          <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-[#E2C056]">
            ₹100/hr
          </p>
        </div>
      </section>

      {/* Category Filter + Floor Grid */}
      <section id="club-floor" className="mt-10">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[#194A35] pb-4">
          <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#F4F1E8]">
            Club Floor
          </h2>

          <div className="flex items-center gap-1 bg-[#050E0A] p-1 border border-[#194A35] self-start">
            {(['All', 'Table', 'PS5'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setCategoryFilter(tab)}
                className={`min-h-[38px] px-4 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  categoryFilter === tab
                    ? 'bg-[#D4AF37] text-[#06140E] font-semibold'
                    : 'text-[#B7C4BC] hover:text-[#F4F1E8]'
                }`}
              >
                {tab === 'Table' ? 'Tables' : tab}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {filteredStations.map((station) => (
            <button
              key={station.id}
              type="button"
              onClick={() => openStationById(station.id)}
              className="group flex flex-col text-left border border-[#194A35] bg-[#091E15] hover:border-[#D4AF37]/70 transition-colors overflow-hidden cursor-pointer"
            >
              <div className="relative h-44 w-full bg-[#050E0A] overflow-hidden">
                <img
                  src={getStationImage(station.imageKey, station.category)}
                  alt={station.name}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-[#091E15] via-[#091E15]/30 to-transparent" />
              </div>

              <div className="flex flex-1 flex-col p-5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-[#84968B]">
                    {station.category} · {station.subType}
                  </span>
                  <span className={`font-medium ${stationStatusTone(station.status)}`}>
                    {station.status}
                  </span>
                </div>

                <h3 className="mt-1.5 font-display text-xl font-semibold text-[#F4F1E8]">
                  {station.name}
                </h3>

                {station.category === 'PS5' ? (
                  <div className="mt-3 space-y-1 font-mono text-xs tabular-nums text-[#D9D5C7]">
                    <p>
                      2 Players: <span className="text-[#E2C056]">{formatCurrency(station.ps5TwoPlayerHourlyRate ?? station.hourlyRate)}/hr</span> · min {formatCurrency(station.ps5TwoPlayerMinCharge ?? station.minimumCharge)}
                    </p>
                    <p>
                      4 Players: <span className="text-[#E2C056]">{formatCurrency(station.ps5FourPlayerHourlyRate ?? 200)}/hr</span> · min {formatCurrency(station.ps5FourPlayerMinCharge ?? 60)}
                    </p>
                  </div>
                ) : (
                  <p className="mt-3 font-mono text-sm tabular-nums text-[#D9D5C7]">
                    <span className="text-[#E2C056] font-semibold">
                      {formatCurrency(station.hourlyRate)}/hr
                    </span>{' '}
                    · Minimum {formatCurrency(station.minimumCharge)}
                  </p>
                )}

                <div className="mt-auto pt-4 flex items-center justify-between border-t border-[#194A35]/80 text-xs text-[#B7C4BC]">
                  <span className="font-mono">{station.id}</span>
                  <span className="text-[#D4AF37] group-hover:underline">
                    {station.status === 'Available' ? 'Request game' : 'View status'}
                  </span>
                </div>
              </div>
            </button>
          ))}
        </div>
      </section>

      {scannerOpen && (
        <QrScannerModal
          onDetected={(stationId, token) => {
            setScannerOpen(false);
            openStationById(stationId, token);
          }}
          onClose={() => setScannerOpen(false)}
        />
      )}
    </div>
  );
}
