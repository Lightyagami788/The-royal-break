import type { GameSession, PS5PlayerMode, Station } from '../types';

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Official Royal Break Billing Formula:
 * Final bill = max(minimumCharge, actualElapsedSeconds * hourlyRate / 3600)
 * Equivalent to max(minimumCharge, actualElapsedMinutes * hourlyRate / 60)
 */
export function calculateBillFromSeconds(
  durationSeconds: number,
  hourlyRate: number,
  minimumCharge: number,
): number {
  const safeSeconds = Math.max(0, Math.floor(durationSeconds));
  const raw = (safeSeconds * hourlyRate) / 3600;
  return round2(Math.max(minimumCharge, raw));
}

export function getStationRateForMode(
  station: Pick<
    Station,
    | 'category'
    | 'hourlyRate'
    | 'minimumCharge'
    | 'ps5TwoPlayerHourlyRate'
    | 'ps5TwoPlayerMinCharge'
    | 'ps5FourPlayerHourlyRate'
    | 'ps5FourPlayerMinCharge'
  >,
  playerMode?: PS5PlayerMode,
): { hourlyRate: number; minimumCharge: number } {
  if (station.category === 'PS5') {
    if (playerMode === '4P') {
      return {
        hourlyRate: station.ps5FourPlayerHourlyRate ?? 200,
        minimumCharge: station.ps5FourPlayerMinCharge ?? 60,
      };
    }
    return {
      hourlyRate: station.ps5TwoPlayerHourlyRate ?? station.hourlyRate ?? 120,
      minimumCharge: station.ps5TwoPlayerMinCharge ?? station.minimumCharge ?? 40,
    };
  }
  return {
    hourlyRate: station.hourlyRate,
    minimumCharge: station.minimumCharge,
  };
}

export function getElapsedSeconds(
  session: Pick<GameSession, 'state' | 'startTime' | 'endTime' | 'endRequestedAt' | 'durationSeconds'>,
  nowMs: number,
): number {
  if (session.state === 'waiting_end_approval' && session.startTime !== null) {
    const endRef = session.endRequestedAt ?? nowMs;
    return Math.max(0, Math.floor((endRef - session.startTime) / 1000));
  }
  if (session.state === 'active' && session.startTime !== null) {
    return Math.max(0, Math.floor((nowMs - session.startTime) / 1000));
  }
  return Math.max(0, session.durationSeconds || 0);
}

export function formatDuration(totalSeconds: number): string {
  const secs = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

export function formatDurationReadable(totalSeconds: number): string {
  const secs = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}h ${m}m ${s}s`;
  if (m > 0) return `${m}m ${s}s`;
  return `${s}s`;
}

export function formatCurrency(amount: number): string {
  const rounded = round2(Number.isFinite(amount) ? amount : 0);
  return `₹${rounded.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatDateTime(ts: number | null | undefined): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

export function formatTimeShort(ts: number | null | undefined): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}
