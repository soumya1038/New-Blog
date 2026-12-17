import React, { useContext, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Bell,
  FileText,
  Globe,
  LogOut,
  Menu,
  MessageSquare,
  Moon,
  Newspaper,
  Plus,
  Shield,
  Store,
  Sun,
  User,
  X,
} from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import './SellerDashboardLayout.css';

const LANGUAGES = [
  { code: 'en', name: 'English', flag: '🇬🇧' },
  { code: 'hi', name: 'हिन्दी', flag: '🇮🇳' },
  { code: 'bn', name: 'বাংলা', flag: '🇮🇳' },
  { code: 'te', name: 'తెలుగు', flag: '🇮🇳' },
  { code: 'mr', name: 'मराठी', flag: '🇮🇳' },
  { code: 'ta', name: 'தமிழ்', flag: '🇮🇳' },
  { code: 'gu', name: 'ગુજરાતી', flag: '🇮🇳' },
  { code: 'kn', name: 'ಕನ್ನಡ', flag: '🇮🇳' },
  { code: 'ml', name: 'മലയാളം', flag: '🇮🇳' },
  { code: 'pa', name: 'ਪੰਜਾਬੀ', flag: '🇮🇳' },
  { code: 'ru', name: 'Русский', flag: '🇷🇺' },
  { code: 'ja', name: '日本語', flag: '🇯🇵' },
  { code: 'zh', name: '中文', flag: '🇨🇳' },
  { code: 'es', name: 'Español', flag: '🇪🇸' },
  { code: 'fr', name: 'Français', flag: '🇫🇷' },
  { code: 'de', name: 'Deutsch', flag: '🇩🇪' },
  { code: 'ar', name: 'العربية', flag: '🇸🇦' },
  { code: 'pt', name: 'Português', flag: '🇵🇹' },
];

