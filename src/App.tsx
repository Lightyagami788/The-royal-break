/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Menu, X } from 'lucide-react';
import React, { Component, useCallback, useEffect, useRef, useState } from 'react';
import { AdminConsole } from './components/AdminConsole';
import { AuthGate } from './components/AuthGate';
import { CustomerView } from './components/CustomerView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { api, setAuthToken } from './lib/api';
import { testFirestoreConnection } from './lib/firebase';
import type { AuthUser, GameSession, PublicClubInfo, PublicStationView } from './types';

class ErrorBoundary extends Component<
  { children: React.ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error.message || 'Unexpected error.' };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-[#06140E] text-[#F4F1E8] flex items-center justify-center p-6">
          <div className="max-w-md border border-[#D4AF37]/40 bg-[#091E15] p-6 text-center space-y-4">
            <h1 className="font-display text-2xl font-semibold text-[#D4AF37]">The Royal Break</h1>
            <p className="text-sm text-[#B7C4BC]">
              Something went wrong while loading this view. Please refresh to reconnect safely.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="bg-[#D4AF37] px-5 py-2.5 text-sm font-semibold text-[#06140E] cursor-pointer"
            >
              Reload App
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

type AppView = 'customer' | 'auth' | 'console';

function RoyalBreakApp() {
  const [view, setView] = useState<AppView>('customer');
  const [clubInfo, setClubInfo] = useState<PublicClubInfo | null>(null);
  const [stations, setStations] = useState<PublicStationView[]>([]);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);

  const [liveSessionEvent, setLiveSessionEvent] = useState<GameSession | null>(null);
  const [realtimeTick, setRealtimeTick] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const authTokenRef = useRef<string | null>(null);

  // Parse initial QR scan URL query params (?station=TBL-P01&token=...)
  const [initialScan] = useState(() => {
    const params = new URLSearchParams(window.location.search);
    return {
      stationId: params.get('station') || undefined,
      token: params.get('token') || undefined,
    };
  });

  const refreshPublic = useCallback(async () => {
    try {
      const info = await api.getPublicInfo();
      setClubInfo(info);
      setStations(info.stations);
      setServerOffsetMs(info.serverTime - Date.now());
      setLoadError('');
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to reach The Royal Break server.');
    }
  }, []);

  // Boot: load club info + check Firebase connection
  useEffect(() => {
    refreshPublic();
    testFirestoreConnection().catch(() => {});
  }, [refreshPublic]);

  // Real-time WebSocket connection with automatic reconnect & server-clock sync
  useEffect(() => {
    let closedByUnmount = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (authTokenRef.current) {
          ws.send(JSON.stringify({ type: 'auth', token: authTokenRef.current }));
        }
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as {
            type?: string;
            serverTime?: number;
            stations?: PublicStationView[];
            session?: GameSession;
          };
          if (typeof msg.serverTime === 'number') {
            setServerOffsetMs(msg.serverTime - Date.now());
          }
          if (msg.type === 'init' || msg.type === 'stations:updated') {
            if (Array.isArray(msg.stations)) {
              setStations(msg.stations.filter((s) => s.active));
            }
            setRealtimeTick((t) => t + 1);
          } else if (msg.type === 'session:updated' && msg.session) {
            setLiveSessionEvent({ ...msg.session });
            setRealtimeTick((t) => t + 1);
          } else if (
            msg.type === 'request:created' ||
            msg.type === 'end_request:created' ||
            msg.type === 'drawer:updated' ||
            msg.type === 'alert:owner'
          ) {
            setRealtimeTick((t) => t + 1);
          }
        } catch {
          // ignore malformed frame
        }
      };

      ws.onclose = () => {
        if (!closedByUnmount) {
          reconnectTimer = setTimeout(connect, 2500);
        }
      };
    };

    connect();

    return () => {
      closedByUnmount = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current) wsRef.current.close();
    };
  }, []);

  const handleAuthenticated = (user: AuthUser, token: string) => {
    authTokenRef.current = token;
    setAuthUser(user);
    setView('console');
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'auth', token }));
    }
    refreshPublic();
  };

  const handleLogout = () => {
    authTokenRef.current = null;
    setAuthToken(null);
    setAuthUser(null);
    setView('customer');
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'logout' }));
    }
    refreshPublic();
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#06140E] text-[#F4F1E8]">
      {/* Strict 3-Zone Top Bar Contract + Responsive Mobile Menu */}
      <header className="no-print sticky top-0 z-30 border-b border-[#194A35] bg-[#050E0A]/95 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between gap-3 sm:gap-8 px-3 sm:px-6">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              setView('customer');
              setMobileMenuOpen(false);
            }}
            className="font-display text-lg sm:text-2xl font-semibold tracking-tight text-[#D4AF37] whitespace-nowrap shrink-0 cursor-pointer"
          >
            The Royal Break
          </button>

          {/* Zone 2: Clean single-line text nav links (md+) */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-[#B7C4BC]">
            <button
              type="button"
              onClick={() => {
                setView('customer');
                setTimeout(() => {
                  document.getElementById('club-floor')?.scrollIntoView({ behavior: 'smooth' });
                }, 50);
              }}
              className="hover:text-[#F4F1E8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Tables & PS5
            </button>
            <button
              type="button"
              onClick={() => setView('customer')}
              className={`hover:text-[#F4F1E8] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                view === 'customer' ? 'text-[#F4F1E8]' : ''
              }`}
            >
              QR Check-in
            </button>
            {authUser && (
              <button
                type="button"
                onClick={() => setView('console')}
                className={`hover:text-[#F4F1E8] transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  view === 'console' ? 'text-[#F4F1E8]' : ''
                }`}
              >
                Dashboard
              </button>
            )}
          </nav>

          {/* Zone 3: Install App + 1 Primary Action + Mobile Menu Toggle (< md) */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton compact className="hidden sm:inline-flex" />
            {view === 'console' && authUser ? (
              <button
                type="button"
                onClick={() => {
                  setView('customer');
                  setMobileMenuOpen(false);
                }}
                className="min-h-[38px] border border-[#D4AF37]/60 bg-[#0C261B] px-3 sm:px-4 py-1.5 text-xs font-medium text-[#E2C056] hover:bg-[#D4AF37] hover:text-[#06140E] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Customer View
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setView(authUser ? 'console' : 'auth');
                  setMobileMenuOpen(false);
                }}
                className="min-h-[38px] bg-[#D4AF37] px-3 sm:px-4 py-1.5 text-xs font-semibold text-[#06140E] hover:bg-[#E2C056] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {authUser ? 'Console' : 'Staff Portal'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="md:hidden inline-flex h-[38px] w-[38px] items-center justify-center border border-[#194A35] bg-[#06140E] text-[#E2C056] hover:border-[#D4AF37] cursor-pointer"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Dropdown Navigation (< md) so no link is ever hidden */}
        {mobileMenuOpen && (
          <nav className="md:hidden border-t border-[#194A35] bg-[#071911] px-4 py-3 flex flex-col gap-1 text-sm">
            <button
              type="button"
              onClick={() => {
                setView('customer');
                setMobileMenuOpen(false);
                setTimeout(() => {
                  document.getElementById('club-floor')?.scrollIntoView({ behavior: 'smooth' });
                }, 50);
              }}
              className="py-2 text-left text-[#D9D5C7] hover:text-[#E2C056] cursor-pointer"
            >
              Tables & PS5
            </button>
            <button
              type="button"
              onClick={() => {
                setView('customer');
                setMobileMenuOpen(false);
              }}
              className={`py-2 text-left hover:text-[#E2C056] cursor-pointer ${
                view === 'customer' ? 'text-[#E2C056] font-medium' : 'text-[#D9D5C7]'
              }`}
            >
              QR Check-in
            </button>
            <button
              type="button"
              onClick={() => {
                setView(authUser ? 'console' : 'auth');
                setMobileMenuOpen(false);
              }}
              className={`py-2 text-left hover:text-[#E2C056] cursor-pointer ${
                view === 'console' ? 'text-[#E2C056] font-medium' : 'text-[#D9D5C7]'
              }`}
            >
              {authUser ? 'Staff / Dev Dashboard' : 'Staff & Dev Sign In'}
            </button>
            <div className="pt-2">
              <PWAInstallButton className="w-full" />
            </div>
          </nav>
        )}
      </header>

      <div className="flex-1">
        {loadError && (
          <div className="mx-auto max-w-3xl px-4 pt-6">
            <div className="border border-[#F28482]/40 bg-[#F28482]/10 px-4 py-3 text-sm text-[#FAD2D1]">
              {loadError}
            </div>
          </div>
        )}

        {view === 'customer' && (
          <CustomerView
            clubInfo={clubInfo}
            stations={stations}
            serverOffsetMs={serverOffsetMs}
            liveSessionEvent={liveSessionEvent}
            initialStationId={initialScan.stationId}
            initialQrToken={initialScan.token}
            onRefreshPublic={refreshPublic}
          />
        )}

        {view === 'auth' && (
          <AuthGate
            needsOwnerSetup={Boolean(clubInfo?.needsOwnerSetup)}
            ownerEnvManaged={Boolean(clubInfo?.ownerEnvManaged)}
            onAuthenticated={handleAuthenticated}
            onBackToCustomer={() => setView('customer')}
          />
        )}

        {view === 'console' && authUser && (
          <AdminConsole
            user={authUser}
            serverOffsetMs={serverOffsetMs}
            realtimeTick={realtimeTick}
            onLogout={handleLogout}
            onBackToCustomer={() => setView('customer')}
          />
        )}
      </div>

      <footer className="no-print mt-12 border-t border-[#194A35] bg-[#050E0A] py-6">
        <div className="mx-auto flex max-w-[1440px] flex-col sm:flex-row items-center justify-between gap-2 px-4 sm:px-6 text-xs text-[#84968B]">
          <span>{clubInfo?.clubName || 'The Royal Break'} · Snooker, Pool & PS5 Club</span>
          <span>{clubInfo?.address || 'Server-synced timing & billing'}</span>
        </div>
      </footer>
      <OfflineIndicator />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <RoyalBreakApp />
    </ErrorBoundary>
  );
}
