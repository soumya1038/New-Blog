import React, { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  FaArrowRight, FaBell, FaBoxOpen, FaChartLine, FaCog, FaMoon,
  FaRupeeSign, FaShoppingBag, FaStore, FaSun, FaTag, FaWallet,
} from 'react-icons/fa';
import { PanelLeft } from 'lucide-react';
import Avatar from './Avatar';
import { useTheme } from '../context/ThemeContext';
import api from '../services/api';
import './SellerDashboardLayout.css';

export const sellerSections = [
  { id: 'overview', label: 'Overview', icon: FaChartLine, group: 'Overview' },
  { id: 'products', label: 'Products', icon: FaBoxOpen, group: 'Catalog and pricing' },
  { id: 'price-changes', label: 'Price Changes', icon: FaRupeeSign, group: 'Catalog and pricing' },
  { id: 'orders', label: 'Orders', icon: FaStore, group: 'Operations' },
  { id: 'earnings', label: 'Earnings', icon: FaWallet, group: 'Operations', link: '/seller/earnings' },
  { id: 'coupons', label: 'Coupons', icon: FaTag, group: 'Catalog and pricing' },
  { id: 'settings', label: 'Store', icon: FaCog, group: 'Store management' },
];
const sectionGroups = sellerSections.reduce((groups, section) => {
  (groups[section.group] ||= []).push(section);
  return groups;
}, {});

export const sellerSectionCommands = {
  'price-changes': { id: 'choose-product', label: 'Choose product' },
  orders: { id: 'refresh-orders', label: 'Refresh orders' },
  coupons: { id: 'create-coupon', label: 'Create coupon' },
  settings: { id: 'edit-store', label: 'Edit store details' },
};

export function sellerDashboardPath(section) {
  if (section === 'earnings') return '/seller/earnings';
  return section === 'overview' ? '/seller/dashboard' : `/seller/dashboard?section=${section}`;
}

const panelPreferenceKey = 'lekhon.seller.actions-open';
function readPanelPreference() {
  try {
    const value = sessionStorage.getItem(panelPreferenceKey);
    return value === null ? null : value === 'true';
  } catch {
    return null;
  }
}

export function useViewport(query) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}

function SellerDashboardAction({ to, state, onClick, disabled, children }) {
  const content = <>{children}<FaArrowRight size={11} aria-hidden="true" /></>;
  return to
    ? <Link className="seller-workspace-action" to={to} state={state} onClick={onClick}>{content}</Link>
    : <button className="seller-workspace-action" type="button" onClick={onClick} disabled={disabled}>{content}</button>;
}

const isDirectClick = event => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.altKey && !event.shiftKey;

