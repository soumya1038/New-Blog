import React, { useCallback, useEffect, useRef, useState } from 'react';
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
  ShoppingBag,
  ShoppingCart,
  Store,
  Sun,
  User,
  Wallet,
  X,
} from 'lucide-react';
import AnimatedLogo from './AnimatedLogo';
import Avatar from './Avatar';
import HomeNotificationsPopup from './HomeNotificationsPopup';
import { BellIcon } from './icons/BellIcon';
import { CartIcon } from './icons/CartIcon';
import { GroceryIcon } from './icons/GroceryIcon';
import { HomeIcon } from './icons/HomeIcon';
import { LayoutDashboardIcon } from './icons/LayoutDashboardIcon';
import { MessageSquareIcon } from './icons/MessageSquareIcon';
import { PackageIcon } from './icons/PackageIcon';
import { PackagePlusIcon } from './icons/PackagePlusIcon';
import { SquarePenIcon } from './icons/SquarePenIcon';
import { StoreIcon } from './icons/StoreIcon';
import LanguageSelector from './LanguageSelector';
import SellerDialog from './seller/SellerDialog';
import { useTheme } from '../context/ThemeContext';
import { isRegisteredUser, isSellerUser, requestLoginRequired } from '../utils/authRequired';
import {
  MARKETPLACE_TAB_MATCHES,
  buildHomeTabs,
  buildMarketplaceTabs,
  normalizeNavPath,
  pathMatches,
} from '../utils/navTabs';
import './SellerDashboardLayout.css';
import '../pages/Home.css';

