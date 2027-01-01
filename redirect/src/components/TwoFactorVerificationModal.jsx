import React, { useEffect, useMemo, useState } from 'react';
import { FaKey, FaMobileAlt, FaShieldAlt, FaTimes } from 'react-icons/fa';
import { SyncLoader } from 'react-spinners';
import './SellerDashboardLayout.css';
import '../pages/Home.css';

const METHOD_COPY = {
  authenticator: {
    label: 'Authenticator app',
    icon: FaKey,
    prompt: 'Enter the 6-digit code from your authenticator app.',
  },
  sms: {
    label: 'SMS code',
    icon: FaMobileAlt,
    prompt: 'Enter the 6-digit code sent to your mobile number.',
  },
};

const normalizeMethods = (twoFactor = {}) => {
  const methods = Array.isArray(twoFactor.methods) ? twoFactor.methods : [];
  return methods.filter((method) => METHOD_COPY[method]);
};

const TwoFactorVerificationModal = ({
  open,
  action,
  actionLabel,
  twoFactor,
  requestChallenge,
  verifyChallenge,
  onVerified,
  onClose,
}) => {
  const methods = useMemo(() => normalizeMethods(twoFactor), [twoFactor]);
  const preferred = methods.includes(twoFactor?.preferredMethod) ? twoFactor.preferredMethod : methods[0];
  const [method, setMethod] = useState(preferred || '');
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState('');
  const [loadingChallenge, setLoadingChallenge] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setMethod(preferred || '');
    setChallenge(null);
    setCode('');
    setError('');
  }, [open, preferred]);

  useEffect(() => {
    if (!open || !method || !action) return;
    let active = true;

    const startChallenge = async () => {
      setLoadingChallenge(true);
      setChallenge(null);
      setCode('');
      setError('');
      try {
        const data = await requestChallenge({ action, method });
        if (!active) return;
        setChallenge(data);
      } catch (challengeError) {
        if (active) {
          setError(challengeError.response?.data?.message || 'Could not start verification');
        }
      } finally {
        if (active) setLoadingChallenge(false);
      }
    };

    startChallenge();
    return () => {
      active = false;
    };
  }, [open, action, method, requestChallenge]);

  const selectedCopy = METHOD_COPY[method] || METHOD_COPY.authenticator;
  const SelectedIcon = selectedCopy.icon;
  const maskedSmsPhone = twoFactor?.smsPhoneMasked || twoFactor?.sms?.phoneMasked;

  const handleVerify = async (event) => {
    event.preventDefault();
    if (!challenge?.challengeId || !code) return;
    setVerifying(true);
    setError('');
    try {
      const data = await verifyChallenge({
        action,
        challengeId: challenge.challengeId,
        code,
        method,
      });
      onVerified(data.twoFactorToken);
    } catch (verifyError) {
      setError(verifyError.response?.data?.message || 'Invalid verification code');
    } finally {
      setVerifying(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="sd-theme sd-home-modal-backdrop fixed inset-0 z-[80] flex items-center justify-center p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div role="dialog" aria-modal="true" aria-label="Two-factor verification" className="sd-home-modal-card w-full max-w-md">
        <div className="mb-5 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="sd-home-modal-icon-badge shrink-0" style={{ width: 40, height: 40 }}>
              <FaShieldAlt />
            </div>
            <div>
              <h3 className="sd-display text-lg font-bold m-0" style={{ color: 'var(--sd-text-primary)' }}>Two-factor verification</h3>
              <p className="mt-1 text-sm mb-0" style={{ color: 'var(--sd-text-secondary)' }}>
                Verify to {actionLabel || 'continue'}.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="sd-icon-btn shrink-0"
            aria-label="Close"
          >
            <FaTimes size={14} />
          </button>
        </div>

        {methods.length > 1 && (
          <div className="mb-4 grid grid-cols-2 gap-2">
            {methods.map((item) => {
              const copy = METHOD_COPY[item];
              const Icon = copy.icon;
              const active = method === item;
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => setMethod(item)}
                  className="flex items-center justify-center gap-2 rounded-full border px-3 py-2 text-xs font-semibold transition"
                  style={
                    active
                      ? {
                          borderColor: 'var(--sd-brand-primary)',
                          background: 'color-mix(in srgb, var(--sd-brand-primary) 18%, var(--sd-bg-surface))',
                          color: 'var(--sd-text-primary)',
                        }
                      : {
                          borderColor: 'var(--sd-border-strong)',
                          background: 'var(--sd-bg-surface)',
                          color: 'var(--sd-text-secondary)',
                        }
                  }
                >
                  <Icon /> {copy.label}
                </button>
              );
            })}
          </div>
        )}

        <div
          className="rounded-xl border p-4"
          style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
        >
          <div className="mb-2 flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
            <SelectedIcon style={{ color: 'var(--sd-brand-primary)' }} />
            {selectedCopy.label}
          </div>
          <p className="text-xs m-0" style={{ color: 'var(--sd-text-secondary)' }}>
            {method === 'sms' && maskedSmsPhone
              ? `Code sent to ${maskedSmsPhone}.`
              : selectedCopy.prompt}
          </p>
        </div>

        <form onSubmit={handleVerify} className="mt-5">
          <input
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder="000000"
            className="mb-3 w-full rounded-xl border px-4 py-3 text-center text-2xl tracking-[0.3em] outline-none"
            style={{
              borderColor: 'var(--sd-border-strong)',
              background: 'var(--sd-bg-surface)',
              color: 'var(--sd-text-primary)',
            }}
            maxLength={6}
            required
            disabled={loadingChallenge}
          />

          {error && <p className="mb-3 text-sm font-semibold" style={{ color: 'var(--sd-danger)' }}>{error}</p>}

          <div className="flex gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="sd-home-btn-secondary justify-center px-5"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loadingChallenge || verifying || code.length < 6}
              className="sd-home-btn-primary flex-1 justify-center"
            >
              {loadingChallenge || verifying ? <SyncLoader color="currentColor" size={6} /> : 'Verify'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default TwoFactorVerificationModal;
