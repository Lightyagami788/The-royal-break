import { Html5Qrcode } from 'html5-qrcode';
import { Camera, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface QrScannerModalProps {
  onDetected: (stationId: string, token?: string) => void;
  onClose: () => void;
}

export function QrScannerModal({ onDetected, onClose }: QrScannerModalProps) {
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const [error, setError] = useState<string>('');
  const [manualCode, setManualCode] = useState('');
  const [started, setStarted] = useState(false);

  const parseDecodedText = (text: string) => {
    const trimmed = text.trim();
    try {
      const url = new URL(trimmed);
      const station = url.searchParams.get('station');
      const token = url.searchParams.get('token') || undefined;
      if (station) return { stationId: station, token };
    } catch {
      // Not a URL; treat as raw station ID
    }
    return { stationId: trimmed.toUpperCase(), token: undefined };
  };

  useEffect(() => {
    let active = true;
    const regionId = 'royal-break-qr-reader';

    const start = async () => {
      try {
        const html5 = new Html5Qrcode(regionId);
        scannerRef.current = html5;
        await html5.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          (decodedText) => {
            if (!active) return;
            const parsed = parseDecodedText(decodedText);
            if (parsed.stationId) {
              active = false;
              html5.stop().catch(() => {});
              onDetected(parsed.stationId, parsed.token);
            }
          },
          () => {},
        );
        if (active) setStarted(true);
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error
              ? 'Camera access unavailable. Allow camera permission or enter the station ID below.'
              : 'Could not open camera scanner.',
          );
        }
      }
    };

    start();

    return () => {
      active = false;
      const inst = scannerRef.current;
      if (inst && inst.isScanning) {
        inst.stop().catch(() => {});
      }
    };
  }, [onDetected]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    const parsed = parseDecodedText(manualCode);
    onDetected(parsed.stationId, parsed.token);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm">
      <div className="relative w-full max-w-md border border-[#D4AF37]/30 bg-[#071911] p-6 text-[#F4F1E8]">
        <button
          onClick={onClose}
          className="absolute top-4 right-4 flex h-10 w-10 items-center justify-center text-[#B7C4BC] hover:text-[#F4F1E8] cursor-pointer"
          aria-label="Close scanner"
        >
          <X className="h-5 w-5" />
        </button>

        <div className="flex items-center gap-2.5 text-[#D4AF37]">
          <Camera className="h-5 w-5" />
          <h3 className="font-display text-xl font-semibold">Scan Table QR</h3>
        </div>
        <p className="mt-1 text-sm text-[#B7C4BC]">
          Point your camera at the QR standee on your Table or PS5 station.
        </p>

        <div className="mt-4 overflow-hidden border border-[#194A35] bg-[#040B08]">
          <div id="royal-break-qr-reader" className="min-h-[240px] w-full" />
        </div>

        {!started && !error && (
          <p className="mt-2 text-center text-xs text-[#84968B]">Starting camera…</p>
        )}
        {error && (
          <p className="mt-3 text-xs text-[#F5A66B]">{error}</p>
        )}

        <form onSubmit={handleManualSubmit} className="mt-5 border-t border-[#194A35] pt-4">
          <label className="block text-xs font-medium text-[#B7C4BC]">
            Or enter station ID manually
          </label>
          <div className="mt-2 flex gap-2">
            <input
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="e.g. TBL-P01 or PS5-01"
              className="flex-1 border border-[#194A35] bg-[#050E0A] px-3 py-2.5 font-mono text-sm text-[#F4F1E8] placeholder-[#5B7065] focus:border-[#D4AF37] focus:outline-none"
            />
            <button
              type="submit"
              className="bg-[#D4AF37] px-4 py-2.5 text-sm font-semibold text-[#06140E] hover:bg-[#E2C056] cursor-pointer whitespace-nowrap"
            >
              Open
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
