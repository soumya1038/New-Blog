import React, { createContext, Suspense, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useSearchParams } from 'react-router-dom';
import {
  Award,
  Bell,
  ExternalLink,
  HelpCircle,
  Home,
  Megaphone,
  Moon,
  MoreHorizontal,
  Package,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Settings,
  ShoppingBag,
  Store,
  Sun,
  Tag,
  Wallet,
  X,
} from 'lucide-react';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import { AuthContext } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import api from '../services/api';
import LivingDotfield from './seller/LivingDotfield';
import './SellerDashboardLayout.css';

const SellerShellContext = createContext(null);

const SellerWorkspaceContentFallback = () => (
  <div
    className="sd-card p-10 flex items-center justify-center"
    role="status"
    aria-label="Loading seller section"
  >
    <div
      className="w-6 h-6 rounded-full border-2 animate-spin"
      style={{ borderColor: 'var(--sd-brand-primary)', borderTopColor: 'transparent' }}
    />
  </div>
);

export const sellerSections = [
  { id: 'home', label: 'Home', icon: Home },
  { id: 'listings', label: 'Listings', icon: Package },
  { id: 'orders', label: 'Orders', icon: ShoppingBag },
  { id: 'pricing', label: 'Pricing & Offers', icon: Tag },
  { id: 'advertising', label: 'Advertising', icon: Megaphone },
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
  { id: 'home', label: 'Home', icon: Home },
  { id: 'orders', label: 'Orders', icon: ShoppingBag },
  { id: 'listings', label: 'Listings', icon: Package },
  { id: 'performance', label: 'Performance', icon: Award },
];

const MOBILE_OVERFLOW_SECTIONS = sellerSections.filter(
  (s) => !MOBILE_PRIMARY_TABS.some((p) => p.id === s.id)
);

const railStorageKey = 'lekhon.seller.rail-collapsed';
function readRailCollapsed() {
  try {
    return sessionStorage.getItem(railStorageKey) === 'true';
  } catch {
    return false;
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
  hideAddListingCta = false,
  user,
  savedStoreName,
  pendingOrdersCount = 0,
  children,
}) {
  const parentShell = useContext(SellerShellContext);
  const { syncMeta } = parentShell || {};

  useEffect(() => {
    if (!syncMeta) return;
    syncMeta({
      section,
      sectionLabel,
      wide,
      hideAddListingCta,
      savedStoreName,
      pendingOrdersCount,
    });
  }, [syncMeta, section, sectionLabel, wide, hideAddListingCta, savedStoreName, pendingOrdersCount]);

  if (parentShell) {
    return <>{children}</>;
  }

  return (
    <SellerDashboardLayoutFrame
      section={section}
      sectionLabel={sectionLabel}
      wide={wide}
      hideAddListingCta={hideAddListingCta}
      user={user}
      savedStoreName={savedStoreName}
      pendingOrdersCount={pendingOrdersCount}
    >
      {children}
    </SellerDashboardLayoutFrame>
  );
}

function deriveSellerRouteDefaults(pathname = '', rawSection = '') {
  const normalizedPath = (pathname || '/').replace(/\/+$/, '') || '/';
  if (normalizedPath.startsWith('/seller/edit-product/')) {
    return { section: 'listings', sectionLabel: 'Edit listing', wide: true, hideAddListingCta: true };
  }
  if (normalizedPath === '/seller/add-product') {
    return { section: 'listings', sectionLabel: 'Add listing', wide: true, hideAddListingCta: true };
  }
  if (normalizedPath === '/seller/catalog-pilot') {
    return { section: 'listings', sectionLabel: 'Add physical product', wide: true, hideAddListingCta: true };
  }
  if (normalizedPath === '/seller/earnings') {
    return { section: 'payouts', sectionLabel: null, wide: false, hideAddListingCta: false };
  }
  const normalizedSection = normalizeSellerSection(rawSection);
  return {
    section: normalizedSection,
    sectionLabel: null,
    wide: normalizedSection === 'listings',
    hideAddListingCta: false,
  };
}