const MARKETPLACE_SEARCH_SLOT_ID = 'marketplace-search-slot';
const MARKETPLACE_SEARCH_SLOT_EVENT = 'lekhon:marketplace-search-slot';
const MARKETPLACE_PROFILE_EVENT = 'lekhon:marketplace-open-profile';
const MARKETPLACE_CART_EVENT = 'lekhon:marketplace-open-cart';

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
  const currentPath = normalizeNavPath(location.pathname);
  const isMarketplaceCatalogue = currentPath === '/marketplace';
  const [showDropdown, setShowDropdown] = useState(false);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const dropdownRef = useRef(null);
  const desktopBellRef = useRef(null);
  const mobileBellRef = useRef(null);
  const homeIconRef = useRef(null);
  const squarePenIconRef = useRef(null);
  const chatIconRef = useRef(null);
  const cartIconRef = useRef(null);
  const groceryIconRef = useRef(null);
  const storeIconRef = useRef(null);
  const packageIconRef = useRef(null);
  const packagePlusIconRef = useRef(null);
  const dashboardIconRef = useRef(null);
  const mobileStoreIconRef = useRef(null);
  const hasRegisteredUser = isRegisteredUser(user);
  const isSeller = hasRegisteredUser && isSellerUser(user);
  const isMarketplaceContext = pathMatches(currentPath, MARKETPLACE_TAB_MATCHES);
  const activeBottomTabs = isMarketplaceContext ? buildMarketplaceTabs(user, currentPath) : buildHomeTabs();
  const centerTabs = activeBottomTabs.filter((tab) => tab.to !== '/profile');
  const showMobileStoreShortcut = isSeller && !activeBottomTabs.some((tab) => tab.iconKey === 'my-store');
  const bottomTabPaths = new Set([
    ...activeBottomTabs.map((tab) => tab.to),
    ...(showMobileStoreShortcut ? ['/seller/dashboard'] : []),
  ]);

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

  const searchSlotRef = useCallback((node) => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(MARKETPLACE_SEARCH_SLOT_EVENT, { detail: node || null }));
    }
  }, []);

  const openMarketplaceProfile = () => {
    closeMenus();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(MARKETPLACE_PROFILE_EVENT));
    }
  };

  const openMarketplaceCart = () => {
    closeMenus();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(MARKETPLACE_CART_EVENT));
    }
  };

  const triggerLogout = () => {
    closeMenus();
    onOpenLogoutModal?.();
  };

  const sellerUsername = user?.username ? encodeURIComponent(user.username) : '';
  const sellerStorePath = sellerUsername ? `/store/${sellerUsername}` : '/seller/dashboard';
  const sellerCatalogueLinks = isMarketplaceCatalogue && isSeller
    ? [
        { key: 'store', to: sellerStorePath, label: t('My Store'), icon: StoreIcon },
        { key: 'add-product', to: '/seller/add-product', label: t('Add product'), icon: PackagePlusIcon },
        { key: 'dashboard', to: '/seller/dashboard', label: t('Dashboard'), icon: LayoutDashboardIcon },
        { key: 'earnings', to: '/seller/earnings', label: t('Earnings'), icon: Wallet },
      ]
    : [];
  const mobileSellerCatalogueLinks = sellerCatalogueLinks.filter((link) => !bottomTabPaths.has(link.to));

  const renderSellerCatalogueLinks = (iconSize = 15, asMenuItem = false, links = sellerCatalogueLinks) =>
    links.map(({ key, to, label, icon: Icon }) => (
      <Link
        key={key}
        to={to}
        role={asMenuItem ? 'menuitem' : undefined}
        onClick={closeMenus}
        className="sd-dropdown-item"
      >
        <Icon size={iconSize} strokeWidth={1.75} aria-hidden="true" />
        <span>{label}</span>
      </Link>
    ));

  const getAnimatedRef = (tab) => {
    if (tab.iconKey === 'home') return homeIconRef;
    if (tab.iconKey === 'create') return tab.to === '/seller/add-product' ? packagePlusIconRef : squarePenIconRef;
    if (tab.iconKey === 'chat') return chatIconRef;
    if (tab.iconKey === 'cart') return cartIconRef;
    if (tab.iconKey === 'store') return groceryIconRef;
    if (tab.iconKey === 'my-store') return storeIconRef;
    if (tab.iconKey === 'orders') return packageIconRef;
    if (tab.iconKey === 'dashboard') return dashboardIconRef;
    return null;
  };

  const renderCenterIcon = (tab) => {
    if (tab.iconKey === 'home') return <HomeIcon ref={homeIconRef} size={15} strokeWidth={1.75} />;
    if (tab.iconKey === 'create') {
      return tab.to === '/seller/add-product'
        ? <PackagePlusIcon ref={packagePlusIconRef} size={15} strokeWidth={1.9} />
        : <SquarePenIcon ref={squarePenIconRef} size={15} strokeWidth={1.75} />;
    }
    if (tab.iconKey === 'chat') return <MessageSquareIcon ref={chatIconRef} size={15} strokeWidth={1.75} />;
    if (tab.iconKey === 'cart') return <CartIcon ref={cartIconRef} size={15} strokeWidth={1.75} />;
    if (tab.iconKey === 'store') return <GroceryIcon ref={groceryIconRef} size={15} strokeWidth={1.75} />;
    if (tab.iconKey === 'my-store') return <StoreIcon ref={storeIconRef} size={15} strokeWidth={1.75} />;
    if (tab.iconKey === 'orders') return <PackageIcon ref={packageIconRef} size={15} strokeWidth={1.75} />;
    if (tab.iconKey === 'dashboard') return <LayoutDashboardIcon ref={dashboardIconRef} size={15} strokeWidth={1.75} />;
    if (tab.iconKey === 'earnings') return <Wallet size={15} strokeWidth={1.75} aria-hidden="true" />;
    return <Store size={15} strokeWidth={1.75} aria-hidden="true" />;
  };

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
      <nav
        aria-label="Primary navigation"
        className={`navbar sd-theme sd-topbar sd-home-bar${isMarketplaceCatalogue ? ' sd-home-bar--catalogue' : ''}`}
      >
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

          {isMarketplaceCatalogue && (
            <div
              id={MARKETPLACE_SEARCH_SLOT_ID}
              ref={searchSlotRef}
              className="sd-home-bar__search-slot"
            />
          )}

          {/* Center Zone (md+): mirrors MobileAppNav tabs for the active mode */}
          <div className={`hidden md:flex sd-home-bar__center${isMarketplaceCatalogue ? ' sd-home-bar__center--catalogue' : ''}`}>
            {centerTabs.map((tab) => {
              const isActive = tab.matches ? pathMatches(currentPath, tab.matches) : false;
              const animatedRef = getAnimatedRef(tab);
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
                      <div className="sd-menu-group">
                        <p className="sd-menu-section-label">{t('Account')}</p>
                        <Link to="/profile" role="menuitem" onClick={closeMenus} className="sd-dropdown-item">
                          <User size={15} strokeWidth={1.75} aria-hidden="true" />
                          <span>{t('My Profile')}</span>
                        </Link>
                        <Link to="/chat" role="menuitem" onClick={closeMenus} className="sd-dropdown-item">
                          <MessageSquare size={15} strokeWidth={1.75} aria-hidden="true" />
                          <span>{t('Chat')}</span>
                        </Link>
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
                      </div>
                      <div className="sd-menu-group">
                        <p className="sd-menu-section-label">{t('Content')}</p>
                        <Link to="/news" role="menuitem" onClick={closeMenus} className="sd-dropdown-item">
                          <Newspaper size={15} strokeWidth={1.75} aria-hidden="true" />
                          <span>{t('News')}</span>
                        </Link>
                        <Link to="/drafts" role="menuitem" onClick={closeMenus} className="sd-dropdown-item">
                          <FileText size={15} strokeWidth={1.75} aria-hidden="true" />
                          <span>{t('My Drafts')}</span>
                        </Link>
                      </div>
                      {isMarketplaceCatalogue && (
                        <div className="sd-menu-group">
                          <p className="sd-menu-section-label">{t('Marketplace')}</p>
                          <button type="button" role="menuitem" onClick={openMarketplaceProfile} className="sd-dropdown-item">
                            <ShoppingBag size={15} strokeWidth={1.75} aria-hidden="true" />
                            <span>{t('Marketplace Profile')}</span>
                          </button>
                          <button type="button" role="menuitem" onClick={openMarketplaceCart} className="sd-dropdown-item">
                            <ShoppingCart size={15} strokeWidth={1.75} aria-hidden="true" />
                            <span>{t('Open cart')}</span>
                          </button>
                        </div>
                      )}
                      {isSeller && (
                        <div className="sd-menu-group">
                          <p className="sd-menu-section-label">{t('Seller')}</p>
                          {sellerCatalogueLinks.length > 0 ? (
                            renderSellerCatalogueLinks(15, true)
                          ) : (
                            <Link to="/seller/dashboard" role="menuitem" onClick={closeMenus} className="sd-dropdown-item sd-home-bar__store-link">
                              <StoreIcon size={15} strokeWidth={1.75} aria-hidden="true" />
                              <span>{t('My Store')}</span>
                            </Link>
                          )}
                        </div>
                      )}
                      <div className="sd-menu-group">
                        <button type="button" role="menuitem" onClick={triggerLogout} className="sd-dropdown-item sd-dropdown-item--danger">
                          <LogOut size={15} strokeWidth={1.75} aria-hidden="true" />
                          <span>{t('Logout')}</span>
                        </button>
                      </div>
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

            {/* Mobile (< 768px): Bell, My Store (sellers only outside catalogue), Theme, Hamburger */}
            <div className="flex md:hidden items-center gap-0.5">
              {renderNotificationsButton(18, mobileBellRef)}
              {showMobileStoreShortcut && (
                <Link
                  to="/seller/dashboard"
                  className="sd-icon-btn"
                  style={{ color: 'var(--sd-brand-primary)' }}
                  aria-label={t('My Store')}
                  title={t('My Store')}
                  onMouseEnter={() => mobileStoreIconRef.current?.startAnimation?.()}
                  onMouseLeave={() => mobileStoreIconRef.current?.stopAnimation?.()}
                >
                  <StoreIcon ref={mobileStoreIconRef} size={18} strokeWidth={1.75} aria-hidden="true" />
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

            {isMarketplaceCatalogue && (
              <div className="sd-menu-group">
                <p className="sd-menu-section-label">{t('Marketplace')}</p>
                {user && (
                  <button type="button" className="sd-dropdown-item" onClick={openMarketplaceProfile}>
                    <ShoppingBag size={16} strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('Marketplace Profile')}</span>
                  </button>
                )}
                <button type="button" className="sd-dropdown-item" onClick={openMarketplaceCart}>
                  <ShoppingCart size={16} strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('Open cart')}</span>
                </button>
              </div>
            )}

            {mobileSellerCatalogueLinks.length > 0 && (
              <div className="sd-menu-group">
                <p className="sd-menu-section-label">{t('Seller')}</p>
                {renderSellerCatalogueLinks(16, false, mobileSellerCatalogueLinks)}
              </div>
            )}

            {(!bottomTabPaths.has('/news') || (user && !bottomTabPaths.has('/drafts'))) && (
              <div className="sd-menu-group">
                <p className="sd-menu-section-label">{t('Content')}</p>
                {!bottomTabPaths.has('/news') && (
                  <Link to="/news" className="sd-dropdown-item" onClick={closeMenus}>
                    <Newspaper size={16} strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('News')}</span>
                  </Link>
                )}
                {user && !bottomTabPaths.has('/drafts') && (
                  <Link to="/drafts" className="sd-dropdown-item" onClick={closeMenus}>
                    <FileText size={16} strokeWidth={1.75} aria-hidden="true" />
                    <span>{t('My Drafts')}</span>
                  </Link>
                )}
              </div>
            )}

            {user ? (
              (reviewer || user.role === 'admin' || user.role === 'coAdmin') && (
                <div className="sd-menu-group">
                  <p className="sd-menu-section-label">{t('Administration')}</p>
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
                </div>
              )
            ) : (
              <div className="sd-menu-group">
                <p className="sd-menu-section-label">{t('Account')}</p>
                <Link to="/login" className="sd-dropdown-item" onClick={closeMenus}>
                  <User size={16} strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('Login')}</span>
                </Link>
                <Link to="/register" className="sd-dropdown-item" onClick={closeMenus}>
                  <Plus size={16} strokeWidth={1.75} aria-hidden="true" />
                  <span>{t('Sign Up')}</span>
                </Link>
              </div>
            )}

            <div className="sd-menu-group">
              <p className="sd-menu-section-label">{t('Preferences')}</p>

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
            </div>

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
        grouped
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
