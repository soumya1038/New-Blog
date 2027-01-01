import React, { useContext, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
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
import { isRegisteredUser, isSellerUser, requestLoginRequired } from '../utils/authRequired';
import { buildMarketplaceTabs, normalizeNavPath, pathMatches } from '../utils/navTabs';
import AnimatedLogo from './AnimatedLogo';
import LanguageSelector from './LanguageSelector';
import SellerDialog from './seller/SellerDialog';
import HomeNotificationsPopup from './HomeNotificationsPopup';
import { BellIcon } from './icons/BellIcon';
import { CartIcon } from './icons/CartIcon';
import { GroceryIcon } from './icons/GroceryIcon';
import { HomeIcon } from './icons/HomeIcon';
import { LayoutDashboardIcon } from './icons/LayoutDashboardIcon';
import { ListTodoIcon } from './icons/ListTodoIcon';
import { PackageIcon } from './icons/PackageIcon';
import { PackagePlusIcon } from './icons/PackagePlusIcon';
import { ShoppingBagIcon } from './icons/ShoppingBagIcon';
import { SquarePenIcon } from './icons/SquarePenIcon';
import { StoreIcon } from './icons/StoreIcon';
import { useViewport } from './SellerDashboardLayout';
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

export default function SellerStoreNavbar({ user, reviewer, unreadCount = 0 }) {
  const { t, i18n } = useTranslation();
  const { logout } = useContext(AuthContext);
  const { isDark, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const currentPath = normalizeNavPath(location.pathname);
  const [menu, setMenu] = useState('');
  const [showNotifications, setShowNotifications] = useState(false);
  const desktopBellRef = useRef(null);
  const homeIconRef = useRef(null);
  const squarePenIconRef = useRef(null);
  const cartIconRef = useRef(null);
  const groceryIconRef = useRef(null);
  const storeIconRef = useRef(null);
  const packageIconRef = useRef(null);
  const packagePlusIconRef = useRef(null);
  const dashboardIconRef = useRef(null);
  const compact = !useViewport('(min-width: 1280px)');
  const hasRegisteredUser = isRegisteredUser(user);
  const seller = isSellerUser(user);
  const activeBottomTabs = buildMarketplaceTabs(user, currentPath);
  const centerTabs = activeBottomTabs.filter((tab) => tab.to !== '/profile');
  const excludedMenuPaths = new Set((compact ? activeBottomTabs : centerTabs).map((tab) => tab.to));
  const avatar = getSafeImageUrl(user?.profileImage);
  const close = () => setMenu('');
  useEffect(() => {
    setMenu('');
    setShowNotifications(false);
  }, [compact, user?._id]);

  const getAnimatedRef = (iconKey) => {
    if (iconKey === 'home') return homeIconRef;
    if (iconKey === 'create') return packagePlusIconRef;
    if (iconKey === 'cart') return cartIconRef;
    if (iconKey === 'store') return groceryIconRef;
    if (iconKey === 'my-store') return storeIconRef;
    if (iconKey === 'orders') return packageIconRef;
    if (iconKey === 'dashboard') return dashboardIconRef;
    return null;
  };

  const renderCenterIcon = (tab) => {
    if (tab.iconKey === 'home') return <HomeIcon ref={homeIconRef} size={15} strokeWidth={1.75} />;
    if (tab.iconKey === 'create') {
      return tab.to === '/seller/add-product'
        ? <PackagePlusIcon ref={packagePlusIconRef} size={15} strokeWidth={1.9} />
        : <SquarePenIcon ref={squarePenIconRef} size={15} strokeWidth={1.75} />;
    }
    if (tab.iconKey === 'cart') return <CartIcon ref={cartIconRef} size={15} strokeWidth={1.75} />;
    if (tab.iconKey === 'store') return <GroceryIcon ref={groceryIconRef} size={15} strokeWidth={1.75} />;
    if (tab.iconKey === 'my-store') return <StoreIcon ref={storeIconRef} size={15} strokeWidth={1.75} />;
    if (tab.iconKey === 'orders') return <PackageIcon ref={packageIconRef} size={15} strokeWidth={1.75} />;
    if (tab.iconKey === 'dashboard') return <LayoutDashboardIcon ref={dashboardIconRef} size={15} strokeWidth={1.75} />;
    if (tab.iconKey === 'earnings') return <Wallet size={15} strokeWidth={1.75} aria-hidden="true" />;
    return <Store size={15} strokeWidth={1.75} aria-hidden="true" />;
  };

  const menuGroups = [
    {
      label: 'Content',
      items: [
        ...(compact ? [
          ['/marketplace', 'Marketplace', GroceryIcon],
          ['/news', 'News', Newspaper],
          ...(user ? [['/drafts', 'My Drafts', FileText], ['/create', 'Create Post', SquarePenIcon]] : []),
        ] : []),
      ],
    },
    {
      label: 'Seller',
      items: seller ? [
        ['/seller/dashboard', 'Seller dashboard', LayoutDashboardIcon],
        ['/seller/dashboard?section=listings', 'Listings', ListTodoIcon],
        ['/seller/dashboard?section=orders', 'Seller orders', ShoppingBagIcon],
        ['/seller/earnings', 'Payouts', Wallet],
      ] : [],
    },
    {
      label: 'Shopping',
      items: [
        ['/checkout', 'Cart', ShoppingCart],
        ...(user ? [['/my-orders', 'My orders', PackageIcon]] : []),
      ],
    },
    {
      label: 'Account',
      items: [
        ...(user ? [
          ['/profile', 'My Profile', User],
          ['/chat', 'Chat', MessageSquare],
        ] : [
          ['/login', 'Login', User],
          ['/register', 'Sign Up', Plus],
        ]),
        ...(['admin', 'coAdmin'].includes(user?.role) ? [['/admin', 'Admin Panel', Shield]] : []),
        ...(user && reviewer ? [['/admin/moderation', 'Moderation', Shield]] : []),
      ],
    },
  ]
    .map((group) => ({ ...group, items: group.items.filter(([to]) => !excludedMenuPaths.has(to)) }))
    .filter((group) => group.items.length > 0);

  return (
    <>
      <nav aria-label="Storefront navigation" className="sd-theme sd-topbar sd-home-bar sd-store-bar z-40">
        <div className="sd-home-bar__inner">
          {/* Left Zone: Brand Logo + Animated Website Name */}
          <div className="sd-home-bar__left">
            <Link to="/home" aria-label="Lekhon home" className="sd-home-bar__brand">
              <img src="/image/lekhon_url.png" alt="" />
              <span className="sd-home-bar__logo-wrap">
                <AnimatedLogo />
              </span>
            </Link>
          </div>

          {/* Center Zone (md+): matches Marketplace bottom nav tabs */}
          <div className="hidden md:flex sd-home-bar__center">
            {centerTabs.map((tab) => {
              const isActive = tab.matches ? pathMatches(currentPath, tab.matches) : false;
              const animatedRef = getAnimatedRef(tab.iconKey);
              const className = tab.primary
                ? 'sd-btn-primary sd-btn-pill-compact sd-home-bar__create-pill'
                : tab.iconKey === 'my-store'
                ? 'sd-home-bar__store-pill'
                : 'sd-store-nav-link';
              const hoverHandlers = animatedRef
                ? {
                    onMouseEnter: () => animatedRef.current?.startAnimation?.(),
                    onMouseLeave: () => animatedRef.current?.stopAnimation?.(),
                  }
                : {};
              const content = (
                <>
                  <span className="inline-flex items-center justify-center shrink-0" aria-hidden="true">
                    {renderCenterIcon(tab)}
                  </span>
                  <span className="hidden lg:inline">{t(tab.label)}</span>
                </>
              );

              if (tab.requiresAuth && !hasRegisteredUser) {
                return (
                  <button
                    key={tab.to}
                    type="button"
                    className={className}
                    aria-label={t(tab.label)}
                    title={t(tab.label)}
                    {...hoverHandlers}
                    onClick={() => requestLoginRequired({
                      message: tab.authMessage,
                      redirectTo: tab.to,
                    })}
                  >
                    {content}
                  </button>
                );
              }

              return (
                <Link
                  key={tab.to}
                  to={tab.to}
                  className={className}
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={t(tab.label)}
                  title={t(tab.label)}
                  {...hoverHandlers}
                >
                  {content}
                </Link>
              );
            })}
          </div>

          {/* Right Zone: Theme · Language · Notifications · Account / Store menu */}
          <div className="sd-home-bar__right sd-topbar-actions">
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
            <div className="hidden md:inline-flex">
              <LanguageSelector variant="seller" />
            </div>
            {user && (
              <button
                type="button"
                onClick={() => {
                  setMenu('');
                  setShowNotifications((prev) => !prev);
                }}
                onMouseEnter={() => desktopBellRef.current?.startAnimation?.()}
                onMouseLeave={() => desktopBellRef.current?.stopAnimation?.()}
                aria-haspopup="dialog"
                aria-expanded={showNotifications}
                className="sd-icon-btn relative"
                aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
                title={t('Notifications')}
              >
                <BellIcon ref={desktopBellRef} size={17} strokeWidth={1.75} aria-hidden="true" />
                {unreadCount > 0 && (
                  <span aria-hidden="true" className="sd-home-bar__badge">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>
            )}
            {!compact && !user && <>
              <Link to="/login" className="sd-store-nav-link">{t('Login')}</Link>
              <Link to="/register" className="sd-btn-primary sd-btn-pill-compact">{t('Sign Up')}</Link>
            </>}
            <button className="sd-icon-btn" type="button" onClick={() => { setShowNotifications(false); setMenu('account'); }}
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
            {menuGroups.map((group) => (
              <div key={group.label} className="sd-menu-group">
                <p className="sd-menu-section-label">{t(group.label)}</p>
                {group.items.map(([to, label, Icon]) => (
                  <Link key={to} to={to} className="sd-dropdown-item" onClick={close}>
                    <Icon size={16} aria-hidden="true" />{t(label)}
                  </Link>
                ))}
              </div>
            ))}
            <div className="sd-menu-group">
              <p className="sd-menu-section-label">{t('Preferences')}</p>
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
      <HomeNotificationsPopup
        open={showNotifications}
        onClose={() => setShowNotifications(false)}
        user={user}
        grouped
      />
    </>
  );
}
