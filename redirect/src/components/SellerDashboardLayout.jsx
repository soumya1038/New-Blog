import React, { useEffect, useRef, useState } from 'react';
import { simulationSite } from '../utils/simulationSite';
import { Link, useLocation } from 'react-router-dom';
import {
  Bell,
  ExternalLink,
  HelpCircle,
  Moon,
  MoreHorizontal,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Award,
  Megaphone,
  Settings,
  ShoppingBag,
  Store,
  Sun,
  Tag,
  Wallet,
  X,
} from 'lucide-react';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import SellerDialog from './seller/SellerDialog';
import { useTheme } from '../context/ThemeContext';
import api from '../services/api';
import LivingDotfield from './seller/LivingDotfield';
import HomeNotificationsPopup from './HomeNotificationsPopup';
import { BellIcon } from './icons/BellIcon';
import { GroceryIcon } from './icons/GroceryIcon';
import { HomeIcon } from './icons/HomeIcon';
import { ListTodoIcon } from './icons/ListTodoIcon';
import { ShoppingBagIcon } from './icons/ShoppingBagIcon';
import './SellerDashboardLayout.css';

function SectionBadge({ count, expanded = false }) {
  if (!Number.isSafeInteger(count) || count < 1) return null;
  if (expanded) return <span aria-hidden="true" className="sd-rail-count sd-tabular text-[11px] font-semibold px-1.5 py-0.5 rounded-md">{count}</span>;
  return <b className="sd-mobile-badge" aria-hidden="true">{count === 1 ? null : count}</b>;
}

