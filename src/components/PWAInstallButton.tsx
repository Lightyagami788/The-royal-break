import { Download, Share, X } from 'lucide-react';
import React, { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
  className?: string;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  compact = false,
  className = '',
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 border border-[#D4AF37]/60 bg-[#0C261B] px-3 py-1.5 text-xs font-medium text-[#E2C056] hover:bg-[#D4AF37] hover:text-[#06140E] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${className}`}
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>{compact ? 'Install' : 'Install App'}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`inline-flex min-h-[38px] items-center justify-center gap-1.5 border border-[#D4AF37]/60 bg-[#0C261B] px-3 py-1.5 text-xs font-medium text-[#E2C056] hover:bg-[#D4AF37] hover:text-[#06140E] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${className}`}
        >
          <Share className="h-3.5 w-3.5 shrink-0" />
          <span>{compact ? 'Install' : 'Install App'}</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm">
            <div className="w-full max-w-sm border border-[#D4AF37]/40 bg-[#071911] p-6 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <img
                    src="/apple-touch-icon.png"
                    alt="The Royal Break icon"
                    className="h-12 w-12 border border-[#D4AF37]/30"
                  />
                  <div>
                    <h3 className="font-display text-lg font-semibold text-[#F4F1E8]">
                      Install Royal Break
                    </h3>
                    <p className="text-xs text-[#84968B]">Add to iPhone / iPad Home Screen</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Close install instructions"
                  className="text-[#84968B] hover:text-[#F4F1E8] cursor-pointer"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <ol className="space-y-2.5 border-y border-[#194A35] py-4 text-sm text-[#D9D5C7]">
                <li>
                  1. Tap the <strong className="text-[#F0D98B]">Share</strong> button in Safari&apos;s toolbar.
                </li>
                <li>
                  2. Scroll down and tap{' '}
                  <strong className="text-[#F0D98B]">Add to Home Screen</strong>.
                </li>
                <li>
                  3. Tap <strong className="text-[#F0D98B]">Add</strong> — the Royal Break icon will appear on your home screen.
                </li>
              </ol>

              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full min-h-[42px] bg-[#D4AF37] text-sm font-semibold text-[#06140E] hover:bg-[#E2C056] cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
