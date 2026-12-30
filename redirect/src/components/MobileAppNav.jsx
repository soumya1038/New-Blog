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
  FaShoppingCart,
  FaShare,
  FaStore,
  FaRetweet,
  FaUserCircle,
  FaWallet,
} from 'react-icons/fa';
import {
  Store,
  User as UserIcon,
} from 'lucide-react';
import { AuthContext } from '../context/AuthContext';
import { isRegisteredUser, isSellerUser, requestLoginRequired } from '../utils/authRequired';
import { getSafeImageUrl } from '../utils/safeMediaUrls';
import { HomeIcon } from './icons/HomeIcon';
import { MessageSquareIcon } from './icons/MessageSquareIcon';
import { PlusIcon } from './icons/PlusIcon';
import './SellerDashboardLayout.css';
import '../pages/Home.css';

const HOME_OUTLINE_ICON_MAP = {
  '/home': HomeIcon,
  '/marketplace': Store,
  '/create': PlusIcon,
  '/chat': MessageSquareIcon,
  '/profile': UserIcon,
};

const tabs = [
  {
    label: 'Home',
    ariaLabel: 'Open home workspace',
    to: '/home',
    icon: FaHome,
    matches: ['/home', '/news', '/blog', '/article', '/shorts', '/short-blogs'],
  },
  {
    label: 'Market',
    ariaLabel: 'Open marketplace',
    to: '/marketplace',
    icon: FaStore,
    matches: ['/marketplace', '/store', '/become-seller', '/seller', '/checkout', '/my-orders', '/order'],
  },
  {
    label: 'Create',
    ariaLabel: 'Create content',
    to: '/create',
    icon: FaPlusCircle,
    matches: ['/create', '/edit', '/drafts'],
    primary: true,
    requiresAuth: true,
    authMessage: 'Login to create and manage your posts.',
  },
  {
    label: 'Chat',
    ariaLabel: 'Open chat',
    to: '/chat',
    icon: FaComments,
    matches: ['/chat', '/join-group'],
    requiresAuth: true,
    authMessage: 'Login to open chat.',
  },
  {
    label: 'Profile',
    ariaLabel: 'Open profile',
    to: '/profile',
    icon: FaUserCircle,
    matches: ['/profile', '/user', '/notifications', '/admin'],
    requiresAuth: true,
    authMessage: 'Login to access your profile.',
  },
];

const pathMatches = (pathname, prefixes) =>
  prefixes.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));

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

const buildMarketplaceTabs = (user) => {
  const username = user?.username ? encodeURIComponent(user.username) : '';

  if (isRegisteredUser(user) && isSellerUser(user)) {
    return [
      {
        label: 'Browse',
        ariaLabel: 'Browse marketplace products',
        to: '/marketplace',
        icon: FaStore,
        matches: ['/marketplace'],
      },
      {
        label: 'My Store',
        ariaLabel: 'Open seller store',
        to: username ? `/store/${username}` : '/seller/dashboard',
        icon: FaStore,
        matches: username ? ['/store/' + username] : [],
      },
      {
        label: 'Add',
        ariaLabel: 'Add marketplace product',
        to: '/seller/add-product',
        icon: FaPlusCircle,
        matches: ['/seller/add-product', '/seller/edit-product'],
        primary: true,
      },
      {
        label: 'Dashboard',
        ariaLabel: 'Open seller dashboard',
        to: '/seller/dashboard',
        icon: FaChartLine,
        matches: ['/seller/dashboard'],
      },
      {
        label: 'Earnings',
        ariaLabel: 'Open seller earnings',
        to: '/seller/earnings',
        icon: FaWallet,
        matches: ['/seller/earnings'],
      },
    ];
  }

  return [
    {
      label: 'Home',
      ariaLabel: 'Open home workspace',
      to: '/home',
      icon: FaHome,
      matches: ['/home'],
    },
    {
      label: 'Browse',
      ariaLabel: 'Browse marketplace products',
      to: '/marketplace',
      icon: FaStore,
      matches: ['/marketplace'],
    },
    {
      label: 'Cart',
      ariaLabel: 'Open checkout cart',
      to: '/checkout',
      icon: FaShoppingCart,
      matches: ['/checkout'],
    },
    {
      label: 'Orders',
      ariaLabel: 'Open my orders',
      to: '/my-orders',
      icon: FaBoxOpen,
      matches: ['/my-orders', '/order'],
      requiresAuth: true,
      authMessage: 'Login to view your orders.',
    },
    {
      label: 'Profile',
      ariaLabel: 'Open profile',
      to: '/profile',
      icon: FaUserCircle,
      matches: ['/profile', '/user', '/notifications'],
      requiresAuth: true,
      authMessage: 'Login to access your profile.',
    },
  ];
};

const MobileAppNav = ({ homeShell = false }) => {
  const { user } = useContext(AuthContext);
  const location = useLocation();
  const pathname = (location.pathname || '/').replace(/\/+$/, '') || '/';
  const hasRegisteredUser = isRegisteredUser(user);
  const isMarketplaceContext = pathMatches(pathname, tabs[1].matches);
  const contentTabs = buildContentTabs(pathname);
  const isContentMode = contentTabs.length > 0;
  const marketplaceTabs = isMarketplaceContext && !isContentMode ? buildMarketplaceTabs(user) : [];
  const primaryTabs = isContentMode ? contentTabs : marketplaceTabs.length > 0 ? marketplaceTabs : tabs;
  const [contentStats, setContentStats] = useState({
    likeCount: null,
    commentCount: null,
    liked: false,
  });
  const [profileImageError, setProfileImageError] = useState(false);
  const homeIconRef = useRef(null);
  const plusIconRef = useRef(null);
  const chatIconRef = useRef(null);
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

  const useHomeShellStyle = homeShell && !isContentMode && marketplaceTabs.length === 0;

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

    if (useHomeShellStyle && tab.to === '/home') {
      return <HomeIcon ref={homeIconRef} size={19} strokeWidth={1.75} />;
    }

    if (useHomeShellStyle && tab.to === '/create') {
      return <PlusIcon ref={plusIconRef} size={20} strokeWidth={2} />;
    }

    if (useHomeShellStyle && tab.to === '/chat') {
      return <MessageSquareIcon ref={chatIconRef} size={19} strokeWidth={1.75} />;
    }

    const iconProps = useHomeShellStyle && HOME_OUTLINE_ICON_MAP[tab.to] ? { size: 19, strokeWidth: 1.75 } : {};
    return <Icon {...iconProps} />;
  };

  return (
    <nav
      className={`mobile-app-bottom-nav${useHomeShellStyle ? ' sd-theme sd-home-bottom-tabs' : ''}${pathname.startsWith('/store/') ? ' sd-theme sd-store-tabs' : ''}${isMarketplaceContext && !isContentMode ? ' mobile-app-bottom-nav--marketplace-mode' : ''}${isContentMode ? ' mobile-app-bottom-nav--content-mode' : ''}`}
      aria-label={isContentMode ? 'Content mobile actions' : isMarketplaceContext ? 'Marketplace mobile navigation' : 'Primary mobile app navigation'}
    >
      <div className="mobile-app-bottom-nav__main">
        {primaryTabs.map((tab) => {
          const Icon = (useHomeShellStyle && HOME_OUTLINE_ICON_MAP[tab.to]) || tab.icon;
          const isActive = tab.matches ? pathMatches(pathname, tab.matches) : false;
          const animatedIconRef = useHomeShellStyle
            ? tab.to === '/home'
              ? homeIconRef
              : tab.to === '/create'
              ? plusIconRef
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
