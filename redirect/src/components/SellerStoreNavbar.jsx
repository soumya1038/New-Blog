import React, { useContext, useEffect, useState } from 'react';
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
  Shield, ShoppingCart, LayoutDashboard, Package, Wallet,
  Store,
  Sun,
  User,
  X,
} from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import { isSellerUser } from '../utils/authRequired';
import SellerDialog from './seller/SellerDialog';
import { useViewport } from './SellerDashboardLayout';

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

export default function SellerStoreNavbar({ user, reviewer, unreadCount = 0 }) {
  const { t, i18n } = useTranslation();
  const { logout } = useContext(AuthContext);
  const { isDark, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const [menu, setMenu] = useState('');
  const compact = !useViewport('(min-width: 1280px)');
  const seller = isSellerUser(user);
  const avatar = getSafeImageUrl(user?.profileImage);
  const close = () => setMenu('');
  useEffect(() => { setMenu(''); }, [compact, user?._id]);

  const links = [
    ...(compact ? [
      ['/marketplace', 'Marketplace', Store], ['/news', 'News', Newspaper],
      ...(user ? [['/drafts', 'My Drafts', FileText], ['/create', 'Create Post', Plus]] : []),
    ] : []),
    ...(seller ? [
      ['/seller/dashboard', 'Seller dashboard', LayoutDashboard],
      ['/seller/dashboard?section=listings', 'Listings', Package],
      ['/seller/dashboard?section=orders', 'Seller orders', Store],
      ['/seller/earnings', 'Payouts', Wallet],
    ] : []),
    ['/checkout', 'Cart', ShoppingCart],
    ...(user ? [
      ['/my-orders', 'My orders', Package], ['/profile', 'My Profile', User], ['/chat', 'Chat', MessageSquare],
    ] : [['/login', 'Login', User], ['/register', 'Sign Up', Plus]]),
    ...(['admin', 'coAdmin'].includes(user?.role) ? [['/admin', 'Admin Panel', Shield]] : []),
    ...(user && reviewer ? [['/admin/moderation', 'Moderation', Shield]] : []),
  ];

  return (
    <>
      <nav aria-label="Storefront navigation" className="sd-theme sd-topbar sd-store-bar z-40">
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

            <div className="hidden xl:flex items-center gap-1 min-w-0">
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
                  {seller && (
                    <Link to="/seller/dashboard" className="sd-store-nav-link">
                      <span>{t('Seller dashboard')}</span>
                    </Link>
                  )}
                </>
              )}
            </div>
          </div>

          <div className="sd-topbar-actions">
            {user && (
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
            )}
            {compact && (seller
              ? <Link className="sd-icon-btn" to="/seller/dashboard" aria-label="Seller dashboard"><LayoutDashboard size={18} /></Link>
              : <Link className="sd-icon-btn" to="/checkout" aria-label="Cart"><ShoppingCart size={18} /></Link>)}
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
            {!compact && !user && <>
              <Link to="/login" className="sd-store-nav-link">{t('Login')}</Link>
              <Link to="/register" className="sd-btn-primary sd-btn-pill-compact">{t('Sign Up')}</Link>
            </>}
            <button className="sd-icon-btn" type="button" onClick={() => setMenu('account')}
              aria-haspopup="dialog" aria-expanded={menu === 'account'} aria-label={compact ? 'Open store menu' : 'Account menu'}>
              {compact ? <Menu size={20} /> : avatar
                ? <img src={avatar} alt="" className="h-7 w-7 rounded-full object-cover" />
                : user ? <User size={18} /> : <Globe size={18} />}
            </button>
          </div>
        </div>
      </nav>

      {menu === 'account' && (
        <SellerDialog className="sd-theme sd-store-menu sd-glass-dialog" onDismiss={close}
          aria-label="Store menu" onClick={event => { if (event.target === event.currentTarget) close(); }}>
          <div className="p-3">
            <div className="mb-1 flex items-center justify-between gap-3 border-b border-[var(--sd-border)] pb-2 pl-3">
              <h2 className="sd-display truncate font-semibold">{user?.name || user?.username || t('Menu')}</h2>
              <button type="button" className="sd-icon-btn" data-initial-focus onClick={close} aria-label="Close menu"><X size={18} /></button>
            </div>
            {links.map(([to, label, Icon]) => (
              <Link key={to} to={to} className="sd-dropdown-item" onClick={close}>
                <Icon size={16} aria-hidden="true" />{t(label)}
              </Link>
            ))}
            <label className="sd-dropdown-item">
              <Globe size={16} aria-hidden="true" />{t('Language')}
              <select className="ml-auto max-w-[55%] bg-[var(--sd-bg-surface)]" value={i18n.language}
                onChange={event => i18n.changeLanguage(event.target.value)}>
                {LANGUAGES.map(lang => <option key={lang.code} value={lang.code}>{lang.flag} {lang.name}</option>)}
              </select>
            </label>
            {user && <button type="button" className="sd-dropdown-item sd-dropdown-item--danger" onClick={() => setMenu('logout')}>
              <LogOut size={16} />{t('Logout')}
            </button>}
          </div>
        </SellerDialog>
      )}
      {menu === 'logout' && (
        <SellerDialog onDismiss={close} className="sd-theme sd-glass-dialog m-auto w-80 p-5" aria-label={t('Confirm Logout')}>
          <h2 className="sd-display font-semibold">{t('Are you sure you want to logout?')}</h2>
          <div className="mt-5 flex justify-end gap-2">
            <button type="button" className="sd-btn-secondary" data-initial-focus onClick={close}>{t('Cancel')}</button>
            <button type="button" className="sd-btn-primary" onClick={() => { logout(); close(); navigate('/login'); }}>{t('Logout')}</button>
          </div>
        </SellerDialog>
      )}
    </>
  );
}
