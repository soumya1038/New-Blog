import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bell, Search, Store } from 'lucide-react';
import Avatar from './Avatar';
import api from '../services/api';

const actionClass = 'sd-icon-btn relative';

function MarketplaceSearch({ query, setQuery, onSubmit }) {
  return (
    <form
      role="search"
      onSubmit={onSubmit}
      className="flex h-9 min-w-0 items-center rounded-lg border transition-colors"
      style={{
        borderColor: 'var(--sd-border-strong, var(--border-color))',
        background: 'var(--sd-bg-surface-2, var(--bg-secondary))',
      }}
    >
      <input
        type="search"
        aria-label="Search marketplace"
        placeholder="Search marketplace"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="min-w-0 flex-1 bg-transparent px-3 text-sm outline-none"
      />
      <button type="submit" aria-label="Run marketplace search" className={actionClass} style={{ width: 34, height: 34 }}>
        <Search size={14} aria-hidden="true" />
      </button>
    </form>
  );
}

export default function CatalogSellerNavbar({ user, unreadCount }) {
  const navigate = useNavigate();
  const userId = user?._id || user?.id;
  const [store, setStore] = useState(null);
  const [query, setQuery] = useState('');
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
  const search = (event) => {
    event.preventDefault();
    const value = query.trim();
    if (value) navigate({ pathname: '/marketplace', search: new URLSearchParams({ q: value }).toString() });
  };

  return (
    <nav
      aria-label="Seller navigation"
      data-catalog-navbar
      className="sticky top-0 z-50 border-b"
      style={{
        borderColor: 'var(--sd-border, var(--border-color))',
        background: 'var(--sd-bg-page, var(--bg-card))',
        color: 'var(--sd-text-primary, var(--text-primary))',
      }}
    >
      <div className="mx-auto grid h-14 max-w-[96rem] grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 sm:px-5 md:grid-cols-[minmax(0,1fr)_minmax(10rem,1fr)_minmax(0,1fr)] md:gap-4">
        <div className="flex min-w-0 items-center gap-2 md:gap-3">
          <Link to="/home" aria-label="Lekhon home" className="flex shrink-0 items-center gap-2 rounded-md sd-display text-lg font-semibold">
            <img src="/image/lekhon_url.png" alt="" className="h-7 w-7 shrink-0 rounded-md object-cover" />
            <span>Lekhon</span>
          </Link>
          <div className="hidden min-w-0 items-center gap-2 text-xs sm:flex" style={{ color: 'var(--sd-text-secondary, var(--text-secondary))' }}>
            <span className="truncate font-semibold" style={{ color: 'var(--sd-text-primary, var(--text-primary))' }} title={storeName}>{storeName}</span>
            <span className="h-4 shrink-0 border-l" style={{ borderColor: 'var(--sd-border, var(--border-color))' }} aria-hidden="true" />
            <span className="max-w-20 truncate sm:max-w-28" title={region}>{region}</span>
          </div>
        </div>
        <div className="hidden min-w-0 md:block">
          <MarketplaceSearch query={query} setQuery={setQuery} onSubmit={search} />
        </div>
        <div className="relative flex items-center justify-end gap-0.5">
          <details
            className="md:hidden"
            onToggle={(event) => {
              if (event.currentTarget.open) event.currentTarget.querySelector('input')?.focus();
            }}
          >
            <summary aria-label="Open marketplace search" className={`${actionClass} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
              <Search size={16} aria-hidden="true" />
            </summary>
            <div className="sd-glass-panel absolute right-0 top-full mt-2 w-[min(18rem,calc(100vw-2rem))] p-2">
              <MarketplaceSearch query={query} setQuery={setQuery} onSubmit={search} />
            </div>
          </details>
          <Link to="/notifications" aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'} title="Notifications" className={actionClass}>
            <Bell size={16} aria-hidden="true" />
            {unreadCount > 0 && (
              <span
                aria-hidden="true"
                className="absolute right-0.5 top-0.5 rounded-full px-1 text-[9px] font-semibold text-white"
                style={{ background: 'var(--sd-danger, #a5472e)' }}
              >
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </Link>
          <Link to="/seller/dashboard" aria-label="My Store" title="My Store" className={actionClass}>
            <Store size={16} aria-hidden="true" />
          </Link>
          {user && (
            <Link to="/profile" aria-label="Seller profile" title="Seller profile" className={actionClass}>
              <Avatar key={userId} user={user} size="xs" />
            </Link>
          )}
        </div>
      </div>
    </nav>
  );
}
