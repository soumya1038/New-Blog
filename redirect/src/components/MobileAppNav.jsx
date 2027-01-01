import React, { useContext, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  FaBoxOpen,
  FaChartLine,
  FaComments,
  FaHeart,
  FaHome,
  FaPlusCircle,
  FaRegBookmark,
  FaRegCommentDots,
  FaShare,
  FaStore,
  FaRetweet,
  FaUserCircle,
  FaWallet,
} from 'react-icons/fa';
import {
  User as UserIcon,
  Wallet,
} from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import { isRegisteredUser, isSellerUser, requestLoginRequired } from '../utils/authRequired';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import { CartIcon } from './icons/CartIcon';
import { GroceryIcon } from './icons/GroceryIcon';
import { HomeIcon } from './icons/HomeIcon';
import { LayoutDashboardIcon } from './icons/LayoutDashboardIcon';
import { MessageSquareIcon } from './icons/MessageSquareIcon';
import { PackageIcon } from './icons/PackageIcon';
import { PackagePlusIcon } from './icons/PackagePlusIcon';
import { SquarePenIcon } from './icons/SquarePenIcon';
import { StoreIcon } from './icons/StoreIcon';
import {
  MARKETPLACE_TAB_MATCHES,
  buildHomeTabs,
  buildMarketplaceTabs as buildMarketplaceNavTabs,
  normalizeNavPath,
  pathMatches,
} from '../utils/navTabs';
import './SellerDashboardLayout.css';
import '../pages/Home.css';

const LEGACY_ICON_MAP = {
  home: FaHome,
  store: GroceryIcon,
  'my-store': StoreIcon,
  create: SquarePenIcon,
  chat: FaComments,
  profile: FaUserCircle,
  cart: CartIcon,
  orders: PackageIcon,
  dashboard: LayoutDashboardIcon,
  earnings: FaWallet,
};

const attachLegacyIcons = (items) =>
  items.map((item) => ({ ...item, icon: LEGACY_ICON_MAP[item.iconKey] || FaStore }));

const HOME_OUTLINE_ICON_MAP = {
  '/home': HomeIcon,
  '/marketplace': GroceryIcon,
  '/checkout': CartIcon,
  '/my-orders': PackageIcon,
  '/seller/dashboard': LayoutDashboardIcon,
  '/seller/add-product': PackagePlusIcon,
  '/seller/earnings': Wallet,
  '/create': SquarePenIcon,
  '/chat': MessageSquareIcon,
  '/profile': UserIcon,
};

const tabs = attachLegacyIcons(buildHomeTabs());

const compactCount = (value) => {
  const count = Number(value);
  if (!Number.isFinite(count)) return null;
  return new Intl.NumberFormat('en-US', {
    notation: count >= 1000 ? 'compact' : 'standard',
    maximumFractionDigits: 1,
  }).format(count);
};

const dispatchContentAction = (action) => {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('lekhon:content-action', { detail: { action } }));
};

const buildContentTabs = (pathname) => {
  if (!pathMatches(pathname, ['/article'])) return [];

  return [
    {
      key: 'like',
      label: 'Like',
      ariaLabel: 'Like this content',
      icon: FaHeart,
      requiresAuth: true,
      authMessage: 'Login to like this content.',
    },
    {
      key: 'save',
      label: 'Save',
      ariaLabel: 'Save this content',
      icon: FaRegBookmark,
      requiresAuth: true,
      authMessage: 'Login to save this content.',
    },
    {
      key: 'share',
      label: 'Share',
      ariaLabel: 'Share this content',
      icon: FaShare,
    },
    {
      key: 'repost',
      label: 'Repost',
      ariaLabel: 'Repost this content',
      icon: FaRetweet,
      requiresAuth: true,
      authMessage: 'Login to repost this content.',
    },
    {
      key: 'comment',
      label: 'Comment',
      ariaLabel: 'Open comments',
      icon: FaRegCommentDots,
      requiresAuth: true,
      authMessage: 'Login to comment on this content.',
    },
  ];
};

const buildMarketplaceTabs = (user, pathname) => attachLegacyIcons(buildMarketplaceNavTabs(user, pathname));