export default function SellerDashboardLayout({ section, onCommand, busy, pilotAvailable, user, savedStoreName, children }) {
  const { isDark, toggleTheme } = useTheme();
  const desktop = useViewport('(min-width: 768px)');
  const wide = useViewport('(min-width: 1024px)');
  const [preference, setPreference] = useState(readPanelPreference);
  const [identity, setIdentity] = useState(null);
  const [previewSection, setPreviewSection] = useState(null);
  const panelId = useId();
  const headingId = useId();
  const previewId = useId();
  const previewHeadingId = useId();
  const contentRef = useRef(null);
  const railRef = useRef(null);
  const toggleRef = useRef(null);
  const previewRef = useRef(null);
  const previewTrigger = useRef(null);
  const dismissTimer = useRef(null);
  const userId = user?._id || user?.id;
  const active = sellerSections.find(item => item.id === section);
  const preview = desktop && sellerSections.find(item => item.id === previewSection);
  const actionsOpen = preference ?? wide;
  const store = identity?.userId === userId ? identity : null;
  const storeName = (savedStoreName ?? store?.storeName) || user?.name || user?.username || 'My store';
  const storePath = user?.username ? `/store/${encodeURIComponent(user.username)}` : null;
  const themeLabel = isDark ? 'Switch to light mode' : 'Switch to dark mode';

  const dismissPreview = useCallback(() => {
    clearTimeout(dismissTimer.current);
    setPreviewSection(null);
  }, []);

  useEffect(() => {
    if (desktop && contentRef.current) contentRef.current.scrollTop = 0;
    dismissPreview();
  }, [desktop, section, dismissPreview]);

  useEffect(() => () => clearTimeout(dismissTimer.current), []);

  useEffect(() => {
    if (!preview) return undefined;
    const escapePreview = event => {
      if (event.key !== 'Escape') return;
      if (previewRef.current?.contains(document.activeElement)) previewTrigger.current?.focus();
      dismissPreview();
    };
    document.addEventListener('keydown', escapePreview);
    return () => document.removeEventListener('keydown', escapePreview);
  }, [preview, dismissPreview]);

  useEffect(() => {
    if (!desktop || !userId || !user?.isSeller) return undefined;
    const controller = new AbortController();
    api.get('/seller/store/settings', { params: { summary: '1' }, signal: controller.signal })
      .then(({ data }) => {
        if (!controller.signal.aborted && data.settings) setIdentity({ ...data.settings, userId });
      }).catch(() => {});
    return () => controller.abort();
  }, [desktop, userId, user?.isSeller]);

  const setActionsOpen = (open) => {
    dismissPreview();
    setPreference(open);
    try {
      sessionStorage.setItem(panelPreferenceKey, String(open));
    } catch {}
  };

  const showPreview = (id, trigger) => {
    clearTimeout(dismissTimer.current);
    previewTrigger.current = trigger;
    setPreviewSection(actionsOpen && id === section ? null : id);
  };
  const leavePreview = () => {
    clearTimeout(dismissTimer.current);
    dismissTimer.current = setTimeout(() => {
      if (!previewRef.current?.contains(document.activeElement)) dismissPreview();
    }, 170);
  };
  const blurPreview = ({ relatedTarget }) => {
    if (!railRef.current?.contains(relatedTarget) && !previewRef.current?.contains(relatedTarget)) dismissPreview();
  };
  const openDockOnClick = (event) => {
    if (isDirectClick(event)) setActionsOpen(true);
  };

  const renderActions = (target) => {
    const addProduct = <SellerDashboardAction to="/seller/add-product" onClick={dismissPreview}>Add product</SellerDashboardAction>;
    const publicStore = storePath && (
      <SellerDashboardAction to={storePath} state={{ fromSellerDashboard: true, sellerSection: target }} onClick={dismissPreview}>
        View public store
      </SellerDashboardAction>
    );
    const command = sellerSectionCommands[target];
    if (command) {
      const action = target === section
        ? <SellerDashboardAction disabled={busy} onClick={() => { setActionsOpen(true); onCommand(command.id); }}>{command.label}</SellerDashboardAction>
        : <SellerDashboardAction to={sellerDashboardPath(target)} onClick={openDockOnClick}
            state={{ sellerWorkspaceAction: command.id }}>{command.label}</SellerDashboardAction>;
      return <>{action}{target === 'settings' && publicStore}</>;
    }
    switch (target) {
      case 'overview':
        return <>{addProduct}<SellerDashboardAction to={sellerDashboardPath('orders')} onClick={openDockOnClick}>View orders</SellerDashboardAction>
          {publicStore}<SellerDashboardAction to="/help/article/manage-your-seller-dashboard" onClick={dismissPreview}>Dashboard help</SellerDashboardAction></>;
      case 'products':
        return <>{addProduct}{pilotAvailable && <SellerDashboardAction to="/seller/catalog-pilot" onClick={dismissPreview}>Catalog listing pilot</SellerDashboardAction>}</>;
      case 'earnings':
        return <>
          <SellerDashboardAction to="/seller/earnings" onClick={openDockOnClick}>Earnings history</SellerDashboardAction>
          <SellerDashboardAction to="/seller/earnings?history=payouts" onClick={openDockOnClick}>Payout history</SellerDashboardAction>
        </>;
      default: return null;
    }
  };

  return (
    <div className="seller-workspace" data-actions-open={actionsOpen}>
      <nav className="seller-workspace-rail" aria-label="Seller sections" ref={railRef} onBlur={blurPreview}>
        <button ref={toggleRef} type="button" className="seller-workspace-toggle" aria-expanded={actionsOpen}
          aria-controls={panelId} aria-label={actionsOpen ? 'Hide actions' : 'Show actions'}
          title={actionsOpen ? 'Hide actions' : 'Show actions'} onClick={() => setActionsOpen(!actionsOpen)}>
          <img className="seller-workspace-mark" src="/image/lekhon_url.png" alt="" />
          <PanelLeft className="seller-workspace-panel-icon" size={20} aria-hidden="true" />
        </button>
        {Object.entries(sectionGroups).map(([group, links]) => (
          <div className="seller-workspace-group" role="group" aria-label={group} key={group}>
            {links.map(({ id, label, icon: Icon }) => (
              <Link key={id} to={sellerDashboardPath(id)} aria-label={label}
                aria-current={section === id ? 'page' : undefined} className="seller-workspace-nav-link"
                aria-controls={preview?.id === id ? previewId : undefined}
                onPointerEnter={event => {
                  if (event.pointerType !== 'touch') showPreview(id, event.currentTarget);
                }}
                onPointerLeave={leavePreview}
                onFocus={event => {
                  if (event.currentTarget.matches(':focus-visible')) showPreview(id, event.currentTarget);
                }}
                onKeyDown={event => {
                  if (event.key === 'ArrowRight' && preview?.id === id) {
                    event.preventDefault();
                    previewRef.current?.querySelector('a[href], button:not(:disabled)')?.focus();
                  }
                }}
                onClick={openDockOnClick}>
                <Icon size={16} aria-hidden="true" />
              </Link>
            ))}
          </div>
        ))}
      </nav>
      <aside className="seller-workspace-actions" id={panelId} aria-labelledby={headingId} hidden={!actionsOpen}>
        <div className="seller-workspace-actions-heading">
          <div><p>Actions</p><h2 id={headingId}>{active?.label}</h2></div>
          <button type="button" className="seller-workspace-close" aria-label="Close actions" title="Close actions" onClick={() => {
            setActionsOpen(false);
            toggleRef.current?.focus();
          }}>
            <PanelLeft size={18} aria-hidden="true" />
          </button>
        </div>
        {actionsOpen && <div className="seller-workspace-action-list">{renderActions(section)}</div>}
      </aside>
      {preview && (
        <aside className="seller-workspace-actions-preview" id={previewId} ref={previewRef} aria-labelledby={previewHeadingId}
          onPointerEnter={() => clearTimeout(dismissTimer.current)} onPointerLeave={leavePreview} onBlur={blurPreview}>
          <div className="seller-workspace-actions-heading">
            <div><p>Actions</p><h2 id={previewHeadingId}>{preview.label}</h2></div>
          </div>
          <div className="seller-workspace-action-list">{renderActions(preview.id)}</div>
        </aside>
      )}
      <div className="seller-workspace-frame">
        {desktop && (
          <header className="seller-workspace-header">
            <Link to="/home" className="seller-workspace-brand" aria-label="Lekhon home">Lekhon</Link>
            <div className="seller-workspace-identity">
              <span title={storeName}>{storeName}</span>
              {store?.region && <span className="seller-workspace-region" title={store.region}>{store.region}</span>}
            </div>
            <nav className="seller-workspace-header-controls" aria-label="Seller dashboard shortcuts">
              <Link to="/marketplace" className="seller-workspace-header-control" aria-label="Marketplace" title="Marketplace">
                <FaShoppingBag size={16} aria-hidden="true" />
              </Link>
              {storePath && (
                <Link to={storePath} state={{ fromSellerDashboard: true, sellerSection: section }}
                  className="seller-workspace-header-control" aria-label="My Store" title="My Store">
                  <FaStore size={16} aria-hidden="true" />
                </Link>
              )}
              <button type="button" className="seller-workspace-header-control" aria-label={themeLabel}
                title={themeLabel} onClick={toggleTheme}>
                {isDark ? <FaSun size={17} aria-hidden="true" /> : <FaMoon size={16} aria-hidden="true" />}
              </button>
              <Link to="/notifications" className="seller-workspace-header-control" aria-label="Notifications" title="Notifications">
                <FaBell size={16} aria-hidden="true" />
              </Link>
              <Link to="/profile" className="seller-workspace-header-control" aria-label="Seller profile" title="Seller profile">
                <Avatar key={userId} user={user} size="xs" />
              </Link>
            </nav>
          </header>
        )}
        <main className="seller-workspace-content" ref={contentRef}>{children}</main>
      </div>
    </div>
  );
}
