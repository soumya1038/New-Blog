import React from 'react';
import { ArrowUpRight } from 'lucide-react';
import { formatInrCompact } from '../../utils/sellerDashboardFormat';

export default function SellerTodayTiles({ stats, onNavigate }) {
  const revenue = Object.values(stats.revenueByDay || {}).reduce((sum, value) => sum + value, 0);
  const tiles = [
    {
      label: 'Total revenue',
      value: formatInrCompact(stats.totalRevenue),
      detail: 'All time',
      section: 'orders',
    },
    {
      label: 'Total orders',
      value: stats.totalOrders,
      detail: stats.pendingOrders + ' pending',
      section: 'orders',
    },
    {
      label: 'Active listings',
      value: stats.activeProducts,
      detail: stats.totalProducts + ' total',
      section: 'listings',
    },
    { label: 'Revenue', value: formatInrCompact(revenue), detail: 'Last 30 days', section: 'orders' },
  ];
  return (
    <section aria-label="Sales summary" className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      {tiles.map(({ label, value, detail, section }) => (
        <button key={label} type="button" className="sd-stat-tile" onClick={() => onNavigate(section)}>
          <span className="flex items-center justify-between gap-2 w-full text-xs font-medium">
            {label}
            <ArrowUpRight size={14} aria-hidden="true" />
          </span>
          <span className="sd-display sd-tabular text-2xl leading-tight font-semibold mt-2">{value}</span>
          <span className="text-xs mt-1.5 sd-tabular" style={{ color: 'var(--sd-text-secondary)' }}>
            {detail}
          </span>
        </button>
      ))}
    </section>
  );
}
