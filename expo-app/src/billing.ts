import type { CashDrawerTransaction, GameSession } from './types';

export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function calculateBillFromSeconds(
  elapsedSeconds: number,
  hourlyRate: number,
  minimumCharge: number,
): number {
  const safeSeconds = Math.max(0, Math.floor(elapsedSeconds));
  const timeCharge = (safeSeconds * hourlyRate) / 3600;
  return round2(Math.max(minimumCharge, timeCharge));
}

export function getElapsedSeconds(session: GameSession, nowMs: number): number {
  if (!session.startTime) return session.durationSeconds || 0;
  if (session.state === 'waiting_end_approval' && session.endRequestedAt) {
    return Math.max(0, Math.floor((session.endRequestedAt - session.startTime) / 1000));
  }
  if (session.state === 'ended' && session.endTime) {
    return Math.max(0, Math.floor((session.endTime - session.startTime) / 1000));
  }
  return Math.max(0, Math.floor((nowMs - session.startTime) / 1000));
}

export function formatCurrency(amount: number): string {
  const num = Number.isFinite(amount) ? amount : 0;
  return `₹${num.toFixed(2)}`;
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const hh = Math.floor(s / 3600);
  const mm = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export function formatDateTime(ts: number | null | undefined): string {
  if (!ts) return '—';
  const d = new Date(ts);
  return `${d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} ${d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

export function recalculateDrawer(txs: CashDrawerTransaction[]) {
  const chronological = [...txs].sort((a, b) => a.createdAt - b.createdAt);
  let running = 0;
  let openingBalance = 0;
  let customerCashCollected = 0;
  let offlineGameCash = 0;
  let cashAdded = 0;
  let cashWithdrawals = 0;
  let cashRefunds = 0;

  for (const tx of chronological) {
    if (tx.type === 'opening_balance') {
      openingBalance = round2(tx.amount);
      running = round2(running + tx.amount);
    } else if (tx.type === 'customer_cash') {
      customerCashCollected = round2(customerCashCollected + tx.amount);
      running = round2(running + tx.amount);
    } else if (tx.type === 'offline_game') {
      offlineGameCash = round2(offlineGameCash + tx.amount);
      running = round2(running + tx.amount);
    } else if (tx.type === 'owner_add') {
      cashAdded = round2(cashAdded + tx.amount);
      running = round2(running + tx.amount);
    } else if (tx.type === 'expense_withdrawal') {
      cashWithdrawals = round2(cashWithdrawals + Math.abs(tx.amount));
      running = round2(running - Math.abs(tx.amount));
    } else if (tx.type === 'cash_refund') {
      cashRefunds = round2(cashRefunds + Math.abs(tx.amount));
      running = round2(running - Math.abs(tx.amount));
    }
    tx.expectedBalanceAfter = running;
  }

  return {
    openingBalance,
    customerCashCollected,
    offlineGameCash,
    cashAdded,
    cashWithdrawals,
    cashRefunds,
    expectedCashBalance: running,
    transactions: [...chronological].reverse(),
  };
}
