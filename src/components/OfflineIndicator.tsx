import { WifiOff } from 'lucide-react';
import React, { useEffect, useState } from 'react';

export const OfflineIndicator: React.FC = () => {
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  if (isOnline) return null;

  return (
    <div className="no-print fixed bottom-4 left-4 right-4 sm:right-auto z-50 flex items-center gap-2 border border-[#F5A66B]/60 bg-[#091E15]/95 px-3.5 py-2.5 text-xs font-medium text-[#F5A66B] backdrop-blur-sm">
      <WifiOff className="h-4 w-4 shrink-0" />
      <span>Offline Mode — Showing cached tables until you reconnect.</span>
    </div>
  );
};