export function SellerWorkspaceShell() {
  const { user } = useContext(AuthContext);
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const routeKey = `${location.pathname}${location.search}`;
  const defaults = useMemo(
    () => deriveSellerRouteDefaults(location.pathname, searchParams.get('section')),
    [location.pathname, searchParams]
  );

  const [metaState, setMetaState] = useState({
    routeKey,
    section: defaults.section,
    sectionLabel: defaults.sectionLabel,
    wide: defaults.wide,
    hideAddListingCta: defaults.hideAddListingCta,
    savedStoreName: null,
    pendingOrdersCount: 0,
  });

  const syncMeta = useCallback(
    (next) => {
      setMetaState((prev) => {
        const nextSavedStoreName = next.savedStoreName !== undefined ? next.savedStoreName : prev.savedStoreName;
        const nextPendingCount = next.pendingOrdersCount !== undefined ? next.pendingOrdersCount : prev.pendingOrdersCount;
        if (
          prev.routeKey === routeKey &&
          prev.section === next.section &&
          prev.sectionLabel === next.sectionLabel &&
          prev.wide === next.wide &&
          prev.hideAddListingCta === next.hideAddListingCta &&
          prev.savedStoreName === nextSavedStoreName &&
          prev.pendingOrdersCount === nextPendingCount
        ) {
          return prev;
        }
        return {
          routeKey,
          section: next.section ?? defaults.section,
          sectionLabel: next.sectionLabel ?? defaults.sectionLabel,
          wide: next.wide ?? defaults.wide,
          hideAddListingCta: next.hideAddListingCta ?? defaults.hideAddListingCta,
          savedStoreName: nextSavedStoreName,
          pendingOrdersCount: nextPendingCount,
        };
      });
    },
    [routeKey, defaults]
  );

  const activeMeta =
    metaState.routeKey === routeKey
      ? metaState
      : {
          ...defaults,
          savedStoreName: metaState.savedStoreName,
          pendingOrdersCount: metaState.pendingOrdersCount,
        };

  const contextValue = useMemo(() => ({ syncMeta }), [syncMeta]);

  return (
    <SellerShellContext.Provider value={contextValue}>
      <SellerDashboardLayoutFrame
        section={activeMeta.section}
        sectionLabel={activeMeta.sectionLabel}
        wide={activeMeta.wide}
        hideAddListingCta={activeMeta.hideAddListingCta}
        user={user}
        savedStoreName={activeMeta.savedStoreName}
        pendingOrdersCount={activeMeta.pendingOrdersCount}
      >
        <Suspense fallback={<SellerWorkspaceContentFallback />}>
          <Outlet />
        </Suspense>
      </SellerDashboardLayoutFrame>
    </SellerShellContext.Provider>
  );
}

