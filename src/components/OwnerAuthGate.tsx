import { FormEvent, useState } from 'react';
import { AlertTriangle, KeyRound, Loader2, Lock, ShieldCheck } from 'lucide-react';

interface OwnerAuthGateProps {
  loadingStatus: boolean;
  needsSetup: boolean;
  pinSource: 'env' | 'setup' | 'unset';
  initialError?: string | null;
  onAuthenticated: (token: string, expiresAt?: string) => void;
}

export function OwnerAuthGate({
  loadingStatus,
  needsSetup,
  pinSource,
  initialError = null,
  onAuthenticated,
}: OwnerAuthGateProps) {
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(initialError);

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const trimmed = pin.trim();
    if (!trimmed) {
      setAuthError('Enter the Owner PIN to sign in.');
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch('/api/owner/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: trimmed }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setAuthError(
          payload && typeof payload.error === 'string'
            ? payload.error
            : 'Not authorized. Please check the Owner PIN.'
        );
        return;
      }
      if (typeof payload?.token === 'string' && payload.token.trim()) {
        setPin('');
        onAuthenticated(payload.token, payload.expiresAt);
      } else {
        setAuthError('Server did not return a valid owner session.');
      }
    } catch {
      setAuthError('Unable to reach server. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSetupSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    const trimmed = pin.trim();
    if (trimmed.length < 4) {
      setAuthError('Owner PIN must be at least 4 characters.');
      return;
    }
    if (trimmed !== confirmPin.trim()) {
      setAuthError('PIN entries do not match.');
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await fetch('/api/owner/auth/setup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: trimmed }),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        setAuthError(
          payload && typeof payload.error === 'string'
            ? payload.error
            : 'Unable to save Owner PIN.'
        );
        return;
      }
      if (typeof payload?.token === 'string' && payload.token.trim()) {
        setPin('');
        setConfirmPin('');
        onAuthenticated(payload.token, payload.expiresAt);
      } else {
        setAuthError('Server did not return a valid owner session.');
      }
    } catch {
      setAuthError('Unable to reach server. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loadingStatus) {
    return (
      <div className="h-dvh w-full flex items-center justify-center bg-[#F7F8FA] p-6">
        <div className="flex items-center gap-2.5 text-sm text-[#54656f]">
          <Loader2 className="w-4 h-4 animate-spin text-[#008069]" aria-hidden="true" />
          <span>Checking owner access...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="h-dvh w-full overflow-y-auto bg-[#F7F8FA] flex items-center justify-center p-4 sm:p-6">
      <div className="max-w-sm w-full bg-white border border-black/10 rounded-2xl p-6 sm:p-7 shadow-xs space-y-5">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-[#E7F8F0] text-[#008069] flex items-center justify-center shrink-0">
            {needsSetup ? (
              <KeyRound className="w-5 h-5" aria-hidden="true" />
            ) : (
              <Lock className="w-5 h-5" aria-hidden="true" />
            )}
          </div>
          <div className="min-w-0">
            <h1 className="text-base font-semibold text-[#111b21]">
              {needsSetup ? 'Set Up Owner PIN' : 'KiranaTap Owner Sign-In'}
            </h1>
            <p className="text-xs text-[#667781]">
              {needsSetup
                ? 'First-run setup for owner desk access'
                : 'Enter your shop owner PIN to continue'}
            </p>
          </div>
        </div>

        {needsSetup ? (
          <p className="text-xs text-[#54656f] leading-relaxed">
            <span className="font-mono font-semibold text-[#111b21]">OWNER_PIN</span> is not set in
            the server environment yet. Create a temporary PIN for this server session, or set{' '}
            <span className="font-mono text-[#111b21]">OWNER_PIN</span> in Settings &rarr; Secrets
            for persistent protection.
          </p>
        ) : (
          <p className="text-xs text-[#54656f] leading-relaxed">
            {pinSource === 'env'
              ? 'Protected by server OWNER_PIN. All inventory, FAQ, order decision, and log actions require a verified owner session.'
              : 'All inventory, FAQ, order decision, and audit log controls require a verified owner session.'}
          </p>
        )}

        {authError && (
          <div
            role="alert"
            className="bg-[#FEF2F2] border border-[#FECACA] rounded-lg p-3 flex items-start gap-2 text-xs text-[#991B1B]"
          >
            <AlertTriangle className="w-4 h-4 text-[#DC2626] shrink-0 mt-0.5" aria-hidden="true" />
            <span className="break-words">{authError}</span>
          </div>
        )}

        {needsSetup ? (
          <form onSubmit={handleSetupSubmit} className="space-y-3.5">
            <div>
              <label
                htmlFor="setup-owner-pin"
                className="block text-xs font-medium text-[#54656f] mb-1"
              >
                Create Owner PIN (min 4 characters)
              </label>
              <input
                id="setup-owner-pin"
                type="password"
                autoComplete="new-password"
                autoFocus
                required
                minLength={4}
                maxLength={64}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="Enter a secure PIN"
                className="w-full rounded-xl border border-black/15 bg-white px-3.5 py-2.5 min-h-[44px] text-sm font-mono text-[#111b21] focus:outline-none focus:ring-2 focus:ring-[#008069]/30 focus:border-[#008069]"
              />
            </div>

            <div>
              <label
                htmlFor="confirm-owner-pin"
                className="block text-xs font-medium text-[#54656f] mb-1"
              >
                Confirm Owner PIN
              </label>
              <input
                id="confirm-owner-pin"
                type="password"
                autoComplete="new-password"
                required
                minLength={4}
                maxLength={64}
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value)}
                placeholder="Re-enter PIN"
                className="w-full rounded-xl border border-black/15 bg-white px-3.5 py-2.5 min-h-[44px] text-sm font-mono text-[#111b21] focus:outline-none focus:ring-2 focus:ring-[#008069]/30 focus:border-[#008069]"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting || pin.trim().length < 4 || !confirmPin.trim()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#008069] hover:bg-[#006B58] active:scale-[0.98] text-white text-sm font-semibold transition-all disabled:opacity-55 cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Activating Owner PIN...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                  <span>Set PIN &amp; Sign In</span>
                </>
              )}
            </button>
          </form>
        ) : (
          <form onSubmit={handleLoginSubmit} className="space-y-3.5">
            <div>
              <label
                htmlFor="owner-pin-input"
                className="block text-xs font-medium text-[#54656f] mb-1"
              >
                Owner PIN
              </label>
              <input
                id="owner-pin-input"
                type="password"
                autoComplete="current-password"
                autoFocus
                required
                maxLength={64}
                value={pin}
                onChange={(e) => setPin(e.target.value)}
                placeholder="Enter Owner PIN"
                className="w-full rounded-xl border border-black/15 bg-white px-3.5 py-2.5 min-h-[44px] text-sm font-mono text-[#111b21] focus:outline-none focus:ring-2 focus:ring-[#008069]/30 focus:border-[#008069]"
              />
            </div>

            <button
              type="submit"
              disabled={isSubmitting || !pin.trim()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-[#008069] hover:bg-[#006B58] active:scale-[0.98] text-white text-sm font-semibold transition-all disabled:opacity-55 cursor-pointer"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  <span>Verifying PIN...</span>
                </>
              ) : (
                <>
                  <Lock className="w-4 h-4" aria-hidden="true" />
                  <span>Unlock Owner Desk</span>
                </>
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