const MobileAppNav = ({ homeShell = false }) => {
  const { user } = useContext(AuthContext);
  const location = useLocation();
  const pathname = normalizeNavPath(location.pathname);
  const hasRegisteredUser = isRegisteredUser(user);
  const isMarketplaceCatalogue = pathname === '/marketplace';
  const isMarketplaceContext = pathMatches(pathname, MARKETPLACE_TAB_MATCHES);
  const contentTabs = buildContentTabs(pathname);
  const isContentMode = contentTabs.length > 0;
  const marketplaceTabs = isMarketplaceContext && !isContentMode ? buildMarketplaceTabs(user, pathname) : [];
  const primaryTabs = isContentMode ? contentTabs : marketplaceTabs.length > 0 ? marketplaceTabs : tabs;
  const [contentStats, setContentStats] = useState({
    likeCount: null,
    commentCount: null,
    liked: false,
  });
  const [profileImageError, setProfileImageError] = useState(false);
  const homeIconRef = useRef(null);
  const squarePenIconRef = useRef(null);
  const chatIconRef = useRef(null);
  const cartIconRef = useRef(null);
  const groceryIconRef = useRef(null);
  const storeIconRef = useRef(null);
  const packageIconRef = useRef(null);
  const packagePlusIconRef = useRef(null);
  const dashboardIconRef = useRef(null);
  const profileImageUrl = hasRegisteredUser ? getSafeImageUrl(user?.profileImage) : '';

  useEffect(() => {
    setProfileImageError(false);
  }, [profileImageUrl]);

  useEffect(() => {
    if (!isContentMode) {
      setContentStats({ likeCount: null, commentCount: null, liked: false });
      return undefined;
    }

    setContentStats({ likeCount: null, commentCount: null, liked: false });

    const applyStatsUpdate = (detail = {}) => {
      if (detail.pathname && detail.pathname !== pathname) return;
      setContentStats((current) => ({
        ...current,
        ...detail,
      }));
    };

    const handleStatsUpdate = (event) => applyStatsUpdate(event.detail);

    window.addEventListener('lekhon:content-stats', handleStatsUpdate);
    applyStatsUpdate(window.__lekhonContentStats);
    return () => window.removeEventListener('lekhon:content-stats', handleStatsUpdate);
  }, [isContentMode, pathname]);

  const useHomeShellStyle =
    !isContentMode &&
    (isMarketplaceCatalogue ||
      (homeShell &&
        (marketplaceTabs.length === 0 ||
          pathname === '/checkout' ||
          pathMatches(pathname, ['/marketplace']) ||
          pathMatches(pathname, ['/store']) ||
          pathname === '/my-orders' ||
          pathMatches(pathname, ['/order']))));

  const renderTabIcon = (tab, Icon) => {
    if (useHomeShellStyle && tab.to === '/profile' && profileImageUrl && !profileImageError) {
      return (
        <img
          src={profileImageUrl}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setProfileImageError(true)}
          className="sd-home-bottom-avatar"
        />
      );
    }

    if (tab.to === '/checkout') {
      return <CartIcon ref={cartIconRef} size={useHomeShellStyle ? 19 : 20} strokeWidth={useHomeShellStyle ? 1.75 : 2} />;
    }

    if (tab.iconKey === 'store') {
      return <GroceryIcon ref={groceryIconRef} size={useHomeShellStyle ? 19 : 20} strokeWidth={useHomeShellStyle ? 1.75 : 2} />;
    }

    if (tab.iconKey === 'my-store') {
      return <StoreIcon ref={storeIconRef} size={useHomeShellStyle ? 19 : 20} strokeWidth={useHomeShellStyle ? 1.75 : 2} />;
    }

    if (tab.iconKey === 'orders') {
      return <PackageIcon ref={packageIconRef} size={useHomeShellStyle ? 19 : 20} strokeWidth={useHomeShellStyle ? 1.75 : 2} />;
    }

    if (tab.to === '/seller/add-product') {
      return <PackagePlusIcon ref={packagePlusIconRef} size={useHomeShellStyle ? 19 : 20} strokeWidth={useHomeShellStyle ? 1.75 : 2} />;
    }

    if (tab.to === '/seller/dashboard') {
      return <LayoutDashboardIcon ref={dashboardIconRef} size={useHomeShellStyle ? 19 : 20} strokeWidth={useHomeShellStyle ? 1.75 : 2} />;
    }

    if (useHomeShellStyle && tab.to === '/home') {
      return <HomeIcon ref={homeIconRef} size={19} strokeWidth={1.75} />;
    }

    if (useHomeShellStyle && tab.to === '/create') {
      return <SquarePenIcon ref={squarePenIconRef} size={19} strokeWidth={1.75} />;
    }

    if (useHomeShellStyle && tab.to === '/chat') {
      return <MessageSquareIcon ref={chatIconRef} size={19} strokeWidth={1.75} />;
    }

    const iconProps =
      useHomeShellStyle && (HOME_OUTLINE_ICON_MAP[tab.to] || tab.iconKey === 'my-store')
        ? { size: 19, strokeWidth: 1.75 }
        : {};
    return <Icon {...iconProps} />;
  };

  return (
    <nav
      className={`mobile-app-bottom-nav${useHomeShellStyle ? ' sd-theme sd-home-bottom-tabs' : ''}${pathname.startsWith('/store/') ? ' sd-theme sd-store-tabs' : ''}${isMarketplaceContext && !isContentMode && !isMarketplaceCatalogue ? ' mobile-app-bottom-nav--marketplace-mode' : ''}${isContentMode ? ' mobile-app-bottom-nav--content-mode' : ''}`}
      aria-label={isContentMode ? 'Content mobile actions' : isMarketplaceContext ? 'Marketplace mobile navigation' : 'Primary mobile app navigation'}
    >
      <div className="mobile-app-bottom-nav__main">
        {primaryTabs.map((tab) => {
          const Icon =
            (useHomeShellStyle && (HOME_OUTLINE_ICON_MAP[tab.to] || (tab.iconKey === 'my-store' ? StoreIcon : null))) ||
            tab.icon;
          const isActive = tab.matches ? pathMatches(pathname, tab.matches) : false;
          const animatedIconRef =
            tab.to === '/checkout'
              ? cartIconRef
              : tab.iconKey === 'store'
              ? groceryIconRef
              : tab.iconKey === 'my-store'
              ? storeIconRef
              : tab.iconKey === 'orders'
              ? packageIconRef
              : tab.to === '/seller/add-product'
              ? packagePlusIconRef
              : tab.to === '/seller/dashboard'
              ? dashboardIconRef
              : useHomeShellStyle
              ? tab.to === '/home'
                ? homeIconRef
                : tab.to === '/create'
                ? squarePenIconRef
                : tab.to === '/chat'
                ? chatIconRef
                : null
              : null;
          const hoverHandlers = animatedIconRef
            ? {
                onMouseEnter: () => animatedIconRef.current?.startAnimation?.(),
                onMouseLeave: () => animatedIconRef.current?.stopAnimation?.(),
              }
            : {};
          const metric =
            isContentMode && tab.key === 'like'
              ? compactCount(contentStats.likeCount)
              : isContentMode && tab.key === 'comment'
              ? compactCount(contentStats.commentCount)
              : null;
          const isContentActionActive = isContentMode && tab.key === 'like' && contentStats.liked;

          if (!tab.to) {
            const handleContentClick = () => {
              if (tab.requiresAuth && !hasRegisteredUser) {
                requestLoginRequired({
                  message: tab.authMessage,
                  redirectTo: `${location.pathname}${location.search}${location.hash}`,
                });
                return;
              }
              dispatchContentAction(tab.key);
            };

            return (
              <button
                key={tab.key}
                type="button"
                aria-label={metric ? `${tab.ariaLabel}, ${metric}` : tab.ariaLabel}
                className={`mobile-app-bottom-nav__item${isContentActionActive ? ' is-active' : ''}`}
                onClick={handleContentClick}
              >
                <span className="mobile-app-bottom-nav__icon" aria-hidden="true">
                  <Icon />
                </span>
                {metric !== null && (
                  <span className="mobile-app-bottom-nav__metric">{metric}</span>
                )}
                <span className="mobile-app-bottom-nav__label">{tab.label}</span>
              </button>
            );
          }

          if (tab.requiresAuth && !hasRegisteredUser) {
            return (
              <button
                key={tab.to}
                type="button"
                aria-label={tab.ariaLabel}
                className={`mobile-app-bottom-nav__item${tab.primary ? ' is-primary' : ''}`}
                {...hoverHandlers}
                onClick={() => requestLoginRequired({
                  message: tab.authMessage,
                  redirectTo: tab.to,
                })}
              >
                <span className="mobile-app-bottom-nav__icon" aria-hidden="true">
                  {renderTabIcon(tab, Icon)}
                </span>
                <span className="mobile-app-bottom-nav__label">{tab.label}</span>
              </button>
            );
          }

          return (
            <Link
              key={tab.to}
              to={tab.to}
              aria-label={tab.ariaLabel}
              aria-current={isActive ? 'page' : undefined}
              className={`mobile-app-bottom-nav__item${isActive ? ' is-active' : ''}${tab.primary ? ' is-primary' : ''}`}
              {...hoverHandlers}
            >
              <span className="mobile-app-bottom-nav__icon" aria-hidden="true">
                {renderTabIcon(tab, Icon)}
              </span>
              <span className="mobile-app-bottom-nav__label">{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
};

export default MobileAppNav;