function SellerDashboardLayoutFrame({
  section = 'home',
  sectionLabel = null,
  wide = false,
  hideAddListingCta = false,
  user,
  savedStoreName,
  pendingOrdersCount = 0,
  children,
}) {
  const { isDark, toggleTheme } = useTheme();
  const location = useLocation();
  const isDesktop = useViewport('(min-width: 768px)');
  const isWide = useViewport('(min-width: 1024px)');
  const returnTo = `${location.pathname}${location.search}`;
  const [railCollapsed, setRailCollapsed] = useState(() => {
    const saved = readRailCollapsed();
    return saved;
  });
  const [moreOpen, setMoreOpen] = useState(false);
  const [identity, setIdentity] = useState(null);
  const [unreadCount, setUnreadCount] = useState(0);

  const normalizedSection = normalizeSellerSection(section);
  const userId = user?._id || user?.id;
  const store = identity?.userId === userId ? identity : null;
  const storeName =
    (savedStoreName ?? store?.storeName) || user?.name || user?.username || 'My Store';
  const storePath = user?.username ? `/store/${encodeURIComponent(user.username)}` : null;
  const activeSectionObj = sellerSections.find((s) => s.id === normalizedSection) || sellerSections[0];
  const displaySectionLabel = sectionLabel || activeSectionObj.label;
  const isOverflowActive = MOBILE_OVERFLOW_SECTIONS.some((s) => s.id === normalizedSection);
  const showMobileFab = !hideAddListingCta && (normalizedSection === 'home' || normalizedSection === 'listings');

  useEffect(() => {
    if (!userId || !user?.isSeller) return undefined;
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
  }, [userId, user?.isSeller]);

  useEffect(() => {
    if (!userId) return undefined;
    const controller = new AbortController();
    api
      .get('/social/notifications/unread-count', { signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted) {
          setUnreadCount(Number(data?.unreadCount) || 0);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [userId]);

  useEffect(() => {
    setMoreOpen(false);
  }, [normalizedSection]);

  useEffect(() => {
    if (!moreOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setMoreOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [moreOpen]);

  const effectiveCollapsed = isDesktop && (!isWide || railCollapsed);

  const toggleRail = () => {
    const next = !railCollapsed;
    setRailCollapsed(next);
    try {
      sessionStorage.setItem(railStorageKey, String(next));
    } catch {}
  };

  return (
    <div
      className="seller-workspace"
      data-rail-collapsed={effectiveCollapsed ? 'true' : 'false'}
    >
      <LivingDotfield isDark={isDark} />
      <div className="sd-shell">
        {/* Desktop Collapsible Left Rail (Spec §3) */}
        <aside className="sd-rail" aria-label="Seller console navigation">
          <div className="sd-rail-head">
            <Link to="/home" className="sd-rail-brand" aria-label="Lekhon home">
              <img src="/image/lekhon_url.png" alt="" />
              <span className="sd-rail-brand-text">Lekhon Seller</span>
            </Link>
            {isWide && (
              <button
                type="button"
                className="sd-icon-btn"
                onClick={toggleRail}
                aria-label={railCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                title={railCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              >
                {railCollapsed ? <PanelLeftOpen size={17} strokeWidth={1.75} /> : <PanelLeftClose size={17} strokeWidth={1.75} />}
              </button>
            )}
          </div>

          <nav className="sd-rail-nav" aria-label="Seller sections">
            {sellerSections.map(({ id, label, icon: Icon }) => {
              const isCurrent = normalizedSection === id;
              return (
                <Link
                  key={id}
                  to={sellerDashboardPath(id)}
                  className="sd-rail-link"
                  aria-current={isCurrent ? 'page' : undefined}
                  title={effectiveCollapsed ? label : undefined}
                >
                  <Icon size={17} strokeWidth={1.75} aria-hidden="true" style={{ flexShrink: 0 }} />
                  <span className="sd-rail-label" style={{ flex: 1 }}>
                    {label}
                  </span>
                  {id === 'orders' && pendingOrdersCount > 0 && !effectiveCollapsed && (
                    <span
                      className="sd-tabular text-[11px] font-semibold px-1.5 py-0.5 rounded-md"
                      style={{
                        background: 'var(--sd-brand-soft)',
                        color: 'var(--sd-text-primary)',
                      }}
                    >
                      {pendingOrdersCount}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          <div className="sd-rail-footer">
            {storePath && (
              <Link
                to={storePath}
                state={{ fromSellerDashboard: true, sellerSection: normalizedSection, returnTo }}
                className="sd-rail-link"
                title={effectiveCollapsed ? 'View public store' : undefined}
              >
                <ExternalLink size={16} strokeWidth={1.75} aria-hidden="true" style={{ flexShrink: 0 }} />
                <span className="sd-rail-footer-label">View storefront</span>
              </Link>
            )}
            <Link
              to="/help/article/manage-your-seller-dashboard"
              className="sd-rail-link"
              title={effectiveCollapsed ? 'Seller help' : undefined}
            >
              <HelpCircle size={16} strokeWidth={1.75} aria-hidden="true" style={{ flexShrink: 0 }} />
              <span className="sd-rail-footer-label">Seller guide</span>
            </Link>
          </div>
        </aside>

        {/* Main Column */}
        <div className="sd-main-column">
          {/* Calm Minimal Top Bar */}
          <header className="sd-topbar">
            <div className="sd-topbar-left">
              {!isDesktop && (
                <Link to="/home" className="sd-icon-btn" aria-label="Lekhon home" style={{ width: 32, height: 32 }}>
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
                  {isDesktop && (
                    <span className="sd-topbar-meta">
                      · {displaySectionLabel}
                    </span>
                  )}
                </div>
                {!isDesktop && (
                  <p className="sd-topbar-meta leading-tight mt-0.5">{displaySectionLabel}</p>
                )}
              </div>
            </div>

            <div className="sd-topbar-actions">
              <Link
                to="/notifications"
                className="sd-icon-btn relative"
                aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
                title="Notifications"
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
                aria-label="Marketplace"
                title="Marketplace"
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
                {isDark ? <Sun size={17} strokeWidth={1.75} aria-hidden="true" /> : <Moon size={17} strokeWidth={1.75} aria-hidden="true" />}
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
          </header>

          {/* Content Container */}
          <main className={`sd-content${wide ? ' sd-content--wide' : ''}`}>{children}</main>
        </div>
      </div>

      {/* Mobile Thumb-Reach Add Listing FAB (Spec §5) */}
      {showMobileFab && (
        <Link to="/seller/add-product" className="sd-mobile-fab" aria-label="Add listing">
          <Plus size={17} strokeWidth={2.25} aria-hidden="true" />
          <span>Add listing</span>
        </Link>
      )}

      {/* Mobile 5-Item Bottom Tab Bar: Home · Orders · Listings · Performance · More (Spec §3 & §5) */}
      <nav className="sd-mobile-tabs" aria-label="Mobile seller navigation">
        {MOBILE_PRIMARY_TABS.map(({ id, label, icon: Icon }) => {
          const isCurrent = normalizedSection === id;
          return (
            <Link
              key={id}
              to={sellerDashboardPath(id)}
              className="sd-mobile-tab"
              aria-current={isCurrent ? 'page' : undefined}
            >
              <Icon size={19} strokeWidth={1.75} aria-hidden="true" />
              <span>{label}</span>
            </Link>
          );
        })}
        <button
          type="button"
          className={`sd-mobile-tab${moreOpen || isOverflowActive ? ' sd-mobile-tab--active' : ''}`}
          aria-expanded={moreOpen}
          aria-label="More seller sections"
          onClick={() => setMoreOpen((v) => !v)}
        >
          <MoreHorizontal size={19} strokeWidth={1.75} aria-hidden="true" />
          <span>More</span>
        </button>
      </nav>

      {/* Mobile More Overflow Sheet */}
      {moreOpen && (
        <div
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
            <div className="space-y-1">
              {MOBILE_OVERFLOW_SECTIONS.map(({ id, label, icon: Icon }) => (
                <Link
                  key={id}
                  to={sellerDashboardPath(id)}
                  className="sd-sheet-link"
                  aria-current={normalizedSection === id ? 'page' : undefined}
                  onClick={() => setMoreOpen(false)}
                >
                  <span className="flex items-center gap-3">
                    <Icon size={18} strokeWidth={1.75} style={{ color: 'var(--sd-text-secondary)' }} />
                    <span>{label}</span>
                  </span>
                </Link>
              ))}
              {storePath && (
                <Link
                  to={storePath}
                  state={{ fromSellerDashboard: true, sellerSection: normalizedSection, returnTo }}
                  className="sd-sheet-link"
                  onClick={() => setMoreOpen(false)}
                >
                  <span className="flex items-center gap-3">
                    <ExternalLink size={18} strokeWidth={1.75} style={{ color: 'var(--sd-text-secondary)' }} />
                    <span>View storefront</span>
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
      )}
    </div>
  );
}
