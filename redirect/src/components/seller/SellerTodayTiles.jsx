import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { formatInrCompact } from '../../utils/sellerDashboardFormat';

/**
 * Zone 2 — Today (Spec §4 & §6.1)
 * 4 clickable KPI tiles (2×2 on mobile, 4-col on desktop).
 * Every tile carries an explicit time window and drills into its operational view.
 * Buy Box win rate displays an honest empty state until BuyBoxResolution logging is live (v1.1).
 */
export default function SellerTodayTiles({ stats, loading = false, onNavigate }) {
  if (loading) {
    return (
      <section aria-label="Today summary loading" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="sd-card p-4 space-y-3">
            <div className="sd-skeleton h-3.5 w-24" />
            <div className="sd-skeleton h-8 w-20" />
            <div className="sd-skeleton h-3 w-28" />
          </div>
        ))}
      </section>
    );
  }

  const toDispatch = Number(stats?.toDispatchCount ?? stats?.pendingOrders ?? 0);
  const dueToday = Number(stats?.dueTodayCount ?? 0);
  const revenueToday = Number(stats?.revenueToday ?? 0);
  const revenueDeltaPct = stats?.revenueDeltaPct;
  const ordersToday = Number(stats?.ordersToday ?? 0);
  const buyBox = stats?.buyBoxWinRate || {
    available: false,
    label: 'Not tracked yet',
    message: 'Win-rate tracking starts once Buy Box resolution logging is live.',
  };

  let revenueSub = 'Today · vs yesterday';
  let revenueSubTone = 'var(--sd-text-secondary)';
  if (revenueDeltaPct !== null && revenueDeltaPct !== undefined) {
    const sign = revenueDeltaPct > 0 ? '+' : '';
    revenueSub = `${sign}${revenueDeltaPct}% vs yesterday`;
    revenueSubTone = revenueDeltaPct > 0
      ? 'var(--sd-success)'
      : revenueDeltaPct < 0
        ? 'var(--sd-danger)'
        : 'var(--sd-text-secondary)';
  } else if (revenueToday === 0) {
    revenueSub = 'Today · no sales yet';
  }

  return (
    <section aria-labelledby="sd-zone-today-heading">
      <div className="flex items-baseline justify-between mb-3">
        <h2
          id="sd-zone-today-heading"
          className="text-xs font-semibold uppercase tracking-wider"
          style={{ color: 'var(--sd-text-secondary)' }}
        >
          Today
        </h2>
        <span className="text-xs" style={{ color: 'var(--sd-text-muted)' }}>
          <span className="hidden sm:inline">Updated just now · Click any metric to drill in</span>
          <span className="sm:hidden">Tap any metric</span>
        </span>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {/* Tile 1: To dispatch */}
        <button
          type="button"
          className="sd-stat-tile"
          onClick={() => onNavigate('orders', 'to_dispatch')}
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
              To dispatch
            </span>
            <ArrowUpRight size={14} style={{ color: 'var(--sd-text-muted)' }} aria-hidden="true" />
          </div>
          <p className="sd-display sd-tabular text-[1.75rem] leading-tight font-semibold mt-2">
            {toDispatch}
          </p>
          <p
            className="text-xs mt-1.5 sd-tabular"
            style={{ color: dueToday > 0 ? 'var(--sd-warn)' : 'var(--sd-text-secondary)' }}
          >
            {dueToday > 0 ? `${dueToday} due today` : 'Open queue · Live'}
          </p>
        </button>

        {/* Tile 2: Revenue today */}
        <button
          type="button"
          className="sd-stat-tile"
          onClick={() => onNavigate('orders', 'all')}
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
              Revenue today
            </span>
            <ArrowUpRight size={14} style={{ color: 'var(--sd-text-muted)' }} aria-hidden="true" />
          </div>
          <p className="sd-display sd-tabular text-[1.75rem] leading-tight font-semibold mt-2">
            {formatInrCompact(revenueToday)}
          </p>
          <p className="text-xs mt-1.5 sd-tabular" style={{ color: revenueSubTone }}>
            {revenueSub}
          </p>
        </button>

        {/* Tile 3: Orders today */}
        <button
          type="button"
          className="sd-stat-tile"
          onClick={() => onNavigate('orders', 'all')}
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
              Orders today
            </span>
            <ArrowUpRight size={14} style={{ color: 'var(--sd-text-muted)' }} aria-hidden="true" />
          </div>
          <p className="sd-display sd-tabular text-[1.75rem] leading-tight font-semibold mt-2">
            {ordersToday}
          </p>
          <p className="text-xs mt-1.5 sd-tabular" style={{ color: 'var(--sd-text-secondary)' }}>
            Today · {stats?.totalOrders ?? 0} all time
          </p>
        </button>

        {/* Tile 4: Buy Box win rate (Honest empty state per v1.1 revision notes) */}
        <button
          type="button"
          className="sd-stat-tile"
          onClick={() => onNavigate('performance')}
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="text-xs font-medium" style={{ color: 'var(--sd-text-secondary)' }}>
              Buy Box win rate
            </span>
            <ArrowUpRight size={14} style={{ color: 'var(--sd-text-muted)' }} aria-hidden="true" />
          </div>
          {buyBox.available ? (
            <>
              <p className="sd-display sd-tabular text-[1.75rem] leading-tight font-semibold mt-2">
                {buyBox.value}%
              </p>
              <p className="text-xs mt-1.5" style={{ color: 'var(--sd-text-secondary)' }}>
                Last 30 days · PDP views won
              </p>
            </>
          ) : (
            <>
              <p
                className="sd-display text-lg leading-snug font-medium mt-2.5"
                style={{ color: 'var(--sd-text-secondary)' }}
              >
                —
              </p>
              <p className="text-[11px] leading-snug mt-1" style={{ color: 'var(--sd-text-muted)' }}>
                Tracking starts once Buy Box logging is live
              </p>
            </>
          )}
        </button>
      </div>
    </section>
  );
}
