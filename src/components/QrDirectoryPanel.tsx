import QRCode from 'qrcode';
import { Printer, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { formatCurrency } from '../lib/billing';
import type { Station, StationCategory } from '../types';

interface QrDirectoryPanelProps {
  stations: Station[];
  clubName: string;
  isOwner: boolean;
  onRefresh: () => Promise<void>;
}

export function QrDirectoryPanel({
  stations,
  clubName,
  isOwner,
  onRefresh,
}: QrDirectoryPanelProps) {
  const [catFilter, setCatFilter] = useState<'All' | StationCategory>('All');
  const [qrCache, setQrCache] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const allActiveStations = useMemo(
    () => stations.filter((s) => s.active && Boolean(s.qrToken)),
    [stations],
  );

  // Stable primitive key so QR generation only runs when a station ID or token actually changes
  const cacheSignature = useMemo(
    () => allActiveStations.map((s) => `${s.id}:${s.qrToken}`).join('|'),
    [allActiveStations],
  );

  const visibleStations = useMemo(
    () =>
      stations.filter(
        (s) => s.active && (catFilter === 'All' || s.category === catFilter),
      ),
    [stations, catFilter],
  );

  useEffect(() => {
    let cancelled = false;
    const origin = window.location.origin;

    const missing = allActiveStations.filter((st) => {
      const key = `${st.id}:${st.qrToken}`;
      return !qrCache[key];
    });

    if (missing.length === 0) return;

    Promise.all(
      missing.map(async (st) => {
        const key = `${st.id}:${st.qrToken}`;
        const url = `${origin}/?station=${encodeURIComponent(
          st.id,
        )}&token=${encodeURIComponent(st.qrToken)}`;
        try {
          const dataUrl = await QRCode.toDataURL(url, {
            width: 260,
            margin: 2,
            color: { dark: '#06140E', light: '#FFFFFF' },
          });
          return [key, dataUrl] as const;
        } catch {
          return null;
        }
      }),
    ).then((entries) => {
      if (cancelled) return;
      const updates: Record<string, string> = {};
      for (const entry of entries) {
        if (entry) updates[entry[0]] = entry[1];
      }
      if (Object.keys(updates).length > 0) {
        setQrCache((prev) => ({ ...prev, ...updates }));
      }
    });

    return () => {
      cancelled = true;
    };
    // Only re-run when station IDs or qrTokens actually change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheSignature]);

  const handleReset = async (stationId: string) => {
    setBusyId(stationId);
    setError('');
    try {
      await api.regenerateQr(stationId);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset QR code.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between border-b border-[#194A35] pb-4">
        <div>
          <h2 className="font-display text-2xl font-semibold text-[#F4F1E8]">
            Station QR Codes
          </h2>
          <p className="mt-1 text-sm text-[#B7C4BC]">
            Permanent QR codes generated once per Table and PS5 station. Print and place each standee directly on its table or booth.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 border border-[#194A35] bg-[#050E0A] p-1">
            {(['All', 'Table', 'PS5'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setCatFilter(t)}
                className={`px-3 py-1.5 text-xs font-medium cursor-pointer ${
                  catFilter === t
                    ? 'bg-[#D4AF37] text-[#06140E] font-semibold'
                    : 'text-[#B7C4BC] hover:text-[#F4F1E8]'
                }`}
              >
                {t === 'Table' ? 'Tables' : t}
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 bg-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#06140E] hover:bg-[#E2C056] cursor-pointer whitespace-nowrap"
          >
            <Printer className="h-4 w-4" />
            Print All QRs
          </button>
        </div>
      </div>

      {error && (
        <div className="border border-[#F28482]/40 bg-[#F28482]/10 px-4 py-2.5 text-sm text-[#FAD2D1]">
          {error}
        </div>
      )}

      <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {visibleStations.map((st) => {
          const cacheKey = `${st.id}:${st.qrToken || ''}`;
          const scanUrl = `${window.location.origin}/?station=${encodeURIComponent(
            st.id,
          )}&token=${encodeURIComponent(st.qrToken || '')}`;
          return (
            <div
              key={st.id}
              className="print-card border border-[#194A35] bg-[#091E15] p-5 text-center flex flex-col items-center"
            >
              <p className="font-display text-lg font-semibold text-[#D4AF37]">{clubName}</p>
              <h3 className="mt-0.5 text-base font-semibold text-[#F4F1E8]">{st.name}</h3>
              <p className="text-xs text-[#84968B]">
                {st.category} · {st.subType} · {st.id}
              </p>

              <div className="mt-4 flex h-48 w-48 items-center justify-center bg-white p-2.5">
                {qrCache[cacheKey] ? (
                  <img
                    src={qrCache[cacheKey]}
                    alt={`QR code for ${st.name}`}
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <span className="text-xs text-neutral-600">Loading QR…</span>
                )}
              </div>

              {st.category === 'PS5' ? (
                <p className="mt-3 font-mono text-[11px] tabular-nums text-[#E2C056]">
                  2P: {formatCurrency(st.ps5TwoPlayerHourlyRate ?? st.hourlyRate)}/hr · 4P:{' '}
                  {formatCurrency(st.ps5FourPlayerHourlyRate ?? 200)}/hr
                </p>
              ) : (
                <p className="mt-3 font-mono text-[11px] tabular-nums text-[#E2C056]">
                  {formatCurrency(st.hourlyRate)}/hr · Min {formatCurrency(st.minimumCharge)}
                </p>
              )}

              <p className="mt-2 break-all font-mono text-[10px] text-[#84968B]">{scanUrl}</p>

              {isOwner && (
                <button
                  type="button"
                  disabled={busyId === st.id}
                  onClick={() => handleReset(st.id)}
                  className="no-print mt-4 inline-flex items-center gap-1.5 border border-[#194A35] bg-[#06140E] px-3 py-1.5 text-xs text-[#B7C4BC] hover:border-[#D4AF37]/60 hover:text-[#F4F1E8] disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${busyId === st.id ? 'animate-spin' : ''}`} />
                  Reset QR
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
