import React from 'react';
import { useNavigate } from 'react-router-dom';
import { FaLock, FaTimes } from 'react-icons/fa';
import { Lock, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { storeRedirectAfterLogin } from '../utils/authRedirects';

const getCurrentPath = () =>
  `${window.location.pathname || '/'}${window.location.search || ''}${window.location.hash || ''}`;

const UnauthorizedModal = ({
  isOpen,
  onClose,
  message = 'You need to be logged in to access this feature',
  redirectTo = '',
  variant = 'default',
}) => {
  const { t } = useTranslation();
  const navigate = useNavigate();

  if (!isOpen) return null;

  const handleLogin = () => {
    const fromPath = storeRedirectAfterLogin(redirectTo || getCurrentPath()) || getCurrentPath();
    onClose();
    navigate('/login', { state: { from: fromPath } });
  };

  const handleRegister = () => {
    const fromPath = storeRedirectAfterLogin(redirectTo || getCurrentPath()) || getCurrentPath();
    onClose();
    navigate('/register', { state: { from: fromPath } });
  };

  if (variant === 'seller') {
    return (
      <div
        className="sd-theme sd-home-modal-backdrop"
        onClick={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t('Authentication Required')}
          className="sd-home-modal-card text-center"
        >
          <button
            type="button"
            onClick={onClose}
            aria-label={t('Close')}
            className="sd-icon-btn absolute top-3 right-3"
          >
            <X size={17} strokeWidth={1.75} />
          </button>

          <div className="sd-home-modal-icon-badge mx-auto mb-4">
            <Lock size={20} strokeWidth={1.75} aria-hidden="true" />
          </div>

          <h2 className="sd-display text-xl font-bold mb-2" style={{ color: 'var(--sd-text-primary)' }}>
            {t('Authentication Required')}
          </h2>

          <p className="text-sm mb-6 leading-relaxed" style={{ color: 'var(--sd-text-secondary)' }}>
            {t(message)}
          </p>

          <div className="flex flex-col gap-2.5">
            <button type="button" onClick={handleLogin} className="sd-btn-primary w-full" style={{ borderRadius: 999 }}>
              {t('Login')}
            </button>
            <button type="button" onClick={handleRegister} className="sd-btn-secondary w-full" style={{ borderRadius: 999 }}>
              {t('Create Account')}
            </button>
            <button type="button" onClick={onClose} className="sd-btn-ghost mx-auto">
              {t('Maybe Later')}
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 animate-fadeIn">
      <div className="absolute inset-0 theme-modal-overlay" onClick={onClose}></div>

      <div
        className="relative rounded-2xl shadow-2xl max-w-md w-full transform transition-all animate-slideUp border"
        style={{ background: 'var(--surface-card)', borderColor: 'var(--border-default)' }}
      >
        <button
          onClick={onClose}
          className="absolute top-4 right-4 transition-colors"
          style={{ color: 'var(--text-muted)' }}
        >
          <FaTimes size={20} />
        </button>

        <div className="p-8 text-center">
          <div
            className="mx-auto w-16 h-16 rounded-full flex items-center justify-center mb-4"
            style={{ background: 'linear-gradient(135deg, var(--brand-primary), var(--brand-primary-hover))' }}
          >
            <FaLock className="text-white text-2xl" />
          </div>

          <h2 className="text-2xl font-bold mb-3" style={{ color: 'var(--text-primary)' }}>
            {t('Authentication Required')}
          </h2>

          <p className="mb-6 leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            {t(message)}
          </p>

          <div className="flex flex-col gap-2">
            <button type="button" onClick={handleLogin} className="sd-home-btn-primary w-full">
              {t('Login')}
            </button>
            <button type="button" onClick={handleRegister} className="sd-home-btn-secondary w-full">
              {t('Create Account')}
            </button>
            <button type="button" onClick={onClose} className="sd-home-btn-ghost mx-auto">
              {t('Maybe Later')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default UnauthorizedModal;
