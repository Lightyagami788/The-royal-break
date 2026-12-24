import { KeyRound, ShieldCheck, UserPlus } from 'lucide-react';
import { useState } from 'react';
import { api, setAuthToken } from '../lib/api';
import type { AuthUser } from '../types';

interface AuthGateProps {
  needsOwnerSetup: boolean;
  ownerEnvManaged: boolean;
  onAuthenticated: (user: AuthUser, token: string) => void;
  onBackToCustomer: () => void;
}

export function AuthGate({
  needsOwnerSetup,
  ownerEnvManaged,
  onAuthenticated,
  onBackToCustomer,
}: AuthGateProps) {
  const [setupMode, setSetupMode] = useState(needsOwnerSetup);
  const [username, setUsername] = useState(needsOwnerSetup ? 'dev' : '');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (setupMode && needsOwnerSetup) {
        const res = await api.setupOwner({
          username: username.trim(),
          displayName: displayName.trim() || 'Club Owner',
          password,
        });
        setAuthToken(res.token);
        onAuthenticated(res.user, res.token);
      } else {
        const res = await api.login({
          username: username.trim(),
          password,
        });
        setAuthToken(res.token);
        onAuthenticated(res.user, res.token);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md px-4 py-12 sm:py-16">
      <div className="border border-[#D4AF37]/30 bg-[#091E15] p-6 sm:p-8">
        <div className="flex items-center gap-2.5 text-[#D4AF37]">
          {setupMode && needsOwnerSetup ? (
            <UserPlus className="h-5 w-5" />
          ) : (
            <KeyRound className="h-5 w-5" />
          )}
          <h1 className="font-display text-2xl font-semibold text-[#F4F1E8]">
            {setupMode && needsOwnerSetup ? 'Claim Dev Account' : 'Dev, Owner & Staff Sign In'}
          </h1>
        </div>

        <p className="mt-2 text-sm text-[#B7C4BC]">
          {setupMode && needsOwnerSetup
            ? 'First-run setup: create the Dev password for The Royal Break. This form locks permanently once claimed.'
            : 'Sign in with your Dev, Owner, or Staff credentials to manage approvals, sessions, and billing.'}
        </p>

        {ownerEnvManaged && !needsOwnerSetup && (
          <div className="mt-4 flex items-start gap-2 border border-[#194A35] bg-[#06140E] p-3 text-xs text-[#B7C4BC]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-[#7BE0A8] mt-0.5" />
            <span>
              Main Admin password is managed by the server secret <code className="font-mono text-[#E2C056]">OWNER_PASSWORD</code>. Use username <code className="font-mono text-[#F4F1E8]">owner</code>.
            </span>
          </div>
        )}

        {error && (
          <div className="mt-4 border border-[#F28482]/40 bg-[#F28482]/10 px-4 py-2.5 text-sm text-[#FAD2D1]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          {setupMode && needsOwnerSetup && (
            <div>
              <label className="block text-xs font-medium text-[#B7C4BC]">Owner Display Name</label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="e.g. Ameya (Owner)"
                className="mt-1.5 min-h-[44px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8] placeholder-[#5B7065] focus:border-[#D4AF37] focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-[#B7C4BC]">Username</label>
            <input
              type="text"
              required
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder={setupMode ? 'owner' : 'Enter username'}
              className="mt-1.5 min-h-[44px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8] placeholder-[#5B7065] focus:border-[#D4AF37] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#B7C4BC]">Password</label>
            <input
              type="password"
              required
              minLength={setupMode ? 6 : 1}
              autoComplete={setupMode ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={setupMode ? 'Minimum 6 characters' : 'Enter password'}
              className="mt-1.5 min-h-[44px] w-full border border-[#194A35] bg-[#050E0A] px-3 text-sm text-[#F4F1E8] placeholder-[#5B7065] focus:border-[#D4AF37] focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={busy}
            className="min-h-[48px] w-full bg-[#D4AF37] px-5 py-3 text-sm font-semibold text-[#06140E] hover:bg-[#E2C056] disabled:opacity-50 transition-colors cursor-pointer"
          >
            {busy
              ? 'Verifying…'
              : setupMode && needsOwnerSetup
                ? 'Create Dev Account & Enter'
                : 'Sign In'}
          </button>
        </form>

        <div className="mt-5 flex items-center justify-between text-xs text-[#84968B]">
          {needsOwnerSetup ? (
            <button
              type="button"
              onClick={() => {
                setSetupMode(!setupMode);
                setError('');
              }}
              className="hover:text-[#D4AF37] cursor-pointer"
            >
              {setupMode ? 'Already have a staff login?' : 'Back to owner setup'}
            </button>
          ) : (
            <span>Sessions verified via server token</span>
          )}
          <button
            type="button"
            onClick={onBackToCustomer}
            className="text-[#B7C4BC] hover:text-[#F4F1E8] cursor-pointer"
          >
            Customer view
          </button>
        </div>
      </div>
    </div>
  );
}
