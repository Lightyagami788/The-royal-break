import QRCode from 'qrcode';
import { Printer, RefreshCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatCurrency } from '../lib/billing';
import type { Station } from '../types';

interface QrCodeModalProps {
  station: Station;
  clubName?: string;
  onRegenerate?: () => Promise<void>;
  onClose: () => void;
}

export function QrCodeModal({
  station,
  clubName = 'The Royal Break',
  onRegenerate,
  onClose,
}: QrCodeModalProps) {
  const [dataUrl, setDataUrl] = useState<string>('');
  const [busy, setBusy] = useState(false);

  const scanUrl = `${window.location.origin}/?station=${encodeURIComponent(
    station.id,
  )}&token=${encodeURIComponent(station.qrToken)}`;

  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(scanUrl, {
      width: 320,
      margin: 2,
      color: { dark: '#06140E', light: '#FFFFFF' },
    })
      .then((url) => {
        if (!cancelled) setDataUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [scanUrl]);

  const handleRegen = async () => {
    if (!onRegenerate) return;
    setBusy(true);
    try {
      await onRegenerate();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
      <div className="print-card relative w-full max-w-sm border border-[#D4AF37]/40 bg-[#071911] p-6 text-center text-[#F4F1E8]">
        <button
          onClick={onClose}
          className="no-print absolute top-4 right-4 flex h-10 w-10 items-center justify-center text-[#B7C4BC] hover:text-[#F4F1E8] cursor-pointer"
          aria-label="Close QR standee"
        >
          <X className="h-5 w-5" />
        </button>

        <p className="font-display text-xl font-semibold text-[#D4AF37]">{clubName}</p>
        <h3 className="mt-1 text-lg font-semibold text-[#F4F1E8]">{station.name}</h3>
        <p className="text-xs text-[#B7C4BC]">
          {station.category} · {station.subType} · ID {station.id}
        </p>

        <div className="mx-auto mt-5 flex h-64 w-64 items-center justify-center bg-white p-3">
          {dataUrl ? (
            <img src={dataUrl} alt={`QR code for ${station.name}`} className="h-full w-full object-contain" />
          ) : (
            <span className="text-xs text-neutral-600">Generating QR…</span>
          )}
        </div>

        <p className="mt-4 text-xs text-[#D9D5C7]">
          Scan with your phone camera to request a game
        </p>
        {station.category === 'PS5' ? (
          <p className="mt-1 font-mono text-xs tabular-nums text-[#E2C056]">
            2P: {formatCurrency(station.ps5TwoPlayerHourlyRate ?? station.hourlyRate)}/hr (min{' '}
            {formatCurrency(station.ps5TwoPlayerMinCharge ?? station.minimumCharge)}) · 4P:{' '}
            {formatCurrency(station.ps5FourPlayerHourlyRate ?? 200)}/hr (min{' '}
            {formatCurrency(station.ps5FourPlayerMinCharge ?? 60)})
          </p>
        ) : (
          <p className="mt-1 font-mono text-xs tabular-nums text-[#E2C056]">
            {formatCurrency(station.hourlyRate)}/hr · Minimum {formatCurrency(station.minimumCharge)}
          </p>
        )}

        <p className="mt-3 break-all font-mono text-[10px] text-[#84968B]">{scanUrl}</p>

        <div className="no-print mt-5 flex items-center gap-3">
          <button
            onClick={() => window.print()}
            className="flex-1 flex items-center justify-center gap-2 bg-[#D4AF37] px-4 py-2.5 text-sm font-semibold text-[#06140E] hover:bg-[#E2C056] cursor-pointer"
          >
            <Printer className="h-4 w-4" />
            Print Standee
          </button>
          {onRegenerate && (
            <button
              onClick={handleRegen}
              disabled={busy}
              className="flex items-center justify-center gap-2 border border-[#194A35] bg-[#0C261B] px-3 py-2.5 text-sm font-medium text-[#F4F1E8] hover:border-[#D4AF37]/60 disabled:opacity-50 cursor-pointer"
              title="Generate a new unique QR token"
            >
              <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
              Reset QR
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
