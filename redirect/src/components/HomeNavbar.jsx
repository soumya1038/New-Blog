import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ChevronDown,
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
import AnimatedLogo from './AnimatedLogo';
import Avatar from './Avatar';
import HomeNotificationsPopup from './HomeNotificationsPopup';
import { BellIcon } from './icons/BellIcon';
import LanguageSelector from './LanguageSelector';
import SellerDialog from './seller/SellerDialog';
import { useTheme } from '../context/ThemeContext';
import { isRegisteredUser, isSellerUser } from '../utils/authRequired';
import './SellerDashboardLayout.css';
import '../pages/Home.css';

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

export default function HomeNavbar({
  user,
  reviewer = false,
  unreadCount = 0,
  showLogoutModal = false,
  onOpenLogoutModal,
  onCancelLogoutModal,
  onConfirmLogout,
}) {
  const { t, i18n } = useTranslation();
  const { isDark, toggleTheme } = useTheme();
  const location = useLocation();
  const currentPath = (location.pathname || '/').replace(/\/+$/, '') || '/';
  const [showDropdown, setShowDropdown] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const dropdownRef = useRef(null);
  const desktopBellRef = useRef(null);
  const mobileBellRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setShowDropdown(false);
      }
    };
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setShowDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const closeMenus = () => {
    setShowDropdown(false);
    setShowMobileMenu(false);
    setShowNotifications(false);
  };

  const triggerLogout = () => {
    closeMenus();
    onOpenLogoutModal?.();
  };

  const hasRegisteredUser = isRegisteredUser(user);
  const isSeller = hasRegisteredUser && isSellerUser(user);

  const toggleNotifications = () => {
    setShowDropdown(false);
    setShowMobileMenu(false);
    setShowNotifications((prev) => !prev);
  };

  const renderNotificationsButton = (iconSize = 17, bellRef = null) => (
    <button
      type="button"
      onClick={toggleNotifications}
      onMouseEnter={() => bellRef?.current?.startAnimation?.()}
      onMouseLeave={() => bellRef?.current?.stopAnimation?.()}
      aria-haspopup="dialog"
      aria-expanded={showNotifications}
      aria-label={hasRegisteredUser && unreadCount > 0 ? `Notifications, ${unreadCount} unread` : t('Notifications')}
      title={t('Notifications')}
      className="sd-icon-btn relative"
    >
      <BellIcon ref={bellRef} size={iconSize} strokeWidth={1.75} aria-hidden="true" />
      {hasRegisteredUser && unreadCount > 0 && (
        <span aria-hidden="true" className="sd-home-bar__badge">
          {unreadCount > 9 ? '9+' : unreadCount}
        </span>
      )}
    </button>
  );

  return (
    <>
      <nav aria-label="Primary navigation" className="navbar sd-theme sd-topbar sd-home-bar">
        <div className="sd-home-bar__inner">
          {/* Left Zone: Brand Logo + Animated Website Name */}
          <div className="sd-home-bar__left">
            <Link to="/home" aria-label="Lekhon home" className="sd-home-bar__brand">
              <img src="/image/lekhon_url.png" alt="Lekhon Logo" />
              <span className="sd-home-bar__logo-wrap">
                <AnimatedLogo />
              </span>
            </Link>
          </div>

          {/* Center Zone (md+): Marketplace · News · Create Post · My Drafts · My Store (sellers) */}
          <div className="hidden md:flex sd-home-bar__center">
            <Link
              to="/marketplace"
              className="sd-store-nav-link"
              aria-current={currentPath === '/marketplace' ? 'page' : undefined}
              aria-label={t('Marketplace')}
              title={t('Marketplace')}
            >
              <Store size={15} strokeWidth={1.75} aria-hidden="true" />
              <span className="hidden lg:inline">{t('Marketplace')}</span>
            </Link>
            <Link
              to="/news"
              className="sd-store-nav-link"
              aria-current={currentPath === '/news' ? 'page' : undefined}
              aria-label={t('News')}
              title={t('News')}
            >
              <Newspaper size={15} strokeWidth={1.75} aria-hidden="true" />
              <span className="hidden lg:inline">{t('News')}</span>
            </Link>
            {user && (
              <>
                <Link
                  to="/create"
                  className="sd-btn-primary sd-btn-pill-compact sd-home-bar__create-pill"
                  aria-current={currentPath === '/create' ? 'page' : undefined}
                  aria-label={t('Create Post')}
                  title={t('Create Post')}
                >
                  <Plus size={14} strokeWidth={2.2} aria-hidden="true" />
                  <span className="hidden lg:inline">{t('Create Post')}</span>
                </Link>
                <Link
                  to="/drafts"
                  className="sd-store-nav-link"
                  aria-current={currentPath === '/drafts' ? 'page' : undefined}
                  aria-label={t('My Drafts')}
                  title={t('My Drafts')}
                >
                  <FileText size={15} strokeWidth={1.75} aria-hidden="true" />
                  <span className="hidden lg:inline">{t('My Drafts')}</span>
                </Link>
                {isSeller && (
                  <Link
                    to="/seller/dashboard"
                    className="sd-home-bar__store-pill"
                    aria-current={currentPath === '/seller/dashboard' ? 'page' : undefined}
                    aria-label={t('My Store')}
                    title={t('My Store')}
                  >
                    <Store size={14} strokeWidth={1.75} aria-hidden="true" />
                    <span className="hidden lg:inline">{t('My Store')}</span>
                  </Link>
                )}
              </>
            )}
          </div>

          {/* Right Zone: Theme · Language · Bell · Profile Dropdown (md+) / Seller Store · Bell · Theme · Hamburger (< md) */}
          <div className="sd-home-bar__right">
            {/* Tablet & Desktop (md+, NO hamburger) */}
            <div className="hidden md:flex items-center gap-1 lg:gap-1.5">
              <button
                type="button"
                onClick={toggleTheme}
                className="sd-icon-btn"
                aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              >
                {isDark ? <Sun size={17} strokeWidth={1.75} /> : <Moon size={17} strokeWidth={1.75} />}
              </button>
              <LanguageSelector variant="seller" />
              {renderNotificationsButton(17, desktopBellRef)}

              {user ? (
                <div className="relative ml-0.5" ref={dropdownRef}>
                  <button
                    type="button"
                    onClick={() => setShowDropdown((v) => !v)}
                    aria-expanded={showDropdown}
                    aria-haspopup="menu"
                    aria-label={user.username}
                    className="sd-home-bar__avatar-btn"
                  >
                    <Avatar user={user} size="xs" className="!w-7 !h-7" />
                    <span className="hidden xl:inline max-w-[116px] truncate">{user.username}</span>
                    <ChevronDown
                      size={14}
                      strokeWidth={1.75}
                      className={`transition-transform duration-150 ${showDropdown ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {showDropdown && (
                    <div role="menu" className="sd-home-profile-menu">
                      {reviewer && (
                        <Link to="/admin/moderation" role="menuitem" onClick={closeMenus} className="sd-dropdown-item">
                          <Shield size={15} strokeWidth={1.75} aria-hidden="true" />
                          <span>Moderation</span>
                        </Link>
                      )}
                      {(user.role === 'admin' || user.role === 'coAdmin') && (
                        <Link to="/admin" role="menuitem" onClick={closeMenus} className="sd-dropdown-item">
                          <Shield size={15} strokeWidth={1.75} aria-hidden="true" />
                          <span>{t(user.role === 'coAdmin' ? 'Co-Admin Panel' : 'Admin Panel')}</span>
                        </Link>
                      )}
                      <Link to="/profile" role="menuitem" onClick={closeMenus} className="sd-dropdown-item">
                        <User size={15} strokeWidth={1.75} aria-hidden="true" />
                        <span>{t('My Profile')}</span>
                      </Link>
                      <Link to="/chat" role="menuitem" onClick={closeMenus} className="sd-dropdown-item">
                        <MessageSquare size={15} strokeWidth={1.75} aria-hidden="true" />
                        <span>{t('Chat')}</span>
                      </Link>
                      <hr className="my-1 border-[var(--sd-border)]" />
                      <button type="button" role="menuitem" onClick={triggerLogout} className="sd-dropdown-item sd-dropdown-item--danger">
                        <LogOut size={15} strokeWidth={1.75} aria-hidden="true" />
                        <span>{t('Logout')}</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <Link to="/login" className="sd-store-nav-link">{t('Login')}</Link>
                  <Link to="/register" className="sd-btn-primary sd-btn-pill-compact">{t('Sign Up')}</Link>
                </>
              )}
            </div>

            {/* Mobile (< 768px): Bell, My Store (sellers only), Theme, Hamburger */}
            <div className="flex md:hidden items-center gap-0.5">
              {renderNotificationsButton(18, mobileBellRef)}
              {isSeller && (
                <Link
                  to="/seller/dashboard"
                  className="sd-icon-btn"
                  style={{ color: 'var(--sd-brand-primary)' }}
                  aria-label={t('My Store')}
                  title={t('My Store')}
                >
                  <Store size={18} strokeWidth={1.75} aria-hidden="true" />
                </Link>
              )}
              <button
                type="button"
                onClick={toggleTheme}
                className="sd-icon-btn"
                aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
                title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              >
                {isDark ? <Sun size={18} strokeWidth={1.75} /> : <Moon size={18} strokeWidth={1.75} />}
              </button>
              <button
                type="button"
                onClick={() => setShowMobileMenu(true)}
                className="sd-icon-btn"
                aria-label="Open menu"
                aria-haspopup="dialog"
                aria-expanded={showMobileMenu}
              >
                <Menu size={20} strokeWidth={1.75} />
              </button>
            </div>
          </div>
        </div>
      </nav>

      {/* Mobile-only Hamburger Sheet (< 768px) — zero duplicates of navbar or bottom nav items */}
      {showMobileMenu && (
        <SellerDialog
          className="sd-theme sd-home-sheet-dialog"
          onDismiss={() => setShowMobileMenu(false)}
          aria-label={t('Menu')}
          onClick={(event) => {
            if (event.target === event.currentTarget) setShowMobileMenu(false);
          }}
        >
          <div className="p-3">
            <div className="mb-1.5 flex items-center justify-between gap-3 border-b border-[var(--sd-border)] pb-2.5 pl-2">
              <div className="flex items-center gap-2.5 min-w-0">
                {user && <Avatar user={user} size="sm" className="!w-8 !h-8 shrink-0" />}
                <h2 className="sd-display truncate font-semibold text-base">
                  {user ? user.username : t('Menu')}
                </h2>
              </div>
              <button
                type="button"
                className="sd-icon-btn"
                style={{ width: 34, height: 34 }}
                data-initial-focus
                onClick={() => setShowMobileMenu(false)}
                aria-label="Close menu"
              >
                <X size={18} strokeWidth={1.75} />
              </button>
            </div>

            <Link to="/news" className="sd-dropdown-item" onClick={closeMenus}>
              <Newspaper size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{t('News')}</span>
            </Link>

            {user ? (
              <>
                <Link to="/drafts" className="sd-dropdown-item" onClick={closeMenus}>
                  <FileText size={16} strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('My Drafts')}</span>
                </Link>
                {reviewer && (
                  <Link to="/admin/moderation" className="sd-dropdown-item" onClick={closeMenus}>
                    <Shield size={16} strokeWidth={1.75} aria-hidden="true" />
                    <span>Moderation</span>
                  </Link>
                )}
                {(user.role === 'admin' || user.role === 'coAdmin') && (
                  <Link to="/admin" className="sd-dropdown-item" onClick={closeMenus}>
                    <Shield size={16} strokeWidth={1.75} aria-hidden="true" />
                    <span>{t(user.role === 'coAdmin' ? 'Co-Admin Panel' : 'Admin Panel')}</span>
                  </Link>
                )}
              </>
            ) : (
              <>
                <Link to="/login" className="sd-dropdown-item" onClick={closeMenus}>
                  <User size={16} strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('Login')}</span>
                </Link>
                <Link to="/register" className="sd-dropdown-item" onClick={closeMenus}>
                  <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('Sign Up')}</span>
                </Link>
              </>
            )}

            <hr className="my-1.5 border-[var(--sd-border)]" />

            <label className="sd-dropdown-item">
              <Globe size={16} strokeWidth={1.75} aria-hidden="true" />
              <span>{t('Language')}</span>
              <select
                className="ml-auto max-w-[55%] rounded-md border border-[var(--sd-border-strong)] bg-[var(--sd-bg-surface)] px-2 py-1 text-xs text-[var(--sd-text-primary)]"
                value={i18n.language}
                onChange={(event) => i18n.changeLanguage(event.target.value)}
              >
                {LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.flag} {lang.name}
                  </option>
                ))}
              </select>
            </label>

            {user && (
              <button
                type="button"
                className="sd-dropdown-item sd-dropdown-item--danger mt-1"
                onClick={triggerLogout}
              >
                <LogOut size={16} strokeWidth={1.75} aria-hidden="true" />
                <span>{t('Logout')}</span>
              </button>
            )}
          </div>
        </SellerDialog>
      )}

      {/* Glassmorphism Notifications Popup (no page redirect/navigation) */}
      <HomeNotificationsPopup
        open={showNotifications}
        onClose={() => setShowNotifications(false)}
        user={user}
      />

      {/* Logout confirmation dialog */}
      {showLogoutModal && (
        <SellerDialog
          onDismiss={onCancelLogoutModal}
          className="sd-theme sd-home-logout-dialog"
          aria-label={t('Confirm Logout')}
          onClick={(event) => {
            if (event.target === event.currentTarget) onCancelLogoutModal?.();
          }}
        >
          <div className="flex items-start gap-3">
            <div className="sd-home-modal-icon-badge sd-home-modal-icon-badge--danger" style={{ width: 36, height: 36 }}>
              <LogOut size={16} strokeWidth={1.85} aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h3 className="sd-display text-base font-bold leading-snug m-0" style={{ color: 'var(--sd-text-primary)' }}>
                {t('Confirm Logout')}
              </h3>
              <p className="mt-1 text-[13px] leading-snug m-0" style={{ color: 'var(--sd-text-secondary)' }}>
                {t('Are you sure you want to logout?')}
              </p>
            </div>
          </div>
          <div className="mt-5 flex items-center justify-end gap-2">
            <button
              type="button"
              data-initial-focus
              onClick={onCancelLogoutModal}
              className="sd-home-btn-secondary"
            >
              {t('Cancel')}
            </button>
            <button
              type="button"
              onClick={onConfirmLogout}
              className="sd-home-btn-danger"
            >
              <LogOut size={13} strokeWidth={2} aria-hidden="true" />
              <span>{t('Logout')}</span>
            </button>
          </div>
        </SellerDialog>
      )}
    </>
  );
}
