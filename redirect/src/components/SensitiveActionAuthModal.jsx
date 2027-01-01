import React, { useEffect, useMemo, useState } from 'react';
import { FaFingerprint, FaKey, FaShieldAlt, FaTimes } from 'react-icons/fa';
import { SyncLoader } from 'react-spinners';
import api from '../services/api';
import './SellerDashboardLayout.css';
import '../pages/Home.css';

const createRandomBuffer = (length = 32) => {
  const buffer = new Uint8Array(length);
  if (window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(buffer);
  }
  return buffer;
};

const isMobileLike = () =>
  typeof window !== 'undefined' &&
  window.matchMedia &&
  window.matchMedia('(pointer: coarse)').matches;

const runBiometricHumanCheck = async () => {
  if (!window.PublicKeyCredential || !navigator.credentials?.create) {
    throw new Error('Biometric verification is not available on this device.');
  }

  const credential = await navigator.credentials.create({
    publicKey: {
      challenge: createRandomBuffer(32),
      rp: { name: 'Lekhon' },
      user: {
        id: createRandomBuffer(16),
        name: 'lekhon-human-check',
        displayName: 'Lekhon human check',
      },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      timeout: 60000,
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
      },
      attestation: 'none',
    },
  });

  return Boolean(credential);
};

const SensitiveActionAuthModal = ({
  open,
  action,
  actionLabel,
  title,
  description,
  onClose,
  onVerified,
  onForgotPassword,
}) => {
  const [password, setPassword] = useState('');
  const [manualHumanVerified, setManualHumanVerified] = useState(false);
  const [biometricAvailable, setBiometricAvailable] = useState(false);
  const [biometricVerified, setBiometricVerified] = useState(false);
  const [biometricLoading, setBiometricLoading] = useState(false);
  const [biometricError, setBiometricError] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [attemptsRemaining, setAttemptsRemaining] = useState(null);
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockedUntil, setLockedUntil] = useState(null);
  const [showForgotPassword, setShowForgotPassword] = useState(false);

  const humanVerified = manualHumanVerified || biometricVerified;
  const lockedLabel = useMemo(() => {
    if (!lockedUntil) return '';
    try {
      return new Date(lockedUntil).toLocaleString();
    } catch {
      return '';
    }
  }, [lockedUntil]);

  useEffect(() => {
    if (!open) return;

    setPassword('');
    setManualHumanVerified(false);
    setBiometricVerified(false);
    setBiometricError('');
    setError('');
    setAttemptsRemaining(null);
    setFailedAttempts(0);
    setLockedUntil(null);
    setShowForgotPassword(false);

    let active = true;
    const detectBiometric = async () => {
      try {
        const available = Boolean(
          isMobileLike() &&
          window.PublicKeyCredential &&
          PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable &&
          await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
        );
        if (active) setBiometricAvailable(available);
      } catch {
        if (active) setBiometricAvailable(false);
      }
    };

    detectBiometric();
    return () => {
      active = false;
    };
  }, [open]);

  const handleBiometricCheck = async () => {
    setBiometricLoading(true);
    setBiometricError('');
    try {
      await runBiometricHumanCheck();
      setBiometricVerified(true);
      setManualHumanVerified(false);
    } catch (checkError) {
      setBiometricError(checkError.message || 'Biometric check was cancelled or unavailable.');
    } finally {
      setBiometricLoading(false);
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!humanVerified || !password) return;

    setLoading(true);
    setError('');
    try {
      const { data } = await api.post('/users/security/password-challenge', {
        action,
        password,
      });
      onVerified(data);
    } catch (submitError) {
      const data = submitError.response?.data || {};
      setError(data.message || 'Password verification failed');
      setAttemptsRemaining(
        Number.isFinite(Number(data.attemptsRemaining)) ? Number(data.attemptsRemaining) : null
      );
      setFailedAttempts(Number(data.failedAttempts || 0));
      setLockedUntil(data.lockedUntil || null);
      if (data.showForgotPassword || Number(data.failedAttempts || 0) >= 1) {
        setShowForgotPassword(true);
      }
    } finally {
      setLoading(false);
    }
  };

  if (!open) return null;

  return (
    <div
      className="sd-theme sd-home-modal-backdrop fixed inset-0 z-[75] flex items-center justify-center p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose?.();
      }}
    >
      <div role="dialog" aria-modal="true" aria-label={title || 'Confirm sensitive action'} className="sd-home-modal-card w-full max-w-md">
        <div className="mb-5 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="sd-home-modal-icon-badge sd-home-modal-icon-badge--danger shrink-0" style={{ width: 40, height: 40 }}>
              <FaShieldAlt />
            </div>
            <div>
              <h3 className="sd-display text-lg font-bold m-0" style={{ color: 'var(--sd-text-primary)' }}>{title || 'Confirm sensitive action'}</h3>
              <p className="mt-1 text-sm mb-0" style={{ color: 'var(--sd-text-secondary)' }}>
                {description || `Verify your account to ${actionLabel || 'continue'}.`}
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

        <div
          className="mb-4 rounded-xl border p-4"
          style={{ borderColor: 'var(--sd-border)', background: 'var(--sd-bg-surface-2)' }}
        >
          <p className="mb-3 text-sm font-semibold mt-0" style={{ color: 'var(--sd-text-primary)' }}>Human verification</p>
          {biometricAvailable && (
            <button
              type="button"
              onClick={handleBiometricCheck}
              disabled={biometricLoading || biometricVerified}
              className={`mb-3 w-full justify-center ${biometricVerified ? 'sd-home-btn-secondary' : 'sd-home-btn-primary'}`}
              style={biometricVerified ? { color: 'var(--sd-success)', borderColor: 'var(--sd-success)' } : undefined}
            >
              {biometricLoading ? <SyncLoader color="currentColor" size={6} /> : <FaFingerprint />}
              {biometricVerified ? 'Biometric check complete' : 'Use device fingerprint'}
            </button>
          )}
          {biometricError && <p className="mb-3 text-xs font-semibold" style={{ color: 'var(--sd-danger)' }}>{biometricError}</p>}
          <label className="flex cursor-pointer items-center gap-3 text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
            <input
              type="checkbox"
              checked={manualHumanVerified}
              onChange={(event) => {
                setManualHumanVerified(event.target.checked);
                if (event.target.checked) setBiometricVerified(false);
              }}
              className="h-4 w-4"
              style={{ accentColor: 'var(--sd-brand-primary)' }}
            />
            I am human
          </label>
        </div>

        <form onSubmit={handleSubmit}>
          <label className="mb-2 flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
            <FaKey style={{ color: 'var(--sd-danger)' }} />
            Account password
          </label>
          <input
            type="password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value);
              setError('');
            }}
            placeholder="Enter your account password"
            className="mb-3 w-full rounded-xl border px-4 py-2.5 text-sm outline-none"
            style={{
              borderColor: 'var(--sd-border-strong)',
              background: 'var(--sd-bg-surface)',
              color: 'var(--sd-text-primary)',
            }}
            required
            autoComplete="current-password"
          />

          {attemptsRemaining !== null && (
            <p className="mb-2 text-xs font-semibold" style={{ color: 'var(--sd-text-secondary)' }}>
              {attemptsRemaining > 0
                ? `${attemptsRemaining} password attempt${attemptsRemaining === 1 ? '' : 's'} remaining today.`
                : `Password attempts locked${lockedLabel ? ` until ${lockedLabel}` : ''}.`}
            </p>
          )}
          {error && <p className="mb-3 text-sm font-semibold" style={{ color: 'var(--sd-danger)' }}>{error}</p>}
          {showForgotPassword && (
            <button
              type="button"
              onClick={onForgotPassword}
              className="mb-4 text-xs font-semibold underline underline-offset-2"
              style={{ color: 'var(--sd-text-primary)' }}
            >
              Forgot password?
            </button>
          )}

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
              disabled={!humanVerified || !password || loading || attemptsRemaining === 0}
              className="sd-home-btn-danger flex-1 justify-center"
            >
              {loading ? <SyncLoader color="currentColor" size={6} /> : 'Continue'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default SensitiveActionAuthModal;