export const sellerSections = [
  { id: 'home', label: 'Home', icon: HomeIcon },
  { id: 'listings', label: 'Listings', icon: ListTodoIcon },
  { id: 'orders', label: 'Orders', icon: ShoppingBagIcon },
  { id: 'pricing', label: 'Pricing & Offers', icon: Tag },
  { id: 'advertising', label: 'Advertising', icon: Megaphone, upcoming: !simulationSite() },
  { id: 'performance', label: 'Performance', icon: Award },
  { id: 'payouts', label: 'Payouts', icon: Wallet, link: '/seller/earnings' },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export const LEGACY_SECTION_MAP = {
  overview: 'home',
  products: 'listings',
  'price-changes': 'pricing',
  coupons: 'pricing',
  earnings: 'payouts',
};

export function normalizeSellerSection(raw) {
  if (!raw) return 'home';
  const mapped = LEGACY_SECTION_MAP[raw] || raw;
  return sellerSections.some((s) => s.id === mapped) ? mapped : 'home';
}

export function sellerDashboardPath(sectionId) {
  const normalized = normalizeSellerSection(sectionId);
  if (normalized === 'payouts') return '/seller/earnings';
  if (normalized === 'home') return '/seller/dashboard';
  return `/seller/dashboard?section=${normalized}`;
}

const MOBILE_PRIMARY_TABS = [
  { id: 'home', label: 'Home', icon: HomeIcon },
  { id: 'orders', label: 'Orders', icon: ShoppingBagIcon },
  { id: 'listings', label: 'Listings', icon: ListTodoIcon },
];

const MOBILE_OVERFLOW_SECTIONS = sellerSections.filter(
  (s) => !MOBILE_PRIMARY_TABS.some((p) => p.id === s.id)
);

const railStorageKey = 'lekhon.seller.rail-collapsed';
const mediumRailKey = railStorageKey + '.medium';
function readRailCollapsed(key, fallback) {
  try {
    const saved = sessionStorage.getItem(key);
    return saved === null ? fallback : saved === 'true';
  } catch {
    return fallback;
  }
}

export function useViewport(query) {
  const [matches, setMatches] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia(query).matches : false
  );
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

export default function SellerDashboardLayout({
  section = 'home',
  sectionLabel = null,
  wide = false,
  user,
  savedStoreName,
  pendingOrdersCount,
  subNavigation,
  children,
}) {
  const { isDark, toggleTheme } = useTheme();
  const location = useLocation();
  const isDesktop = useViewport('(min-width: 768px)');
  const isWide = useViewport('(min-width: 1024px)');
  const returnTo = `${location.pathname}${location.search}`;
  const [railPreferences, setRailPreferences] = useState(() => ({
    [railStorageKey]: readRailCollapsed(railStorageKey, false),
    [mediumRailKey]: readRailCollapsed(mediumRailKey, true),
  }));
  const activeRailKey = isWide ? railStorageKey : mediumRailKey;
  const railCollapsed = isDesktop && railPreferences[activeRailKey];
  const [moreOpen, setMoreOpen] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [identity, setIdentity] = useState(null);
  const userId = user?._id || user?.id;
  const [notifications, setNotifications] = useState(null);
  const unreadCount = notifications && notifications.owner === userId ? notifications.unreadCount : 0;
  const [pendingSummary, setPendingSummary] = useState(null);
  const needsSummary = pendingOrdersCount == null && user?.isSeller;
  const counts = {
    ...(notifications?.owner === userId && notifications?.sellerSections),
    orders: pendingOrdersCount ?? (pendingSummary?.owner === userId ? pendingSummary?.count : 0),
  };
  const badgeCount = id => Number.isSafeInteger(counts[id]) && counts[id] > 0 ? counts[id] : 0;
  const bellRef = useRef(null);
  const marketplaceRef = useRef(null);
  const railHomeRef = useRef(null);
  const railOrdersRef = useRef(null);
  const railListingsRef = useRef(null);
  const tabHomeRef = useRef(null);
  const tabOrdersRef = useRef(null);
  const tabListingsRef = useRef(null);
  const normalizedPath = (location.pathname || '/').replace(/\/+$/, '') || '/';
  const isCurvedNav = normalizedPath === '/seller/dashboard' || normalizedPath === '/seller/earnings';

  const normalizedSection = normalizeSellerSection(section);
  const store = identity?.userId === userId ? identity : null;
  const storeName = (savedStoreName ?? store?.storeName) || user?.name || user?.username || 'My Store';
  const storePath = user?.username ? `/store/${encodeURIComponent(user.username)}` : null;
  const currentShortcut = MOBILE_OVERFLOW_SECTIONS.find(s => s.id === normalizedSection);
  const shortcutKey = userId && 'lekhon.seller.mobile-shortcut.' + userId;
  const [lastShortcut, setLastShortcut] = useState(() => {
    try {
      return shortcutKey && { key: shortcutKey, id: sessionStorage.getItem(shortcutKey) };
    } catch {
      return null;
    }
  });
  const shortcut = currentShortcut || MOBILE_OVERFLOW_SECTIONS.find(s =>
    lastShortcut?.key === shortcutKey && s.id === lastShortcut?.id
  ) || MOBILE_OVERFLOW_SECTIONS.find(s => s.id === 'performance');

  useEffect(() => {
    if (isDesktop || !currentShortcut) return;
    setLastShortcut({ key: shortcutKey, id: currentShortcut.id });
    // Payouts has its own route and remounts the layout.
    try {
      if (shortcutKey) sessionStorage.setItem(shortcutKey, currentShortcut.id);
    } catch {
      // Keep the shortcut in memory when browser storage is blocked.
    }
  }, [currentShortcut, shortcutKey, isDesktop]);

  useEffect(() => {
    if (!userId || !user?.isSeller || (section !== 'payouts' && !sectionLabel)) return undefined;
    const controller = new AbortController();
    api
      .get('/seller/store/settings', { params: { summary: '1' }, signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted && data?.settings) {
          setIdentity({ ...data.settings, userId });
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [userId, user?.isSeller, section, sectionLabel]);

  useEffect(() => {
    if (!userId) return undefined;
    let controller;
    const refresh = () => {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      if (needsSummary) {
        api.get('/seller/dashboard/stats', { signal, params: { summary: 'pending' } })
          .then(({ data }) => {
            if (!signal.aborted) setPendingSummary({ owner: userId, count: data.stats?.pendingOrders });
          }).catch(() => {});
      }
      api.get('/social/notifications/unread-count', { signal, params: { sellerSections: 1 } })
        .then(({ data }) => {
          if (!signal.aborted) {
            setNotifications({
              owner: userId,
              unreadCount: Number(data?.unreadCount) || 0,
              sellerSections: data?.sellerSections,
            });
          }
        }).catch(() => {});
    };
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('newNotification', refresh);
    return () => {
      controller?.abort();
      window.removeEventListener('focus', refresh);
      window.removeEventListener('newNotification', refresh);
    };
  }, [userId, needsSummary]);

  useEffect(() => {
    setMoreOpen(false);
    setShowNotifications(false);
  }, [normalizedSection, isDesktop, userId]);

  const hiddenCount = MOBILE_OVERFLOW_SECTIONS.reduce((sum, item) =>
    item.id === shortcut.id ? sum : sum + badgeCount(item.id), 0);
  const sectionName = (id, label) => badgeCount(id)
    ? label + ', ' + badgeCount(id) + (id === 'orders' ? ' awaiting action' : ' unread')
    : label;
  const isMedium = isDesktop && !isWide;
  const showMediumHeadToggle = isMedium && isCurvedNav;

  const toggleRail = () => {
    const next = !railCollapsed;
    setRailPreferences(current => ({ ...current, [activeRailKey]: next }));
    try {
      sessionStorage.setItem(activeRailKey, String(next));
    } catch {}
  };

  return (
    <div className="seller-workspace" data-rail-collapsed={railCollapsed ? 'true' : 'false'}>
      <LivingDotfield isDark={isDark} />
      <div className="sd-shell">
        <aside className={`sd-rail${isCurvedNav ? ' sd-rail--curved' : ''}`} aria-label="Seller console navigation">
          <div className="sd-rail-head">
            {showMediumHeadToggle && railCollapsed ? (
              <button
                type="button"
                className="sd-rail-head-toggle"
                onClick={toggleRail}
                aria-expanded={!railCollapsed}
                aria-controls="seller-sections"
                aria-label="Expand sidebar"
                title="Expand sidebar"
              >
                <img src="/image/lekhon_url.png" alt="" className="sd-rail-head-logo" />
                <PanelLeftOpen size={17} strokeWidth={1.75} aria-hidden="true" className="sd-rail-head-expand-icon" />
              </button>
            ) : (
              <>
                <Link to="/home" className="sd-rail-brand" aria-label="Lekhon home">
                  <img src="/image/lekhon_url.png" alt="" />
                  <span className="sd-rail-brand-text">Lekhon Seller</span>
                </Link>
                {isDesktop && (
                  <button
                    type="button"
                    className="sd-icon-btn"
                    onClick={toggleRail}
                    aria-expanded={!railCollapsed}
                    aria-controls="seller-sections"
                    aria-label={railCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                    title={railCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                  >
                    {railCollapsed ? (
                      <PanelLeftOpen size={17} strokeWidth={1.75} />
                    ) : (
                      <PanelLeftClose size={17} strokeWidth={1.75} />
                    )}
                  </button>
                )}
              </>
            )}
          </div>

          <nav id="seller-sections" className="sd-rail-nav" aria-label="Seller sections">
            {sellerSections.map(({ id, label, icon: Icon, upcoming }) => {
              const isCurrent = normalizedSection === id;
              const animRef = id === 'home' ? railHomeRef : id === 'orders' ? railOrdersRef : id === 'listings' ? railListingsRef : null;
              return (
                <Link
                  key={id}
                  to={sellerDashboardPath(id)}
                  className="sd-rail-link"
                  aria-label={sectionName(id, label)}
                  title={upcoming ? label + ' · Coming soon' : label}
                  aria-current={isCurrent ? 'page' : undefined}
                  onMouseEnter={() => animRef?.current?.startAnimation?.()}
                  onMouseLeave={() => animRef?.current?.stopAnimation?.()}
                >
                  <span className="sd-rail-icon">
                    <Icon ref={animRef || undefined} size={17} strokeWidth={1.75} aria-hidden="true" />
                    {railCollapsed && <SectionBadge count={badgeCount(id)} />}
                  </span>
                  <span className="sd-rail-label" style={{ flex: 1 }}>
                    {label}
                  </span>
                  {upcoming && !railCollapsed && <small className="sd-soon">Soon</small>}
                  {!railCollapsed && <SectionBadge count={badgeCount(id)} expanded />}
                </Link>
              );
            })}
          </nav>

          <div className="sd-rail-footer">
            {storePath && (
              <Link
                to={storePath}
                state={{
                  fromSellerDashboard: !location.pathname.startsWith('/seller/add-product'),
                  sellerSection: normalizedSection === 'payouts' ? 'earnings' : normalizedSection,
                  returnTo,
                }}
                className="sd-rail-link"
                title={railCollapsed ? 'View public store' : undefined}
              >
                <ExternalLink size={16} strokeWidth={1.75} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span className="sd-rail-footer-label">View public store</span>
              </Link>
            )}
            <Link
              to="/help/article/manage-your-seller-dashboard"
              className="sd-rail-link"
              title={railCollapsed ? 'Seller help' : undefined}
            >
              <HelpCircle size={16} strokeWidth={1.75} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span className="sd-rail-footer-label">Seller guide</span>
            </Link>
          </div>
        </aside>

        {/* Main Column */}
        <div className="sd-main-column">
          {/* Calm Minimal Top Bar */}
          <div className={subNavigation ? 'sd-header-stack' : 'contents'}>
          <header className={`sd-topbar${isCurvedNav ? ' sd-topbar--curved' : ''}`}>
            <div className="sd-topbar-left">
              {!isDesktop && (
                <Link
                  to="/home"
                  className="sd-icon-btn"
                  aria-label="Lekhon home"
                  style={{ width: 32, height: 32 }}
                >
                  <img
                    src="/image/lekhon_url.png"
                    alt=""
                    style={{ width: 22, height: 22, borderRadius: 5, objectFit: 'cover' }}
                  />
                </Link>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="sd-topbar-store" title={storeName}>
                    <Store size={14} strokeWidth={2} className="sd-topbar-store-icon" aria-hidden="true" />
                    <span className="truncate">{storeName}</span>
                  </span>
                </div>
              </div>
            </div>

            <div className="sd-topbar-actions">
              <button
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  setShowNotifications((prev) => !prev);
                }}
                onMouseEnter={() => isCurvedNav && bellRef.current?.startAnimation?.()}
                onMouseLeave={() => isCurvedNav && bellRef.current?.stopAnimation?.()}
                aria-haspopup="dialog"
                aria-expanded={showNotifications}
                className="sd-icon-btn relative"
                aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
                title="Notifications"
              >
                {isCurvedNav ? (
                  <BellIcon ref={bellRef} size={17} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Bell size={17} strokeWidth={1.75} aria-hidden="true" />
                )}
                {unreadCount > 0 && (
                  <span
                    aria-hidden="true"
                    className={isCurvedNav ? 'sd-home-bar__badge' : 'sd-tabular absolute right-1 top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-none text-white'}
                    style={isCurvedNav ? undefined : { background: 'var(--sd-danger)' }}
                  >
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>
              <Link
                to="/marketplace"
                className="sd-icon-btn"
                aria-label="Marketplace"
                title="Marketplace"
                onMouseEnter={() => marketplaceRef.current?.startAnimation?.()}
                onMouseLeave={() => marketplaceRef.current?.stopAnimation?.()}
              >
                <GroceryIcon ref={marketplaceRef} size={17} strokeWidth={1.75} aria-hidden="true" />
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
              {isDesktop && (
                <Link
                  to="/profile"
                  className="sd-icon-btn"
                  aria-label="Seller profile"
                  title="Seller profile"
                >
                  {getSafeImageUrl(user?.profileImage) ? (
                    <img
                      src={getSafeImageUrl(user.profileImage)}
                      alt=""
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
                      {(storeName || user?.username || 'S').charAt(0).toUpperCase()}
                    </span>
                  )}
                </Link>
              )}
            </div>
            {isCurvedNav && (
              <svg
                className="sd-topbar-corner-fillet"
                width="21"
                height="21"
                viewBox="0 0 21 21"
                aria-hidden="true"
                focusable="false"
              >
                <path
                  d="M0 0 H21 V0.5 A20.5 20.5 0 0 0 0.5 21 H0 Z"
                  fill="var(--sd-bg-surface)"
                />
                <path
                  d="M21 0.5 A20.5 20.5 0 0 0 0.5 21"
                  fill="none"
                  stroke="var(--sd-border-strong)"
                  strokeWidth="1"
                />
              </svg>
            )}
          </header>
          {subNavigation}
          </div>

          {/* Content Container */}
          <main className={`sd-content${wide ? ' sd-content--wide' : ''}`}>{children}</main>
        </div>
      </div>
      <nav className={`sd-mobile-tabs${isCurvedNav ? ' sd-mobile-tabs--curved' : ''}`} aria-label="Mobile seller navigation">
        {[...MOBILE_PRIMARY_TABS, shortcut].map(({ id, label, icon: Icon, upcoming }) => {
          const isCurrent = normalizedSection === id;
          const animRef = id === 'home' ? tabHomeRef : id === 'orders' ? tabOrdersRef : id === 'listings' ? tabListingsRef : null;
          return (
            <Link
              key={id}
              to={sellerDashboardPath(id)}
              className="sd-mobile-tab"
              aria-label={sectionName(id, label)}
              title={upcoming ? label + ' · Coming soon' : label}
              aria-current={isCurrent ? 'page' : undefined}
              onMouseEnter={() => animRef?.current?.startAnimation?.()}
              onMouseLeave={() => animRef?.current?.stopAnimation?.()}
            >
              <span className="sd-mobile-icon"><Icon ref={animRef || undefined} size={19} strokeWidth={1.75} aria-hidden="true" /><SectionBadge count={badgeCount(id)} /></span>
              <span>{label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          className={`sd-mobile-tab${moreOpen ? ' sd-mobile-tab--active' : ''}`}
          aria-expanded={moreOpen}
          aria-label={hiddenCount ? 'More seller sections, ' + hiddenCount + ' unread' : 'More seller sections'}
          onClick={() => {
            setShowNotifications(false);
            setMoreOpen((v) => !v);
          }}
        >
          <span className="sd-mobile-icon"><MoreHorizontal size={19} strokeWidth={1.75} aria-hidden="true" /><SectionBadge count={hiddenCount} /></span>
          <span>More</span>
        </button>
      </nav>

      {/* Mobile More Overflow Sheet */}
      {moreOpen && (
        <SellerDialog
          onDismiss={() => setMoreOpen(false)}
          className="sd-sheet-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="More seller sections"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMoreOpen(false);
          }}
        >
          <div className="sd-sheet">
            <div className="flex items-center justify-between mb-3 px-2">
              <h2 className="sd-display text-base font-semibold">More sections</h2>
              <button
                type="button"
                className="sd-icon-btn"
                onClick={() => setMoreOpen(false)}
                aria-label="Close menu"
              >
                <X size={18} />
              </button>
            </div>
            <div>
              <div className="sd-menu-group">
                <p className="sd-menu-section-label">Seller tools</p>
                <div className="space-y-1">
                  {MOBILE_OVERFLOW_SECTIONS.filter(s => s.id !== shortcut.id).map(({ id, label, icon: Icon, upcoming }) => (
                    <Link
                      key={id}
                      to={sellerDashboardPath(id)}
                      className="sd-sheet-link"
                      aria-current={normalizedSection === id ? 'page' : undefined}
                      onClick={() => setMoreOpen(false)}
                    >
                      <span className="flex items-center gap-3">
                        <Icon size={18} strokeWidth={1.75} style={{ color: 'var(--sd-text-secondary)' }} />
                        <span>{label}</span>{badgeCount(id) > 0 && <span aria-label={badgeCount(id) + ' unread'}><SectionBadge count={badgeCount(id)} /></span>}{upcoming && <small className="sd-soon">Soon</small>}
                      </span>
                    </Link>
                  ))}
                </div>
              </div>
              <div className="sd-menu-group">
                <p className="sd-menu-section-label">Store &amp; Help</p>
                <div className="space-y-1">
                  {storePath && (
                    <Link
                      to={storePath}
                      state={{
                        fromSellerDashboard: !location.pathname.startsWith('/seller/add-product'),
                        sellerSection: normalizedSection === 'payouts' ? 'earnings' : normalizedSection,
                        returnTo,
                      }}
                      className="sd-sheet-link"
                      onClick={() => setMoreOpen(false)}
                    >
                      <span className="flex items-center gap-3">
                        <ExternalLink
                          size={18}
                          strokeWidth={1.75}
                          style={{ color: 'var(--sd-text-secondary)' }}
                        />
                        <span>View public store</span>
                      </span>
                    </Link>
                  )}
                  <Link
                    to="/help/article/manage-your-seller-dashboard"
                    className="sd-sheet-link"
                    onClick={() => setMoreOpen(false)}
                  >
                    <span className="flex items-center gap-3">
                      <HelpCircle size={18} strokeWidth={1.75} style={{ color: 'var(--sd-text-secondary)' }} />
                      <span>Seller guide</span>
                    </span>
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </SellerDialog>
      )}
      <HomeNotificationsPopup
        open={showNotifications}
        onClose={() => setShowNotifications(false)}
        user={user}
        grouped
      />
    </div>
  );
}
