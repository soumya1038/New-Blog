import React from 'react';
import SellerTodayTiles from './SellerTodayTiles';
import { formatInrExact } from '../../utils/sellerDashboardFormat';

const dateLabel = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC',
});

export default function SellerPerformance({ stats, store, onNavigate }) {
  if (!stats) return <p role="status">Sales report unavailable. Refresh the dashboard to try again.</p>;
  const days = Object.entries(stats.revenueByDay || {}).sort(([a], [b]) => b.localeCompare(a));
  return <section className="space-y-4">
    <h1 className="sd-display text-2xl font-semibold">Performance</h1>
    <SellerTodayTiles stats={stats} onNavigate={onNavigate} />
    {store && <div className="sd-card p-4">
      <h2 className="sd-display text-xl font-semibold">Seller rating</h2>
      <p>{store.ratingCount > 0 ? Number(store.averageRating).toFixed(1) + ' out of 5 · ' + store.ratingCount +
        (store.ratingCount === 1 ? ' buyer rating' : ' buyer ratings') : 'No seller ratings yet.'}</p>
      <p className="text-sm text-[var(--sd-text-secondary)]">Product ratings appear separately on each listing.</p>
    </div>}
    <div className="sd-card p-4 space-y-3">
      <h2 className="sd-display text-xl font-semibold">Daily sales</h2>
      <p className="text-sm text-[var(--sd-text-secondary)]">
        Last 30 days by order date (UTC). Revenue includes paid through completed INR orders,
        after discounts and confirmed refunds, before fees and commissions.
      </p>
      {days.length ? <table className="w-full text-sm sd-tabular">
        <thead><tr><th scope="col" className="text-left py-2">Order date</th>
          <th scope="col" className="text-right">Revenue</th></tr></thead>
        <tbody>{days.map(([day, value]) => <tr key={day} className="border-t border-[var(--sd-border)]">
          <th scope="row" className="text-left py-3 font-normal"><time dateTime={day}>{dateLabel.format(new Date(day))}</time></th>
          <td className="text-right">{formatInrExact(value)}</td>
        </tr>)}</tbody>
      </table> : <p>No qualifying sales in the last 30 days.</p>}
      <button type="button" className="sd-btn-secondary" onClick={() => onNavigate('orders')}>View orders</button>
    </div>
  </section>;
}
