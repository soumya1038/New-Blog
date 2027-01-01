import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { FaBell, FaSearch } from 'react-icons/fa';
import Avatar from './Avatar';
import HomeNotificationsPopup from './HomeNotificationsPopup';
import { StoreIcon } from './icons/StoreIcon';
import api from '../services/api';

const actionClass = 'relative grid h-9 w-9 shrink-0 place-items-center rounded-lg hover:bg-[var(--bg-secondary)] focus-visible:outline-2 focus-visible:outline-offset-2';

function MarketplaceSearch({ query, setQuery, onSubmit }) {
  return (
    <form role="search" onSubmit={onSubmit} className="flex h-9 min-w-0 items-center rounded-lg border border-[var(--border-color)] bg-[var(--bg-secondary)] focus-within:border-violet-500">
      <input type="search" aria-label="Search marketplace" placeholder="Search marketplace" value={query}
        onChange={event => setQuery(event.target.value)} className="min-w-0 flex-1 bg-transparent px-3 text-sm outline-none" />
      <button type="submit" aria-label="Run marketplace search" className={actionClass}><FaSearch size={13} aria-hidden="true" /></button>
    </form>
  );
}

export default function CatalogSellerNavbar({ user, unreadCount }) {
  const navigate = useNavigate();
  const userId = user?._id || user?.id;
  const [store, setStore] = useState(null);
  const [query, setQuery] = useState('');
  const [showNotifications, setShowNotifications] = useState(false);
  useEffect(() => {
    setShowNotifications(false);
  }, [userId]);
  useEffect(() => {
    if (!userId || !user?.isSeller) return undefined;
    const controller = new AbortController();
    api.get('/seller/store/settings', { params: { summary: '1' }, signal: controller.signal }).then(({ data }) => {
      if (!controller.signal.aborted && data.settings) setStore({ ...data.settings, userId });
    }).catch(() => {});
    return () => controller.abort();
  }, [userId, user?.isSeller]);

  const identity = store?.userId === userId ? store : null;
  const storeName = identity?.storeName || user?.name || user?.username || 'My store';
  const region = identity?.region || 'India';
  const search = event => {
    event.preventDefault();
    const value = query.trim();
    if (value) navigate({ pathname: '/marketplace', search: new URLSearchParams({ q: value }).toString() });
  };

  return (
    <>
    <nav aria-label="Seller navigation" data-catalog-navbar className="sticky top-0 z-50 border-b border-[var(--border-color)] bg-[var(--bg-card)] text-[var(--text-primary)]">
      <div className="mx-auto grid h-12 max-w-[96rem] grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 sm:px-5 md:grid-cols-[minmax(0,1fr)_minmax(10rem,1fr)_minmax(0,1fr)] md:gap-4">
        <div className="flex min-w-0 items-center gap-2 md:gap-3">
          <Link to="/home" aria-label="Lekhon home" className="flex shrink-0 items-center gap-1.5 rounded-md font-serif text-lg font-bold">
            <img src="/image/lekhon_url.png" alt="" className="h-7 w-7 shrink-0 rounded-full object-cover" />
            <span>Lekhon</span>
          </Link>
          <div className="hidden min-w-0 items-center gap-2 text-xs text-[var(--text-secondary)] sm:flex">
            <span className="truncate font-semibold text-[var(--text-primary)]" title={storeName}>{storeName}</span>
            <span className="h-4 shrink-0 border-l border-[var(--border-color)]" aria-hidden="true" />
            <span className="max-w-20 truncate sm:max-w-28" title={region}>{region}</span>
          </div>
        </div>
        <div className="hidden min-w-0 md:block">
          <MarketplaceSearch query={query} setQuery={setQuery} onSubmit={search} />
        </div>
        <div className="relative flex items-center justify-end gap-0.5">
          <details className="md:hidden" onToggle={event => {
            if (event.currentTarget.open) event.currentTarget.querySelector('input')?.focus();
          }}>
            <summary aria-label="Open marketplace search" className={`${actionClass} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
              <FaSearch size={15} aria-hidden="true" />
            </summary>
            <div className="absolute right-0 top-full mt-2 w-[min(18rem,calc(100vw-2rem))] rounded-lg border border-[var(--border-color)] bg-[var(--bg-card)] p-2 shadow-lg">
              <MarketplaceSearch query={query} setQuery={setQuery} onSubmit={search} />
            </div>
          </details>
          <button
            type="button"
            onClick={() => setShowNotifications((prev) => !prev)}
            aria-haspopup="dialog"
            aria-expanded={showNotifications}
            aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'}
            title="Notifications"
            className={actionClass}
          >
            <FaBell size={16} aria-hidden="true" />
            {unreadCount > 0 && <span aria-hidden="true" className="absolute right-0 top-0 rounded-full bg-red-600 px-1 text-[9px] font-semibold text-white">{unreadCount > 9 ? '9+' : unreadCount}</span>}
          </button>
          <Link to="/seller/dashboard" aria-label="My Store" title="My Store" className={actionClass}><StoreIcon size={16} strokeWidth={2} aria-hidden="true" /></Link>
          {user && <Link to="/profile" aria-label="Seller profile" title="Seller profile" className={actionClass}><Avatar key={userId} user={user} size="xs" /></Link>}
        </div>
      </div>
    </nav>
    <HomeNotificationsPopup
      open={showNotifications}
      onClose={() => setShowNotifications(false)}
      user={user}
      grouped
    />
    </>
  );
}