export default function SellerStoreNavbar({ user, unreadCount = 0 }) {
  const { t, i18n } = useTranslation();
  const { logout } = useContext(AuthContext);
  const { isDark, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [logoutModalOpen, setLogoutModalOpen] = useState(false);

  const dropdownRef = useRef(null);
  const guestLangRef = useRef(null);

  useEffect(() => {
    const handlePointerDown = (event) => {
      const inUserMenu = dropdownRef.current && dropdownRef.current.contains(event.target);
      const inGuestLang = guestLangRef.current && guestLangRef.current.contains(event.target);
      if (!inUserMenu && !inGuestLang) {
        setDropdownOpen(false);
        setLangMenuOpen(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setDropdownOpen(false);
        setLangMenuOpen(false);
        setMobileMenuOpen(false);
        setLogoutModalOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const currentLanguage = LANGUAGES.find((lang) => lang.code === i18n.language) || LANGUAGES[0];
  const avatarSrc = getSafeImageUrl(user?.profileImage);
  const displayInitial = (user?.name || user?.username || 'S').charAt(0).toUpperCase();

  const selectLanguage = (code) => {
    i18n.changeLanguage(code);
    setLangMenuOpen(false);
  };

  const handleRequestLogout = () => {
    setDropdownOpen(false);
    setMobileMenuOpen(false);
    setLogoutModalOpen(true);
  };

  const confirmLogout = () => {
    logout();
    setLogoutModalOpen(false);
    navigate('/login');
  };

  return (
    <>
      <nav aria-label="Storefront navigation" className="sd-theme sd-topbar z-40">
        <div className="mx-auto flex w-full max-w-[96rem] items-center justify-between gap-4">
          {/* Left: Brand + clean single-line navigation */}
          <div className="sd-topbar-left min-w-0 gap-4 md:gap-6">
            <Link
              to="/home"
              aria-label="Lekhon home"
              className="flex shrink-0 items-center gap-2 rounded-md text-decoration-none"
              style={{ color: 'var(--sd-text-primary)' }}
            >
              <img
                src="/image/lekhon_url.png"
                alt=""
                className="h-6 w-6 shrink-0 rounded-md object-cover"
              />
              <span className="sd-display text-base font-semibold whitespace-nowrap">Lekhon</span>
            </Link>

            <div className="hidden md:flex items-center gap-1 min-w-0">
              <Link to="/marketplace" className="sd-store-nav-link">
                <Store size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>{t('Marketplace')}</span>
              </Link>
              <Link to="/news" className="sd-store-nav-link">
                <Newspaper size={14} strokeWidth={1.75} aria-hidden="true" />
                <span>{t('News')}</span>
              </Link>
              {user && (
                <>
                  <Link to="/drafts" className="sd-store-nav-link">
                    <FileText size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('My Drafts')}</span>
                  </Link>
                  <Link to="/create" className="sd-store-nav-link sd-store-nav-link--accent">
                    <Plus size={14} strokeWidth={2} aria-hidden="true" />
                    <span>{t('Create Post')}</span>
                  </Link>
                  {user.isSeller && (
                    <Link to="/seller/dashboard" className="sd-store-nav-link">
                      <span>{t('My Store')}</span>
                    </Link>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Right: Seller Dashboard icon orientation + circular avatar dropdown */}
          <div className="sd-topbar-actions">
            {user ? (
              <>
                <Link
                  to="/notifications"
                  className="sd-icon-btn relative"
                  aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
                  title={t('Notifications')}
                >
                  <Bell size={17} strokeWidth={1.75} aria-hidden="true" />
                  {unreadCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="sd-tabular absolute right-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-none text-white"
                      style={{ background: 'var(--sd-danger)' }}
                    >
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </Link>

                <Link
                  to="/marketplace"
                  className="sd-icon-btn"
                  aria-label={t('Marketplace')}
                  title={t('Marketplace')}
                >
                  <Store size={17} strokeWidth={1.75} aria-hidden="true" />
                </Link>

                <button
                  type="button"
                  className="sd-icon-btn"
                  onClick={toggleTheme}
                  aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                  title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                >
                  {isDark ? (
                    <Sun size={17} strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Moon size={17} strokeWidth={1.75} aria-hidden="true" />
                  )}
                </button>

                {/* User logo/avatar trigger — click image to open dropdown in Seller Dashboard pattern */}
                <div className="relative" ref={dropdownRef}>
                  <button
                    type="button"
                    onClick={() => {
                      setDropdownOpen((open) => !open);
                      setLangMenuOpen(false);
                    }}
                    className="sd-icon-btn"
                    aria-expanded={dropdownOpen}
                    aria-haspopup="menu"
                    aria-label="Account menu"
                    title={user.username || 'Account'}
                  >
                    {avatarSrc ? (
                      <img
                        src={avatarSrc}
                        alt=""
                        referrerPolicy="no-referrer"
                        style={{
                          width: 26,
                          height: 26,
                          borderRadius: '999px',
                          objectFit: 'cover',
                          border: '1px solid var(--sd-border-strong)',
                        }}
                      />
                    ) : (
                      <span
                        className="sd-display text-xs font-semibold flex items-center justify-center"
                        style={{
                          width: 26,
                          height: 26,
                          borderRadius: '999px',
                          background: 'var(--sd-bg-surface-2)',
                          color: 'var(--sd-text-primary)',
                          border: '1px solid var(--sd-border-strong)',
                        }}
                      >
                        {displayInitial}
                      </span>
                    )}
                  </button>

                  {dropdownOpen && (
                    <div
                      role="menu"
                      aria-label="Account options"
                      className="sd-glass-panel absolute right-0 top-full mt-2 w-60 p-1.5 z-50"
                    >
                      <div
                        className="px-3 py-2 mb-1 border-b"
                        style={{ borderColor: 'var(--sd-border)' }}
                      >
                        <p className="text-xs font-semibold truncate" style={{ color: 'var(--sd-text-primary)' }}>
                          {user.name || user.username}
                        </p>
                        {user.username && (
                          <p className="text-[11px] truncate" style={{ color: 'var(--sd-text-muted)' }}>
                            @{user.username}
                          </p>
                        )}
                      </div>

                      {(user.role === 'admin' || user.role === 'coAdmin') && (
                        <Link
                          to="/admin"
                          role="menuitem"
                          onClick={() => setDropdownOpen(false)}
                          className="sd-dropdown-item"
                        >
                          <Shield size={15} strokeWidth={1.75} aria-hidden="true" style={{ color: 'var(--sd-brand-primary)' }} />
                          <span>{t(user.role === 'coAdmin' ? 'Co-Admin Panel' : 'Admin Panel')}</span>
                        </Link>
                      )}

                      <Link
                        to="/profile"
                        role="menuitem"
                        onClick={() => setDropdownOpen(false)}
                        className="sd-dropdown-item"
                      >
                        <User size={15} strokeWidth={1.75} aria-hidden="true" style={{ color: 'var(--sd-text-secondary)' }} />
                        <span>{t('My Profile')}</span>
                      </Link>

                      {user.isSeller && (
                        <Link
                          to="/seller/dashboard"
                          role="menuitem"
                          onClick={() => setDropdownOpen(false)}
                          className="sd-dropdown-item"
                        >
                          <Store size={15} strokeWidth={1.75} aria-hidden="true" style={{ color: 'var(--sd-text-secondary)' }} />
                          <span>{t('My Store')}</span>
                        </Link>
                      )}

                      <Link
                        to="/chat"
                        role="menuitem"
                        onClick={() => setDropdownOpen(false)}
                        className="sd-dropdown-item"
                      >
                        <MessageSquare size={15} strokeWidth={1.75} aria-hidden="true" style={{ color: 'var(--sd-text-secondary)' }} />
                        <span>{t('Chat')}</span>
                      </Link>

                      <button
                        type="button"
                        onClick={() => setLangMenuOpen((open) => !open)}
                        className="sd-dropdown-item justify-between"
                        aria-expanded={langMenuOpen}
                      >
                        <span className="flex items-center gap-2.5">
                          <Globe size={15} strokeWidth={1.75} aria-hidden="true" style={{ color: 'var(--sd-text-secondary)' }} />
                          <span>{t('Language')}</span>
                        </span>
                        <span className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>
                          {currentLanguage.flag} {currentLanguage.name}
                        </span>
                      </button>

                      {langMenuOpen && (
                        <div
                          className="mx-1.5 mb-1 max-h-44 overflow-y-auto rounded-lg border p-1"
                          style={{
                            borderColor: 'var(--sd-border)',
                            background: 'var(--sd-bg-surface-2)',
                          }}
                        >
                          {LANGUAGES.map((lang) => (
                            <button
                              key={lang.code}
                              type="button"
                              onClick={() => selectLanguage(lang.code)}
                              className="sd-dropdown-item min-h-[32px] py-1 px-2 text-xs"
                              style={
                                i18n.language === lang.code
                                  ? {
                                      background: 'var(--sd-brand-soft)',
                                      fontWeight: 600,
                                    }
                                  : undefined
                              }
                            >
                              <span>{lang.flag}</span>
                              <span>{lang.name}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="my-1 border-t" style={{ borderColor: 'var(--sd-border)' }} />

                      <button
                        type="button"
                        role="menuitem"
                        onClick={handleRequestLogout}
                        className="sd-dropdown-item sd-dropdown-item--danger"
                      >
                        <LogOut size={15} strokeWidth={1.75} aria-hidden="true" />
                        <span>{t('Logout')}</span>
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  className="sd-icon-btn md:hidden"
                  onClick={() => setMobileMenuOpen((open) => !open)}
                  aria-expanded={mobileMenuOpen}
                  aria-label="Toggle navigation menu"
                >
                  {mobileMenuOpen ? <X size={18} strokeWidth={1.75} /> : <Menu size={18} strokeWidth={1.75} />}
                </button>
              </>
            ) : (
              <>
                <Link
                  to="/marketplace"
                  className="sd-icon-btn"
                  aria-label={t('Marketplace')}
                  title={t('Marketplace')}
                >
                  <Store size={17} strokeWidth={1.75} aria-hidden="true" />
                </Link>

                <button
                  type="button"
                  className="sd-icon-btn"
                  onClick={toggleTheme}
                  aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                  title={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                >
                  {isDark ? (
                    <Sun size={17} strokeWidth={1.75} aria-hidden="true" />
                  ) : (
                    <Moon size={17} strokeWidth={1.75} aria-hidden="true" />
                  )}
                </button>

                <div className="relative" ref={guestLangRef}>
                  <button
                    type="button"
                    className="sd-icon-btn"
                    onClick={() => setLangMenuOpen((open) => !open)}
                    aria-expanded={langMenuOpen}
                    aria-label="Select language"
                    title={`${currentLanguage.name}`}
                  >
                    <Globe size={17} strokeWidth={1.75} aria-hidden="true" />
                  </button>

                  {langMenuOpen && (
                    <div className="sd-glass-panel absolute right-0 top-full mt-2 w-48 max-h-64 overflow-y-auto p-1.5 z-50">
                      {LANGUAGES.map((lang) => (
                        <button
                          key={lang.code}
                          type="button"
                          onClick={() => selectLanguage(lang.code)}
                          className="sd-dropdown-item min-h-[34px] py-1.5 text-xs"
                          style={
                            i18n.language === lang.code
                              ? { background: 'var(--sd-brand-soft)', fontWeight: 600 }
                              : undefined
                          }
                        >
                          <span>{lang.flag}</span>
                          <span>{lang.name}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <Link to="/login" className="hidden sm:inline-flex sd-store-nav-link">
                  {t('Login')}
                </Link>
                <Link to="/register" className="sd-btn-primary sd-btn-pill-compact">
                  {t('Sign Up')}
                </Link>

                <button
                  type="button"
                  className="sd-icon-btn md:hidden"
                  onClick={() => setMobileMenuOpen((open) => !open)}
                  aria-expanded={mobileMenuOpen}
                  aria-label="Toggle navigation menu"
                >
                  {mobileMenuOpen ? <X size={18} strokeWidth={1.75} /> : <Menu size={18} strokeWidth={1.75} />}
                </button>
              </>
            )}
          </div>
        </div>
      </nav>

      {/* Mobile Menu Drawer */}
      {mobileMenuOpen && (
        <div
          className="sd-theme md:hidden fixed inset-x-0 top-14 z-40 px-3 pt-2"
        >
          <div className="sd-glass-panel p-2 space-y-1">
            <Link to="/marketplace" onClick={() => setMobileMenuOpen(false)} className="sd-dropdown-item">
              <Store size={15} />
              <span>{t('Marketplace')}</span>
            </Link>
            <Link to="/news" onClick={() => setMobileMenuOpen(false)} className="sd-dropdown-item">
              <Newspaper size={15} />
              <span>{t('News')}</span>
            </Link>
            {user ? (
              <>
                <Link to="/drafts" onClick={() => setMobileMenuOpen(false)} className="sd-dropdown-item">
                  <FileText size={15} />
                  <span>{t('My Drafts')}</span>
                </Link>
                <Link to="/create" onClick={() => setMobileMenuOpen(false)} className="sd-dropdown-item">
                  <Plus size={15} />
                  <span>{t('Create Post')}</span>
                </Link>
                {user.isSeller && (
                  <Link to="/seller/dashboard" onClick={() => setMobileMenuOpen(false)} className="sd-dropdown-item">
                    <Store size={15} />
                    <span>{t('My Store')}</span>
                  </Link>
                )}
                <div className="my-1 border-t" style={{ borderColor: 'var(--sd-border)' }} />
                <button
                  type="button"
                  onClick={handleRequestLogout}
                  className="sd-dropdown-item sd-dropdown-item--danger"
                >
                  <LogOut size={15} />
                  <span>{t('Logout')}</span>
                </button>
              </>
            ) : (
              <>
                <div className="my-1 border-t" style={{ borderColor: 'var(--sd-border)' }} />
                <Link to="/login" onClick={() => setMobileMenuOpen(false)} className="sd-dropdown-item">
                  <span>{t('Login')}</span>
                </Link>
              </>
            )}
          </div>
        </div>
      )}

      {/* Confirm Logout Modal */}
      {logoutModalOpen && (
        <div
          className="sd-theme sd-glass-backdrop fixed inset-0 z-[9999] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t('Confirm Logout')}
        >
          <div className="sd-glass-panel w-full max-w-sm p-6 space-y-4">
            <h3 className="sd-display text-lg font-semibold" style={{ color: 'var(--sd-text-primary)' }}>
              {t('Confirm Logout')}
            </h3>
            <p className="text-sm" style={{ color: 'var(--sd-text-secondary)' }}>
              {t('Are you sure you want to logout?')}
            </p>
            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={confirmLogout}
                className="flex-1 h-9 rounded-lg text-sm font-semibold text-white cursor-pointer"
                style={{ background: 'var(--sd-danger)' }}
              >
                {t('Logout')}
              </button>
              <button
                type="button"
                onClick={() => setLogoutModalOpen(false)}
                className="sd-btn-secondary flex-1 min-h-0 h-9"
              >
                {t('Cancel')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
